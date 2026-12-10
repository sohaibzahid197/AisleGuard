/*
 * ag_safety: the AisleGuard safety controller. The only process allowed to authorise motion.
 *
 *  - name_attach("aisleguard/safety") : synchronous MsgSend/MsgReply service
 *  - 50 ms timer pulse                : control tick, reads /dev/robot_sensors via devctl
 *  - AG_PULSE_SUPSTATE from supervisor: sensor up/down and LOCKOUT (level-triggered)
 *  - AG_PULSE_HEARTBEAT to supervisor : liveness
 *
 * SPDX-License-Identifier: Apache-2.0
 */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include <devctl.h>
#include <sys/dispatch.h>
#include <sys/iomsg.h>
#include <sys/neutrino.h>
#include <sys/procfs.h>

#include "ag_proto.h"
#include "safety_core.h"

#define TICK_NS (50 * 1000000L)

static ag_core_t core;
static int sensor_fd = -1;
static int sup_coid = -1;
static FILE *evlog;
static uint32_t logged_id;
static volatile sig_atomic_t stop_req;

static uint64_t mono_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000ull + (uint64_t)ts.tv_nsec / 1000000ull;
}

static uint64_t mono_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static uint64_t rt_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_REALTIME, &ts);
    return (uint64_t)ts.tv_sec * 1000ull + (uint64_t)ts.tv_nsec / 1000000ull;
}

static void on_term(int sig) { (void)sig; stop_req = 1; }

/* Event log. The 50 ms control thread only copies new events into a bounded ring under a short mutex (no
 * formatting, no file I/O); a low-priority writer thread formats, writes, flushes and rotates the file. If the
 * writer falls behind (slow storage) the oldest queued events are dropped and the drop is logged. */
#define LOGQ 256
static ag_event_t logq[LOGQ];
static unsigned logq_head, logq_tail, logq_drops;
static pthread_mutex_t logq_lock = PTHREAD_MUTEX_INITIALIZER;

static void flush_events(void)
{
    ag_event_t ev[AG_EVENTS_PER_REPLY];
    uint32_t n;
    while ((n = core_events_since(&core, logged_id, ev, AG_EVENTS_PER_REPLY)) > 0) {
        pthread_mutex_lock(&logq_lock);
        for (uint32_t i = 0; i < n; i++) {
            if (logq_head - logq_tail >= LOGQ) { logq_tail++; logq_drops++; }
            logq[logq_head++ % LOGQ] = ev[i];
        }
        pthread_mutex_unlock(&logq_lock);
        logged_id = ev[n - 1].id;
    }
}

static const char *ev_type_name(unsigned t)
{
    return t == AG_EV_STATE ? "STATE" : t == AG_EV_ACK ? "ACK" : t == AG_EV_ESTOP ? "ESTOP" : t == AG_EV_RESET ? "RESET" :
           t == AG_EV_SUPERVISOR ? "SUPERVISOR" : t == AG_EV_MOVE_DENIED ? "DENIED" : t == AG_EV_BOOT ? "BOOT" : "VALIDATION";
}

static void *log_writer(void *arg)
{
    (void)arg;
    sigset_t all; sigfillset(&all); pthread_sigmask(SIG_BLOCK, &all, NULL);
    static ag_event_t batch[32];
    unsigned reported_drops = 0;
    for (;;) {
        unsigned n = 0, drops;
        pthread_mutex_lock(&logq_lock);
        while (n < 32 && logq_tail != logq_head) batch[n++] = logq[logq_tail++ % LOGQ];
        drops = logq_drops;
        pthread_mutex_unlock(&logq_lock);
        if (evlog) {
            if (drops != reported_drops) {
                fprintf(evlog, "# %u events dropped (log writer behind)\n", drops - reported_drops);
                reported_drops = drops;
            }
            for (unsigned i = 0; i < n; i++)
                fprintf(evlog, "%u %llu %s %s->%s %s dmin=%.2f auth=%.2f seq=%u valid=%u | %s\n",
                        batch[i].id, (unsigned long long)batch[i].t_ms, ev_type_name(batch[i].type),
                        ag_state_name(batch[i].from), ag_state_name(batch[i].to), ag_reason_name(batch[i].reason),
                        (double)batch[i].dmin, (double)batch[i].auth_v, batch[i].sensor_seq, batch[i].valid_count,
                        batch[i].text);
            if (n) {
                fflush(evlog);
                if (ftell(evlog) > 1024 * 1024) {
                    fclose(evlog);
                    rename(AG_DATA_DIR "/events.log", AG_DATA_DIR "/events.log.1");   /* keep the previous log */
                    evlog = fopen(AG_DATA_DIR "/events.log", "a");
                }
            }
        }
        if (n < 32) usleep(100000);
    }
    return NULL;
}

static void sample_sensor(ag_input_t *in)
{
    memset(in, 0, sizeof *in);
    if (sensor_fd < 0) sensor_fd = open(AG_SENSOR_PATH, O_RDONLY);
    if (sensor_fd < 0) return;
    int ret = devctl(sensor_fd, AG_DCMD_GET_SNAPSHOT, &in->snap, sizeof in->snap, NULL);
    if (ret != EOK) {
        close(sensor_fd);  /* driver gone or restarted: reopen next tick */
        sensor_fd = -1;
        memset(&in->snap, 0, sizeof in->snap);
        return;
    }
    in->present = 1;
    uint64_t now = mono_ns();
    in->age_ms = (in->snap.have_data && now > in->snap.rx_ns) ? (uint32_t)((now - in->snap.rx_ns) / 1000000ull) : 0;
}

static void heartbeat(void)
{
    if (sup_coid < 0) sup_coid = name_open(AG_SUP_NAME, 0);
    if (sup_coid < 0) return;
    if (MsgSendPulse(sup_coid, 18, AG_PULSE_HEARTBEAT, (int)core.state) == -1) {
        name_close(sup_coid);
        sup_coid = -1;
    }
}

static void load_config(ag_cfg_t *cfg)
{
    core_default_cfg(cfg);
    FILE *f = fopen(AG_DATA_DIR "/aisleguard.conf", "r");
    if (!f) return;
    char line[128];
    while (fgets(line, sizeof line, f)) {
        char key[48];
        double val;
        if (line[0] == '#' || sscanf(line, "%47[a-z_] = %lf", key, &val) != 2) continue;
        if (!strcmp(key, "margin") && val > 0.1 && val < 3) cfg->margin = (float)val;
        else if (!strcmp(key, "warn_extra") && val >= 0 && val < 5) cfg->warn_extra = (float)val;
        else if (!strcmp(key, "v_max") && val > 0 && val <= 2) cfg->v_max = (float)val;
        else if (!strcmp(key, "v_slow") && val > 0 && val <= 1) cfg->v_slow = (float)val;
        else if (!strcmp(key, "stale_ms") && val >= 100 && val <= 2000) cfg->stale_ms = (uint32_t)val;
        else if (!strcmp(key, "n_valid") && val >= 5 && val <= 200) cfg->n_valid = (uint32_t)val;
        else if (!strcmp(key, "robot_radius") && val > 0.1 && val < 1.5) cfg->robot_radius = (float)val;
        else if (!strcmp(key, "corridor_half") && val > 0.2 && val < 2) cfg->corridor_half = (float)val;
        else fprintf(stderr, "ag_safety: ignoring config key/value: %s", line);
    }
    fclose(f);
}

static unsigned spoof_rejects, orphan_ticks, sup_silent_ticks;
#define ESTOP_FILE AG_DATA_DIR "/estop.latched"
/* returns 0 on success; the write is fsync'd together with the directory entry so it survives power loss */
static int estop_persist(int on)
{
    int rc = 0;
    if (on) {
        int fd = open(ESTOP_FILE, O_WRONLY | O_CREAT | O_TRUNC, 0600);
        if (fd < 0 || write(fd, "1\n", 2) != 2 || fsync(fd) != 0) rc = -1;
        if (fd >= 0) close(fd);
    } else if (unlink(ESTOP_FILE) == -1 && errno != ENOENT) {
        rc = -1;
    }
    int dfd = open(AG_DATA_DIR, O_RDONLY);
    if (dfd < 0 || fsync(dfd) != 0) rc = -1;
    if (dfd >= 0) close(dfd);
    if (rc) { printf("ag_safety: WARNING could not %s ESTOP_FILE (%s)\n", on ? "persist" : "clear", strerror(errno)); fflush(stdout); }
    return rc;
}
/* fail closed: a latch file that exists, or that cannot be checked, counts as latched */
static int estop_on_disk(void)
{
    struct stat sb;
    return stat(ESTOP_FILE, &sb) == 0 || errno != ENOENT;
}

/* Motion, ACK and RESET are accepted only from the gateway our supervisor spawned: the sender's executable must be
 * ag_gateway and its parent must be our own parent. E-stop and status/event reads stay open to every local client
 * (stopping must never be harder than moving). A root process can still defeat this (see SECURITY_REVIEW). */
static uint32_t cmd_rejects;
static int sender_is_gateway(pid_t pid)
{
    char path[64], exe[256];
    pid_t ppid = getppid();
    if (pid <= 0 || ppid <= 1) return 0;
    snprintf(path, sizeof path, "/proc/%d/exefile", (int)pid);
    int fd = open(path, O_RDONLY);
    if (fd < 0) return 0;
    ssize_t n = read(fd, exe, sizeof exe - 1);
    close(fd);
    if (n <= 0) return 0;
    exe[n] = 0;
    while (n > 0 && (exe[n - 1] == '\n' || exe[n - 1] == ' ' || exe[n - 1] == 0)) exe[--n] = 0;
    const char *base = strrchr(exe, '/');
    base = base ? base + 1 : exe;
    if (strcmp(base, "ag_gateway") != 0) return 0;
    snprintf(path, sizeof path, "/proc/%d/as", (int)pid);
    fd = open(path, O_RDONLY);
    if (fd < 0) return 0;
    procfs_info pi;
    int rc = devctl(fd, DCMD_PROC_INFO, &pi, sizeof pi, NULL);
    close(fd);
    return rc == EOK && pi.pid == pid && pi.parent == ppid;
}

int main(void)
{
    signal(SIGTERM, on_term);
    signal(SIGINT, on_term);
    signal(SIGPIPE, SIG_IGN);

    struct sched_param sp = { .sched_priority = 18 };
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);

    ag_cfg_t cfg;
    load_config(&cfg);
    core_init(&core, &cfg, mono_ms(), rt_ms());

    mkdir(AG_DATA_DIR, 0755);
    /* an E-stop latch survives a controller restart: only an operator RESET clears it */
    if (estop_on_disk()) core_estop(&core, mono_ms(), rt_ms());
    evlog = fopen(AG_DATA_DIR "/events.log", "a");
    {   /* log writer thread: explicitly NOT inheriting the FIFO control priority */
        pthread_attr_t at;
        pthread_attr_init(&at);
        pthread_attr_setinheritsched(&at, PTHREAD_EXPLICIT_SCHED);
        pthread_attr_setschedpolicy(&at, SCHED_RR);
        struct sched_param lp = { .sched_priority = 10 };
        pthread_attr_setschedparam(&at, &lp);
        pthread_attr_setdetachstate(&at, PTHREAD_CREATE_DETACHED);
        pthread_t lt;
        if (pthread_create(&lt, &at, log_writer, NULL) != 0) perror("ag_safety: log writer");
        pthread_attr_destroy(&at);
    }

    name_attach_t *att = name_attach(NULL, AG_SAFETY_NAME, 0);
    if (!att) { perror("ag_safety: name_attach"); return EXIT_FAILURE; }

    /* periodic tick: a timer delivering a pulse into our own channel */
    int self_coid = ConnectAttach(0, 0, att->chid, _NTO_SIDE_CHANNEL, 0);
    if (self_coid == -1) { perror("ag_safety: ConnectAttach"); return EXIT_FAILURE; }
    struct sigevent ev;
    SIGEV_PULSE_INIT(&ev, self_coid, 18, AG_PULSE_TICK, 0);
    timer_t tid;
    if (timer_create(CLOCK_MONOTONIC, &ev, &tid) == -1) { perror("ag_safety: timer_create"); return EXIT_FAILURE; }
    struct itimerspec its = { .it_value = { 0, TICK_NS }, .it_interval = { 0, TICK_NS } };
    timer_settime(tid, 0, &its, NULL);

    printf("ag_safety: pid %d attached %s, tick 50 ms\n", getpid(), AG_SAFETY_NAME);
    fflush(stdout);

    union {
        struct _pulse pulse;
        uint16_t type;
        ag_req_t req;
        char raw[256];
    } msg;

    while (!stop_req) {
        int rcvid = MsgReceive(att->chid, &msg, sizeof msg, NULL);
        if (rcvid == -1) { if (errno == EINTR) continue; perror("ag_safety: MsgReceive"); break; }

        if (rcvid == 0) {
            switch (msg.pulse.code) {
            case AG_PULSE_TICK: {
                ag_input_t in;
                sample_sensor(&in);
                core_step(&core, &in, mono_ms(), rt_ms());
                heartbeat();
                flush_events();
                /* supervisor gone for 2 s (no parent, or no state notice from it): leave, motion stays denied.
                   The parent check alone is not enough on QNX 8.0, so silence from the supervisor also counts. */
                if ((getppid() <= 1 && ++orphan_ticks > 40) || ++sup_silent_ticks > 40) {
                    printf("ag_safety: supervisor gone, exiting\n");
                    fflush(stdout);
                    exit(EXIT_FAILURE);
                }
                break;
            }
            case AG_PULSE_SUPSTATE: {
                /* only the supervisor that spawned us may report sensor/LOCKOUT state (stops accidental or
                   spoofed notices from other processes; a root process can still bypass this, see SECURITY_REVIEW) */
                struct _client_info ci;
                pid_t ppid = getppid();
                if (ppid <= 1 || ConnectClientInfo(msg.pulse.scoid, &ci, 0) == -1 || ci.pid != ppid) {
                    if ((spoof_rejects++ % 50) == 0) {
                        printf("ag_safety: rejected SUPSTATE pulse not from supervisor (total %u)\n", spoof_rejects);
                        fflush(stdout);
                    }
                    break;
                }
                sup_silent_ticks = 0;
                core_set_sup(&core, (uint32_t)msg.pulse.value.sival_int, mono_ms(), rt_ms());
                flush_events();
                break;
            }
            case _PULSE_CODE_DISCONNECT:
                ConnectDetach(msg.pulse.scoid);
                break;
            default:
                break;
            }
            continue;
        }

        if (msg.type == _IO_CONNECT) { MsgReply(rcvid, EOK, NULL, 0); continue; }
        if (msg.type > _IO_BASE && msg.type <= _IO_MAX) { MsgError(rcvid, ENOSYS); continue; }

        struct _msg_info info;
        if (MsgInfo(rcvid, &info) == -1) { MsgError(rcvid, EINVAL); continue; }
        if (info.msglen < (_Ssize64t)sizeof(ag_req_t) || msg.req.ver != AG_PROTO_VER) { MsgError(rcvid, EINVAL); continue; }

        if ((msg.req.type == AG_MSG_MOVE || msg.req.type == AG_MSG_ACK || msg.req.type == AG_MSG_RESET) &&
            !sender_is_gateway(info.pid)) {
            if ((cmd_rejects++ % 50) == 0) {
                printf("ag_safety: rejected command type %u from pid %d (not the supervised gateway, total %u)\n",
                       (unsigned)msg.req.type, (int)info.pid, cmd_rejects);
                fflush(stdout);
            }
            ag_status_t st;
            core_fill_status(&core, &st);
            st.result = AG_R_NOT_PERMITTED;
            st.boot_id = (uint32_t)getpid();
            MsgReply(rcvid, EOK, &st, sizeof st);
            continue;
        }
        uint64_t m = mono_ms(), r = rt_ms();
        int result = 0;
        switch (msg.req.type) {
        case AG_MSG_MOVE:   result = core_move(&core, msg.req.id, msg.req.v, msg.req.w, m, r); break;
        case AG_MSG_ACK:    result = core_ack(&core, m, r); break;
        case AG_MSG_ESTOP:  result = core_estop(&core, m, r); (void)estop_persist(1); break;   /* latch in memory first: stopping is never delayed by disk I/O */
        case AG_MSG_RESET:
            result = core_reset(&core, m, r);
            if (!core.estop_latched && estop_persist(0) != 0) {   /* the disk latch could not be cleared: stay latched */
                core_estop(&core, m, r);
                result = AG_R_NOT_PERMITTED;
            }
            break;
        case AG_MSG_STATUS: core_step(&core, NULL, m, r); break;
        case AG_MSG_EVENTS: {
            ag_events_reply_t er;
            memset(&er, 0, sizeof er);
            er.boot_id = (uint32_t)getpid();
            er.count = core_events_since(&core, msg.req.since, er.ev, AG_EVENTS_PER_REPLY);
            MsgReply(rcvid, EOK, &er, sizeof er);
            continue;
        }
        default:
            MsgError(rcvid, ENOSYS);
            continue;
        }
        ag_status_t st;
        core_fill_status(&core, &st);
        st.result = result;
        st.boot_id = (uint32_t)getpid();
        MsgReply(rcvid, EOK, &st, sizeof st);
        flush_events();
    }

    core_shutdown(&core, rt_ms());
    flush_events();
    printf("ag_safety: shutdown, motion denied\n");
    return EXIT_SUCCESS;
}
