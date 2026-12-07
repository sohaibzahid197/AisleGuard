/*
 * ag_supervisor: starts and supervises the AisleGuard processes on QNX.
 *
 *  - posix_spawn() each child, a waiter thread blocks in waitpid() and turns every exit into a pulse
 *  - sensor restart policy: backoff 1 s / 2 s / 4 s; more than 3 failures (crash or failed restart)
 *    inside 60 s -> LOCKOUT, no further restarts until an operator LOCKOUT_RESET
 *  - safety controller heartbeat watchdog (1.5 s) and restart; a restarted controller boots with motion denied
 *  - level-triggered AG_PULSE_SUPSTATE to ag_safety every 250 ms and on every change
 *  - name_attach("aisleguard/supervisor"): STATUS, LOCKOUT_RESET and (-T only) test hooks
 *
 * Usage: ag_supervisor [-T] [-D] [-b bindir] [-H host] [-p port]
 *   -T  enable test hooks (fault-injection crash and failed-restart simulation)
 *   -D  daemonize (procmgr_daemon)
 *
 * SPDX-License-Identifier: Apache-2.0
 */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/procmgr.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#include <sys/dispatch.h>
#include <sys/iomsg.h>
#include <sys/neutrino.h>

#include "ag_proto.h"

#define WINDOW_MS       60000ull
#define MAX_FAILURES    3u          /* more than this many in the window -> LOCKOUT */
#define WATCHDOG_MS     1500ull
#define SUPTICK_NS      (250 * 1000000L)
#define EV_RING         64

extern char **environ;

typedef struct {
    pid_t    pid;
    int      running;
    uint32_t restarts;
    uint64_t restart_at;      /* mono ms, 0 = none scheduled */
    int      stopping;
} child_t;

static child_t kids[AG_CHILD_COUNT];
static char bindir[256] = "/data/aisleguard/bin";
static char host[64] = "10.0.2.2";
static char port[8] = "7600";
static int test_hooks;
static int lockout;
#define LOCKOUT_FILE AG_DATA_DIR "/lockout.latched"
/* LOCKOUT survives a supervisor restart: only an operator LOCKOUT reset clears it */
/* returns 0 on success; the write is fsync'd together with the directory entry so it survives power loss */
static int lockout_persist(int on)
{
    int rc = 0;
    if (on) {
        int fd = open(LOCKOUT_FILE, O_WRONLY | O_CREAT | O_TRUNC, 0600);
        if (fd < 0 || write(fd, "1\n", 2) != 2 || fsync(fd) != 0) rc = -1;
        if (fd >= 0) close(fd);
    } else if (unlink(LOCKOUT_FILE) == -1 && errno != ENOENT) {
        rc = -1;
    }
    int dfd = open(AG_DATA_DIR, O_RDONLY);
    if (dfd < 0 || fsync(dfd) != 0) rc = -1;
    if (dfd >= 0) close(dfd);
    if (rc) { printf("ag_supervisor: WARNING could not %s LOCKOUT_FILE (%s)\n", on ? "persist" : "clear", strerror(errno)); fflush(stdout); }
    return rc;
}
/* fail closed: a latch file that exists, or that cannot be checked, counts as latched */
static int lockout_on_disk(void)
{
    struct stat sb;
    return stat(LOCKOUT_FILE, &sb) == 0 || errno != ENOENT;
}
static int sensor_ready;
static int fail_next_restart;
static uint64_t failures[16];
static unsigned nfail;
static uint64_t last_hb;
static int safety_coid = -1;
static int self_coid = -1;
static volatile sig_atomic_t stop_req;

static ag_sup_event_t ring[EV_RING];
static uint32_t next_ev = 1;

/* exit queue filled by the waiter thread */
static pthread_mutex_t qlock = PTHREAD_MUTEX_INITIALIZER;
static struct { pid_t pid; int status; } exitq[32];
static unsigned qhead, qtail;

static uint64_t mono_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000ull + (uint64_t)ts.tv_nsec / 1000000ull;
}

static uint64_t rt_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_REALTIME, &ts);
    return (uint64_t)ts.tv_sec * 1000ull + (uint64_t)ts.tv_nsec / 1000000ull;
}

static uint32_t failures_in_window(void)
{
    uint64_t now = mono_ms();
    uint32_t n = 0;
    for (unsigned i = 0; i < nfail; i++)
        if (now - failures[i] <= WINDOW_MS) n++;
    return n;
}

static void record_failure(void)
{
    uint64_t now = mono_ms();
    unsigned k = 0;
    for (unsigned i = 0; i < nfail; i++)
        if (now - failures[i] <= WINDOW_MS) failures[k++] = failures[i];
    nfail = k;
    if (nfail < 16) failures[nfail++] = now;
}

static void sup_event(unsigned child, unsigned kind, pid_t pid, int status, const char *fmt, ...)
    __attribute__((format(printf, 5, 6)));

#include <stdarg.h>
static void sup_event(unsigned child, unsigned kind, pid_t pid, int status, const char *fmt, ...)
{
    ag_sup_event_t *e = &ring[next_ev % EV_RING];
    memset(e, 0, sizeof *e);
    e->id = next_ev++;
    e->t_ms = rt_ms();
    e->child = (uint16_t)child;
    e->kind = (uint16_t)kind;
    e->pid = pid;
    e->status = status;
    e->failures_in_window = failures_in_window();
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(e->text, sizeof e->text, fmt, ap);
    va_end(ap);
    printf("ag_supervisor: [%s] %s %s\n", ag_child_name(child), ag_sup_kind_name(kind), e->text);
    fflush(stdout);
}

static uint32_t sup_bits(void)
{
    uint32_t b = 0;
    if (kids[AG_CHILD_SENSOR].running && sensor_ready) b |= AG_SUP_SENSOR_UP;
    if (lockout) b |= AG_SUP_LOCKOUT;
    if (kids[AG_CHILD_SAFETY].running) b |= AG_SUP_SAFETY_UP;
    if (kids[AG_CHILD_GATEWAY].running) b |= AG_SUP_GATEWAY_UP;
    return b;
}

static void notify_safety(void)
{
    if (safety_coid < 0) safety_coid = name_open(AG_SAFETY_NAME, 0);
    if (safety_coid < 0) return;
    if (MsgSendPulse(safety_coid, 19, AG_PULSE_SUPSTATE, (int)sup_bits()) == -1) {
        name_close(safety_coid);
        safety_coid = -1;
    }
}

static int spawn_child(unsigned c)
{
    char path[320];
    char *argv[8];
    int argc = 0;
    const char *name = ag_child_name(c);

    if (c == AG_CHILD_SENSOR && fail_next_restart) {
        fail_next_restart = 0;
        snprintf(path, sizeof path, "%s/%s.simulated-missing", bindir, name);  /* test hook */
    } else {
        snprintf(path, sizeof path, "%s/%s", bindir, name);
    }
    argv[argc++] = (char *)name;
    if (c == AG_CHILD_GATEWAY) {
        argv[argc++] = "-H"; argv[argc++] = host;
        argv[argc++] = "-p"; argv[argc++] = port;
        if (test_hooks) argv[argc++] = "-T";
    }
    argv[argc] = NULL;

    char logpath[128];
    snprintf(logpath, sizeof logpath, "%s/logs/%s.log", AG_DATA_DIR, name);
    posix_spawn_file_actions_t fa;
    posix_spawn_file_actions_init(&fa);
    posix_spawn_file_actions_addopen(&fa, 1, logpath, O_WRONLY | O_CREAT | O_APPEND, 0644);
    posix_spawn_file_actions_adddup2(&fa, 1, 2);

    pid_t pid;
    int rc = posix_spawn(&pid, path, &fa, NULL, argv, environ);
    posix_spawn_file_actions_destroy(&fa);
    if (rc != 0) {
        sup_event(c, AG_SE_RESTART_FAILED, -1, rc, "spawn %s failed: %s", path, strerror(rc));
        return -1;
    }
    kids[c].pid = pid;
    kids[c].running = 1;
    kids[c].restart_at = 0;
    if (c == AG_CHILD_SENSOR) sensor_ready = 0;
    if (c == AG_CHILD_SAFETY) last_hb = mono_ms();
    return 0;
}

static void schedule_sensor_restart(void)
{
    uint32_t f = failures_in_window();
    if (f > MAX_FAILURES) {
        if (!lockout) {
            lockout = 1;
            (void)lockout_persist(1);   /* in-memory LOCKOUT holds regardless; a failed write is logged */
            sup_event(AG_CHILD_SENSOR, AG_SE_LOCKOUT, -1, 0,
                      "%u failures in %llus (> %u): LOCKOUT, no further restarts", f,
                      (unsigned long long)(WINDOW_MS / 1000), MAX_FAILURES);
        }
        kids[AG_CHILD_SENSOR].restart_at = 0;
        return;
    }
    uint64_t backoff = 1000ull << (f > 0 ? f - 1 : 0);  /* 1 s, 2 s, 4 s */
    kids[AG_CHILD_SENSOR].restart_at = mono_ms() + backoff;
    sup_event(AG_CHILD_SENSOR, AG_SE_RESTART_SCHEDULED, -1, 0, "restart in %llu ms (failure %u of max %u in window)",
              (unsigned long long)backoff, f, MAX_FAILURES);
}

static void handle_exit(pid_t pid, int status)
{
    for (unsigned c = 0; c < AG_CHILD_COUNT; c++) {
        if (kids[c].pid != pid || !kids[c].running) continue;
        kids[c].running = 0;
        char how[48];
        if (WIFSIGNALED(status)) snprintf(how, sizeof how, "killed by signal %d", WTERMSIG(status));
        else snprintf(how, sizeof how, "exit status %d", WEXITSTATUS(status));
        sup_event(c, AG_SE_EXITED, pid, status, "pid %d %s", pid, how);
        if (stop_req || kids[c].stopping) return;
        if (c == AG_CHILD_SENSOR) {
            sensor_ready = 0;
            notify_safety();         /* SENSOR_UP cleared immediately */
            record_failure();
            schedule_sensor_restart();
        } else {
            kids[c].restart_at = mono_ms() + 1000;
            sup_event(c, AG_SE_RESTART_SCHEDULED, -1, 0, "restart in 1000 ms");
        }
        notify_safety();
        return;
    }
}

static void *waiter(void *arg)
{
    (void)arg;
    for (;;) {
        int status;
        pid_t pid = waitpid(-1, &status, 0);
        if (pid == -1) {
            if (errno == ECHILD) { usleep(100000); continue; }
            if (errno == EINTR) continue;
            usleep(100000);
            continue;
        }
        pthread_mutex_lock(&qlock);
        while (qtail - qhead >= 32) { pthread_mutex_unlock(&qlock); usleep(10000); pthread_mutex_lock(&qlock); }   /* never drop an exit */
        exitq[qtail % 32].pid = pid;
        exitq[qtail % 32].status = status;
        qtail++;
        pthread_mutex_unlock(&qlock);
        MsgSendPulse(self_coid, 20, AG_PULSE_CHILD, pid);
    }
    return NULL;
}

static void drain_exits(void)
{
    for (;;) {
        pthread_mutex_lock(&qlock);
        if (qhead == qtail) { pthread_mutex_unlock(&qlock); return; }
        pid_t pid = exitq[qhead % 32].pid;
        int status = exitq[qhead % 32].status;
        qhead++;
        pthread_mutex_unlock(&qlock);
        handle_exit(pid, status);
    }
}

static void suptick(void)
{
    uint64_t now = mono_ms();
    /* scheduled restarts */
    for (unsigned c = 0; c < AG_CHILD_COUNT; c++) {
        if (kids[c].running || !kids[c].restart_at || now < kids[c].restart_at) continue;
        if (c == AG_CHILD_SENSOR && lockout) { kids[c].restart_at = 0; continue; }
        kids[c].restarts++;
        if (spawn_child(c) == 0) {
            sup_event(c, AG_SE_RESTARTED, kids[c].pid, 0, "restarted as pid %d (restart #%u)", kids[c].pid,
                      kids[c].restarts);
        } else if (c == AG_CHILD_SENSOR) {
            record_failure();
            schedule_sensor_restart();
        } else {
            kids[c].restart_at = now + 2000;
        }
    }
    /* a sensor process only counts as "up" once its device path exists */
    if (kids[AG_CHILD_SENSOR].running && !sensor_ready) {
        struct stat sb;
        if (stat(AG_SENSOR_PATH, &sb) == 0) {
            sensor_ready = 1;
            sup_event(AG_CHILD_SENSOR, AG_SE_SENSOR_READY, kids[AG_CHILD_SENSOR].pid, 0,
                      "%s registered (process up; controller must still validate data)", AG_SENSOR_PATH);
        }
    }
    /* controller heartbeat watchdog */
    if (kids[AG_CHILD_SAFETY].running && now > last_hb && now - last_hb > WATCHDOG_MS) {   /* last_hb may be newer than now (set by a spawn in this pass) */
        sup_event(AG_CHILD_SAFETY, AG_SE_WATCHDOG_KILL, kids[AG_CHILD_SAFETY].pid, 0,
                  "no heartbeat for %llu ms: SIGKILL", (unsigned long long)(now - last_hb));
        kill(kids[AG_CHILD_SAFETY].pid, SIGKILL);
        last_hb = now;
    }
    notify_safety();
}

static void on_term(int sig) { (void)sig; stop_req = 1; }

int main(int argc, char **argv)
{
    int daemonize = 0, opt;
    while ((opt = getopt(argc, argv, "TDb:H:p:")) != -1) {
        switch (opt) {
        case 'T': test_hooks = 1; break;
        case 'D': daemonize = 1; break;
        case 'b': snprintf(bindir, sizeof bindir, "%s", optarg); break;
        case 'H': snprintf(host, sizeof host, "%s", optarg); break;
        case 'p': snprintf(port, sizeof port, "%s", optarg); break;
        default:
            fprintf(stderr, "usage: ag_supervisor [-T] [-D] [-b bindir] [-H host] [-p port]\n");
            return EXIT_FAILURE;
        }
    }
    mkdir(AG_DATA_DIR, 0755);
    mkdir(AG_DATA_DIR "/logs", 0755);
    if (daemonize) {
        int fd = open(AG_DATA_DIR "/logs/ag_supervisor.log", O_WRONLY | O_CREAT | O_APPEND, 0644);
        if (procmgr_daemon(EXIT_SUCCESS, PROCMGR_DAEMON_NOCHDIR | PROCMGR_DAEMON_NOCLOSE) == -1) {
            perror("procmgr_daemon");
            return EXIT_FAILURE;
        }
        if (fd >= 0) { dup2(fd, 1); dup2(fd, 2); close(fd); }
    }
    signal(SIGTERM, on_term);
    signal(SIGINT, on_term);
    signal(SIGHUP, SIG_IGN);
    signal(SIGPIPE, SIG_IGN);

    struct sched_param sp = { .sched_priority = 20 };
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);

    name_attach_t *att = name_attach(NULL, AG_SUP_NAME, 0);
    if (!att) { perror("ag_supervisor: name_attach (already running?)"); return EXIT_FAILURE; }
    self_coid = ConnectAttach(0, 0, att->chid, _NTO_SIDE_CHANNEL, 0);
    if (self_coid == -1) { perror("ConnectAttach"); return EXIT_FAILURE; }

    printf("ag_supervisor: pid %d attached %s, test hooks %s, bindir %s\n", getpid(), AG_SUP_NAME,
           test_hooks ? "ON" : "off", bindir);
    fflush(stdout);

    /* a previous supervisor may have died leaving children behind (QNX has no parent-death signal) */
    for (unsigned c = 0; c < AG_CHILD_COUNT; c++) {
        char cmd[96];
        snprintf(cmd, sizeof cmd, "slay -Q -f -s KILL %s >/dev/null 2>&1", ag_child_name(c));
        if (system(cmd) == 0) printf("ag_supervisor: killed orphaned %s from a previous run\n", ag_child_name(c));
    }
    usleep(300000);
    mkdir(AG_DATA_DIR, 0755);
    if (lockout_on_disk()) {
        lockout = 1;
        sup_event(AG_CHILD_SENSOR, AG_SE_LOCKOUT, -1, 0, "LOCKOUT restored from %s: operator reset required", LOCKOUT_FILE);
    }
    for (unsigned c = 0; c < AG_CHILD_COUNT; c++) {
        if (c == AG_CHILD_SENSOR && lockout) continue;          /* no sensor restart while locked out */
        if (spawn_child(c) == 0)
            sup_event(c, AG_SE_STARTED, kids[c].pid, 0, "started as pid %d", kids[c].pid);
        else
            kids[c].restart_at = mono_ms() + 1000;
        if (c == AG_CHILD_SENSOR) usleep(200000);
    }

    pthread_t wt;
    pthread_create(&wt, NULL, waiter, NULL);

    struct sigevent ev;
    SIGEV_PULSE_INIT(&ev, self_coid, 20, AG_PULSE_SUPTICK, 0);
    timer_t tid;
    timer_create(CLOCK_MONOTONIC, &ev, &tid);
    struct itimerspec its = { .it_value = { 0, SUPTICK_NS }, .it_interval = { 0, SUPTICK_NS } };
    timer_settime(tid, 0, &its, NULL);

    union {
        struct _pulse pulse;
        uint16_t type;
        ag_sup_req_t req;
        char raw[128];
    } msg;

    while (!stop_req) {
        int rcvid = MsgReceive(att->chid, &msg, sizeof msg, NULL);
        if (rcvid == -1) { if (errno == EINTR) continue; perror("MsgReceive"); break; }
        if (rcvid == 0) {
            switch (msg.pulse.code) {
            case AG_PULSE_CHILD: drain_exits(); break;
            case AG_PULSE_SUPTICK: drain_exits(); suptick(); break;
            case AG_PULSE_HEARTBEAT: {   /* only the controller we spawned keeps the watchdog quiet */
                struct _client_info ci;
                if (kids[AG_CHILD_SAFETY].running && ConnectClientInfo(msg.pulse.scoid, &ci, 0) == 0 &&
                    ci.pid == kids[AG_CHILD_SAFETY].pid)
                    last_hb = mono_ms();
                break;
            }
            case _PULSE_CODE_DISCONNECT: ConnectDetach(msg.pulse.scoid); break;
            default: break;
            }
            continue;
        }
        if (msg.type == _IO_CONNECT) { MsgReply(rcvid, EOK, NULL, 0); continue; }
        if (msg.type > _IO_BASE && msg.type <= _IO_MAX) { MsgError(rcvid, ENOSYS); continue; }
        struct _msg_info info;
        if (MsgInfo(rcvid, &info) == -1) { MsgError(rcvid, EINVAL); continue; }
        if (info.msglen < (_Ssize64t)sizeof(ag_sup_req_t) || msg.req.ver != AG_PROTO_VER) { MsgError(rcvid, EINVAL); continue; }

        int result = 0;
        /* LOCKOUT reset and test hooks only from the gateway we spawned; status stays open */
        if (msg.req.type != AG_SUP_MSG_STATUS && !(kids[AG_CHILD_GATEWAY].running && info.pid == kids[AG_CHILD_GATEWAY].pid)) {
            printf("ag_supervisor: rejected request type %u from pid %d (not the supervised gateway)\n",
                   (unsigned)msg.req.type, (int)info.pid);
            fflush(stdout);
            result = AG_R_NOT_PERMITTED;
            msg.req.type = 0xFFFF;   /* falls through to the status reply below */
        }
        switch (msg.req.type) {
        case 0xFFFF:
            break;
        case AG_SUP_MSG_STATUS:
            break;
        case AG_SUP_MSG_LOCKOUT_RESET:
            if (!lockout) { result = AG_R_NOT_PERMITTED; break; }
            if (lockout_persist(0) != 0) { result = AG_R_NOT_PERMITTED; break; }   /* clear the disk latch first, else stay locked */
            lockout = 0;
            nfail = 0;
            sup_event(AG_CHILD_SENSOR, AG_SE_LOCKOUT_RESET, -1, 0,
                      "operator LOCKOUT reset: restarting sensor, re-validation + ACK required");
            if (!kids[AG_CHILD_SENSOR].running) {
                kids[AG_CHILD_SENSOR].restarts++;
                if (spawn_child(AG_CHILD_SENSOR) == 0)
                    sup_event(AG_CHILD_SENSOR, AG_SE_RESTARTED, kids[AG_CHILD_SENSOR].pid, 0, "restarted as pid %d",
                              kids[AG_CHILD_SENSOR].pid);
                else { record_failure(); schedule_sensor_restart(); }
            }
            notify_safety();
            break;
        case AG_SUP_MSG_TEST_CRASH:
            if (!test_hooks || msg.req.arg >= AG_CHILD_COUNT) { result = AG_R_NOT_PERMITTED; break; }
            if (!kids[msg.req.arg].running) { result = AG_R_NOT_PERMITTED; break; }
            sup_event(msg.req.arg, AG_SE_TEST_CRASH, kids[msg.req.arg].pid, 0,
                      "SIMULATED FAULT: SIGKILL pid %d", kids[msg.req.arg].pid);
            kill(kids[msg.req.arg].pid, SIGKILL);
            break;
        case AG_SUP_MSG_TEST_FAIL_RESTART:
            if (!test_hooks) { result = AG_R_NOT_PERMITTED; break; }
            fail_next_restart = 1;
            sup_event(AG_CHILD_SENSOR, AG_SE_TEST_CRASH, -1, 0, "SIMULATED FAULT: next sensor restart will fail");
            break;
        default:
            MsgError(rcvid, ENOSYS);
            continue;
        }
        ag_sup_status_t st;
        memset(&st, 0, sizeof st);
        st.result = result;
        st.bits = sup_bits();
        for (unsigned c = 0; c < AG_CHILD_COUNT; c++) {
            st.pid[c] = kids[c].running ? kids[c].pid : -1;
            st.restarts[c] = kids[c].restarts;
        }
        st.failures_in_window = failures_in_window();
        st.window_s = (uint32_t)(WINDOW_MS / 1000);
        st.max_failures = MAX_FAILURES;
        st.test_hooks = (uint32_t)test_hooks;
        st.boot_id = (uint32_t)getpid();
        uint32_t first = msg.req.since + 1;
        uint32_t oldest = next_ev > EV_RING ? next_ev - EV_RING : 1;
        if (first < oldest) first = oldest;
        for (uint32_t id = first; id < next_ev && st.count < AG_SUP_EVENTS_PER_REPLY; id++)
            st.ev[st.count++] = ring[id % EV_RING];
        MsgReply(rcvid, EOK, &st, sizeof st);
    }

    /* orderly shutdown: gateway, sensor, then controller last */
    static const unsigned order[] = { AG_CHILD_GATEWAY, AG_CHILD_SENSOR, AG_CHILD_SAFETY };
    for (unsigned i = 0; i < 3; i++) {
        unsigned c = order[i];
        if (kids[c].running) { kids[c].stopping = 1; kill(kids[c].pid, SIGTERM); }
    }
    usleep(300000);
    printf("ag_supervisor: stopped\n");
    return EXIT_SUCCESS;
}
