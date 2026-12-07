/*
 * ag_gateway: the only network-facing AisleGuard process on QNX.
 *
 * Dials out to the Mac host bridge (default 10.0.2.2:7600, the QEMU user-mode NAT address of the
 * host loopback) and speaks a fixed line protocol:
 *   host -> QNX : strict allowlisted commands (gw_parse.c); frames are written to /dev/robot_sensors,
 *                 requests are forwarded with MsgSend to aisleguard/safety or aisleguard/supervisor
 *   QNX -> host : JSON lines with real controller status, events and supervisor status
 *
 * It contains no safety logic: it never computes or alters an authorisation.
 * Usage: ag_gateway [-H host] [-p port] [-T]
 * SPDX-License-Identifier: Apache-2.0
 */
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>
#include <devctl.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>

#include "ag_proto.h"
#include "gw_parse.h"
#include "ag_hmac.h"

static char host[64] = "10.0.2.2";
static int port = 7600;
static int test_hooks;
static int sock = -1;
static int safety_coid = -1, sup_coid = -1, sensor_fd = -1;
static uint32_t ev_since, ev_boot, sev_since, sev_boot;
static uint32_t last_cmd_id;
static int have_cmd_id;
static struct { uint32_t lines, bad, frames, frame_err, dups, sent_err, connects; } stats;
static volatile sig_atomic_t stop_req;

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

static void on_term(int sig) { (void)sig; stop_req = 1; }

static int send_all(const char *buf, size_t len)
{
    if (sock < 0) return -1;
    while (len) {
        ssize_t n = send(sock, buf, len, 0);
        if (n <= 0) {
            if (n < 0 && errno == EINTR) continue;
            stats.sent_err++;
            close(sock);
            sock = -1;
            return -1;
        }
        buf += n;
        len -= (size_t)n;
    }
    return 0;
}

static char out[8192];
static size_t olen;
static void o_reset(void) { olen = 0; out[0] = 0; }
static void o_add(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
static void o_add(const char *fmt, ...)
{
    if (olen >= sizeof out - 1) return;
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(out + olen, sizeof out - olen, fmt, ap);
    va_end(ap);
    if (n > 0) olen += (size_t)n;
    if (olen > sizeof out - 1) olen = sizeof out - 1;
}
static void o_num(const char *key, double v)
{
    if (isfinite(v)) o_add("\"%s\":%.3f,", key, v);
    else o_add("\"%s\":null,", key);
}
static void o_str(const char *key, const char *s)
{
    o_add("\"%s\":\"", key);
    for (; *s; s++) {
        unsigned char ch = (unsigned char)*s;
        if (ch == '"' || ch == '\\') o_add("\\%c", ch);
        else if (ch < 0x20 || ch > 0x7e) o_add("?");
        else o_add("%c", ch);
    }
    o_add("\",");
}
static void o_end(void)
{
    if (olen && out[olen - 1] == ',') olen--;
    o_add("}\n");
    send_all(out, olen);
}

static int safety_send(ag_req_t *req, void *reply, size_t rlen)
{
    if (safety_coid < 0) safety_coid = name_open(AG_SAFETY_NAME, 0);
    if (safety_coid < 0) return -1;
    req->ver = AG_PROTO_VER;
    if (MsgSend(safety_coid, req, sizeof *req, reply, rlen) == -1) {
        name_close(safety_coid);
        safety_coid = -1;
        return -1;
    }
    return 0;
}

static int sup_send(ag_sup_req_t *req, ag_sup_status_t *reply)
{
    if (sup_coid < 0) sup_coid = name_open(AG_SUP_NAME, 0);
    if (sup_coid < 0) return -1;
    req->ver = AG_PROTO_VER;
    if (MsgSend(sup_coid, req, sizeof *req, reply, sizeof *reply) == -1) {
        name_close(sup_coid);
        sup_coid = -1;
        return -1;
    }
    return 0;
}

static void emit_status(const ag_status_t *st)
{
    o_reset();
    o_add("{\"t\":\"status\",\"online\":1,");
    o_str("state", ag_state_name(st->state));
    o_str("reason", ag_reason_name(st->reason));
    o_str("sensor_reason", ag_reason_name(st->sensor_reason));
    o_num("auth_v", st->auth_v); o_num("auth_w", st->auth_w);
    o_num("req_v", st->req_v); o_num("req_w", st->req_w);
    o_num("dmin", st->dmin); o_num("stop_dist", st->stop_dist); o_num("warn_dist", st->warn_dist);
    o_num("v_cap", st->v_cap); o_num("v_enc", st->v_enc);
    o_add("\"seq\":%u,\"lag_ms\":%u,\"age_ms\":%u,\"health\":%u,\"fault_mode\":%u,\"valid\":%u,\"n_valid\":%u,\"sup_bits\":%u,",
          st->sensor_seq, st->lag_ms, st->sensor_age_ms, st->health, st->fault_mode, st->valid_count, st->n_valid, st->sup_bits);
    o_add("\"estop\":%u,\"bumper\":%u,\"sensor_ok\":%u,\"tick\":%u,\"limited\":%u,\"denied\":%u,\"cmd_id\":%u,\"boot\":%u,\"last_event\":%u,",
          st->estop_latched, st->bumper, st->sensor_ok, st->tick, st->moves_limited, st->moves_denied, st->cmd_id,
          st->boot_id, st->last_event_id);
    o_add("\"ranges\":[");
    for (int i = 0; i < AG_NBEAMS; i++) {
        if (isfinite(st->ranges[i])) o_add("%s%.3f", i ? "," : "", (double)st->ranges[i]);
        else o_add("%snull", i ? "," : "");
    }
    o_add("],\"params\":{\"margin\":%.2f,\"warn_extra\":%.2f,\"v_max\":%.3f,\"v_slow\":%.3f,\"t_react\":%.2f,"
          "\"a_brake\":%.2f,\"stale_ms\":%u,\"cmd_timeout_ms\":%u},",
          (double)st->p_margin, (double)st->p_warn_extra, (double)st->p_v_max, (double)st->p_v_slow,
          (double)st->p_t_react, (double)st->p_a_brake, st->p_stale_ms, st->p_cmd_timeout_ms);
    o_add("\"gw\":{\"lines\":%u,\"bad\":%u,\"frames\":%u,\"frame_err\":%u,\"dups\":%u,\"connects\":%u},",
          stats.lines, stats.bad, stats.frames, stats.frame_err, stats.dups, stats.connects);
    o_add("\"qnx_ms\":%llu", (unsigned long long)rt_ms());
    o_end();
}

static void poll_safety(void)
{
    ag_req_t req = { .type = AG_MSG_STATUS };
    ag_status_t st;
    if (safety_send(&req, &st, sizeof st) != 0) {
        o_reset();
        o_add("{\"t\":\"status\",\"online\":0,\"error\":\"SAFETY_UNREACHABLE\",\"qnx_ms\":%llu}", (unsigned long long)rt_ms());
        o_add("\n");
        send_all(out, olen);
        return;
    }
    emit_status(&st);
    if (st.boot_id != ev_boot) { ev_boot = st.boot_id; ev_since = 0; }
    for (int guard = 0; guard < 8 && ev_since < st.last_event_id; guard++) {
        ag_req_t er = { .type = AG_MSG_EVENTS, .since = ev_since };
        static ag_events_reply_t rep;
        if (safety_send(&er, &rep, sizeof rep) != 0 || rep.count == 0) break;
        for (uint32_t i = 0; i < rep.count; i++) {
            const ag_event_t *e = &rep.ev[i];
            static const char *const tn[] = { "?", "STATE", "ACK", "ESTOP", "RESET", "SUPERVISOR", "MOVE_DENIED", "BOOT", "VALIDATION" };
            o_reset();
            o_add("{\"t\":\"event\",\"src\":\"safety\",\"boot\":%u,\"id\":%u,\"t_ms\":%llu,", rep.boot_id, e->id,
                  (unsigned long long)e->t_ms);
            o_str("type", e->type < 9 ? tn[e->type] : "?");
            o_str("from", ag_state_name(e->from));
            o_str("to", ag_state_name(e->to));
            o_str("reason", ag_reason_name(e->reason));
            o_str("sensor_reason", ag_reason_name(e->sensor_reason));
            o_num("dmin", e->dmin); o_num("auth_v", e->auth_v); o_num("v_enc", e->v_enc);
            o_add("\"seq\":%u,\"sup_bits\":%u,\"valid\":%u,", e->sensor_seq, e->sup_bits, e->valid_count);
            o_str("text", e->text);
            o_end();
            ev_since = e->id;
        }
    }
}

static void emit_sup(const ag_sup_status_t *s)
{
    o_reset();
    o_add("{\"t\":\"sup\",\"online\":1,\"bits\":%u,\"lockout\":%u,\"pids\":[%d,%d,%d],\"restarts\":[%u,%u,%u],"
          "\"failures\":%u,\"window_s\":%u,\"max_failures\":%u,\"test_hooks\":%u,\"boot\":%u}\n",
          s->bits, (s->bits & AG_SUP_LOCKOUT) ? 1u : 0u, s->pid[0], s->pid[1], s->pid[2], s->restarts[0],
          s->restarts[1], s->restarts[2], s->failures_in_window, s->window_s, s->max_failures, s->test_hooks, s->boot_id);
    send_all(out, olen);
    if (s->boot_id != sev_boot) { sev_boot = s->boot_id; }
    for (uint32_t i = 0; i < s->count; i++) {
        const ag_sup_event_t *e = &s->ev[i];
        if (e->id <= sev_since) continue;
        o_reset();
        o_add("{\"t\":\"event\",\"src\":\"supervisor\",\"boot\":%u,\"id\":%u,\"t_ms\":%llu,", s->boot_id, e->id,
              (unsigned long long)e->t_ms);
        o_str("child", ag_child_name(e->child));
        o_str("kind", ag_sup_kind_name(e->kind));
        o_add("\"pid\":%d,\"status\":%d,\"failures\":%u,", e->pid, e->status, e->failures_in_window);
        o_str("text", e->text);
        o_end();
        sev_since = e->id;
    }
}

static void poll_sup(void)
{
    for (int guard = 0; guard < 8; guard++) {
        ag_sup_req_t req = { .type = AG_SUP_MSG_STATUS, .since = sev_since };
        ag_sup_status_t s;
        if (sup_send(&req, &s) != 0) {
            o_reset();
            o_add("{\"t\":\"sup\",\"online\":0}\n");
            send_all(out, olen);
            return;
        }
        if (s.boot_id != sev_boot && sev_boot != 0) { sev_since = 0; sev_boot = s.boot_id; continue; }
        emit_sup(&s);
        if (s.count < AG_SUP_EVENTS_PER_REPLY) return;
    }
}

static void reply(uint32_t id, char op, int ok, const char *result, const ag_status_t *st)
{
    o_reset();
    o_add("{\"t\":\"reply\",\"id\":%u,\"op\":\"%c\",\"ok\":%d,", id, op, ok);
    o_str("result", result);
    if (st) {
        o_str("state", ag_state_name(st->state));
        o_num("auth_v", st->auth_v);
        o_num("auth_w", st->auth_w);
        o_add("\"tick\":%u,", st->tick);
    }
    o_end();
}

static void handle_line(const char *line, size_t len)
{
    stats.lines++;
    gw_cmd_t c;
    int e = gw_parse_line(line, len, &c);
    if (e != GW_OK) {
        stats.bad++;
        reply(0, '?', 0, gw_err_name(e), NULL);
        return;
    }
    if (c.op == 'F') {
        if (sensor_fd < 0) sensor_fd = open(AG_SENSOR_PATH, O_WRONLY);
        if (sensor_fd < 0 || write(sensor_fd, &c.frame, sizeof c.frame) != (ssize_t)sizeof c.frame) {
            stats.frame_err++;
            if (sensor_fd >= 0 && errno != EALREADY && errno != EINVAL) { close(sensor_fd); sensor_fd = -1; }
            return;
        }
        stats.frames++;
        return;
    }
    /* command ids must strictly increase on a connection: duplicates and replays are rejected */
    if (have_cmd_id && c.id <= last_cmd_id) {
        stats.dups++;
        reply(c.id, c.op, 0, "DUPLICATE_ID", NULL);
        return;
    }
    have_cmd_id = 1;
    last_cmd_id = c.id;

    ag_req_t req = { .id = c.id };
    ag_status_t st;
    switch (c.op) {
    case 'P':
        reply(c.id, 'P', 1, "PONG", NULL);
        return;
    case 'M': req.type = AG_MSG_MOVE; req.v = c.v; req.w = c.w; break;
    case 'A': req.type = AG_MSG_ACK; break;
    case 'E': req.type = AG_MSG_ESTOP; break;
    case 'R': req.type = AG_MSG_RESET; break;
    case 'X': {
        if (!test_hooks) { reply(c.id, c.op, 0, "TEST_HOOKS_DISABLED", NULL); return; }
        if (sensor_fd < 0) sensor_fd = open(AG_SENSOR_PATH, O_WRONLY);
        uint32_t mode = c.arg;
        int rc = sensor_fd < 0 ? ENODEV : devctl(sensor_fd, AG_DCMD_SET_FAULT, &mode, sizeof mode, NULL);
        if (rc != EOK && sensor_fd >= 0) { close(sensor_fd); sensor_fd = -1; }
        reply(c.id, 'X', rc == EOK, rc == EOK ? "SIMULATED_FAULT_SET" : strerror(rc), NULL);
        return;
    }
    case 'C': case 'Z': case 'L': {
        if (c.op != 'L' && !test_hooks) { reply(c.id, c.op, 0, "TEST_HOOKS_DISABLED", NULL); return; }
        ag_sup_req_t sr = { .id = c.id, .arg = c.arg, .since = sev_since };
        sr.type = c.op == 'C' ? AG_SUP_MSG_TEST_CRASH : c.op == 'Z' ? AG_SUP_MSG_TEST_FAIL_RESTART : AG_SUP_MSG_LOCKOUT_RESET;
        ag_sup_status_t s;
        if (sup_send(&sr, &s) != 0) { reply(c.id, c.op, 0, "SUPERVISOR_UNREACHABLE", NULL); return; }
        reply(c.id, c.op, s.result == 0, s.result == 0 ? "OK" : ag_reason_name((unsigned)s.result), NULL);
        return;
    }
    default:
        reply(c.id, c.op, 0, "UNKNOWN_OP", NULL);
        return;
    }
    if (safety_send(&req, &st, sizeof st) != 0) {
        reply(c.id, c.op, 0, "SAFETY_UNREACHABLE", NULL);
        return;
    }
    reply(c.id, c.op, st.result == 0, st.result == 0 ? "OK" : ag_reason_name((unsigned)st.result), &st);
}

static int try_connect(void)
{
    int s = socket(AF_INET, SOCK_STREAM, 0);
    if (s < 0) return -1;
    struct sockaddr_in sa;
    memset(&sa, 0, sizeof sa);
    sa.sin_family = AF_INET;
    sa.sin_port = htons((uint16_t)port);
    if (inet_pton(AF_INET, host, &sa.sin_addr) != 1) { close(s); return -1; }
    if (connect(s, (struct sockaddr *)&sa, sizeof sa) != 0) { close(s); return -1; }
    int one = 1;
    setsockopt(s, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
    return s;
}

/* Link key shared with the host bridge (written by scripts/deploy_qnx.sh, mode 600). The key never goes on the
 * wire: on every connection both ends prove they hold it with an HMAC-SHA-256 challenge-response over fresh
 * nonces (gateway nonce in the hello, host nonce in its auth line). Until the host has proven itself the gateway
 * forwards no command, writes no frame and sends no status; a wrong proof closes the connection. */
static uint8_t link_key[32];
static int authed;
static char gw_nonce[33];
static uint32_t auth_fail;
static int load_token(void)
{
    int fd = open(AG_DATA_DIR "/link.token", O_RDONLY);
    if (fd < 0) return -1;
    char b[80];
    ssize_t n = read(fd, b, sizeof b - 1);
    close(fd);
    if (n < 64) return -1;
    return ag_unhex(b, 32, link_key);
}

static int new_nonce(void)
{
    uint8_t r[16];
    int fd = open("/dev/urandom", O_RDONLY);
    if (fd < 0) return -1;
    ssize_t n = read(fd, r, sizeof r);
    close(fd);
    if (n != (ssize_t)sizeof r) return -1;
    ag_hex(r, sizeof r, gw_nonce);
    return 0;
}

static void link_mac(const char *tag, const char *a, const char *b, uint8_t mac[32])
{
    char m[96];
    int l = snprintf(m, sizeof m, "%s|%s|%s", tag, a, b);
    ag_hmac_sha256(link_key, sizeof link_key, (const uint8_t *)m, (size_t)l, mac);
}

/* host line: {"t":"auth","hn":"<32 hex>","mac":"<64 hex>"}; returns 0 when the host proved the key */
static int auth_line(const char *line, size_t len)
{
    char buf[200];
    if (len >= sizeof buf) return -1;
    memcpy(buf, line, len); buf[len] = 0;
    const char *hn = strstr(buf, "\"hn\":\""), *mc = strstr(buf, "\"mac\":\"");
    if (!strstr(buf, "\"t\":\"auth\"") || !hn || !mc) return -1;
    hn += 6; mc += 7;
    char hnb[33];
    uint8_t got[32], want[32], tmp[16];
    if (strlen(hn) < 33 || hn[32] != '"' || ag_unhex(hn, 16, tmp) != 0) return -1;
    memcpy(hnb, hn, 32); hnb[32] = 0;
    if (strlen(mc) < 65 || mc[64] != '"' || ag_unhex(mc, 32, got) != 0) return -1;
    link_mac("AG1-H", gw_nonce, hnb, want);
    if (!ag_ct_eq(got, want, 32)) return -1;
    link_mac("AG1-G", hnb, gw_nonce, want);
    char hx[65];
    ag_hex(want, 32, hx);
    o_reset();
    o_add("{\"t\":\"auth\",\"mac\":\"%s\"}\n", hx);
    send_all(out, olen);
    return 0;
}

int main(int argc, char **argv)
{
    int opt;
    while ((opt = getopt(argc, argv, "H:p:T")) != -1) {
        if (opt == 'H') snprintf(host, sizeof host, "%s", optarg);
        else if (opt == 'p') port = atoi(optarg);
        else if (opt == 'T') test_hooks = 1;
        else { fprintf(stderr, "usage: ag_gateway [-H host] [-p port] [-T]\n"); return EXIT_FAILURE; }
    }
    if (port <= 0 || port > 65535) return EXIT_FAILURE;
    signal(SIGPIPE, SIG_IGN);
    signal(SIGTERM, on_term);
    signal(SIGINT, on_term);
    struct sched_param sp = { .sched_priority = 10 };
    pthread_setschedparam(pthread_self(), SCHED_RR, &sp);

    if (load_token() != 0) {
        fprintf(stderr, "ag_gateway: missing/invalid %s/link.token (run scripts/deploy_qnx.sh): refusing to start\n", AG_DATA_DIR);
        return EXIT_FAILURE;
    }
    printf("ag_gateway: pid %d, host bridge %s:%d, test hooks %s\n", getpid(), host, port, test_hooks ? "ON" : "off");
    fflush(stdout);

    static char inbuf[4096];
    size_t inlen = 0;
    int discarding = 0;
    uint64_t next_status = 0, next_sup = 0;

    while (!stop_req) {
        if (sock < 0) {
            sock = try_connect();
            if (sock < 0) { usleep(500000); continue; }
            stats.connects++;
            inlen = 0;
            discarding = 0;
            have_cmd_id = 0;
            ev_since = 0;  /* replay controller history to the new client */
            sev_since = 0;
            printf("ag_gateway: connected to %s:%d\n", host, port);
            fflush(stdout);
            o_reset();
            authed = 0;
            if (new_nonce() != 0) { close(sock); sock = -1; usleep(500000); continue; }
            o_add("{\"t\":\"hello\",\"gateway_pid\":%d,\"proto\":%u,\"test_hooks\":%d,\"qnx\":\"QNX 8.0\",\"gn\":\"%s\"}\n", getpid(),
                  AG_PROTO_VER, test_hooks, gw_nonce);
            send_all(out, olen);
        }
        fd_set rf;
        FD_ZERO(&rf);
        FD_SET(sock, &rf);
        struct timeval tv = { 0, 20000 };
        int n = select(sock + 1, &rf, NULL, NULL, &tv);
        if (n > 0 && FD_ISSET(sock, &rf)) {
            ssize_t r = recv(sock, inbuf + inlen, sizeof inbuf - inlen, 0);
            if (r <= 0) {
                printf("ag_gateway: host disconnected\n");
                fflush(stdout);
                close(sock);
                sock = -1;
                continue;
            }
            inlen += (size_t)r;
            size_t start = 0;
            for (size_t i = 0; i < inlen; i++) {
                if (inbuf[i] != '\n') continue;
                if (!discarding) {
                    if (authed) handle_line(inbuf + start, i - start);
                    else if (auth_line(inbuf + start, i - start) == 0) {
                        authed = 1;
                        printf("ag_gateway: host bridge authenticated (HMAC challenge-response)\n");
                        fflush(stdout);
                    } else {
                        auth_fail++;
                        printf("ag_gateway: host failed authentication (%u): closing\n", auth_fail);
                        fflush(stdout);
                        close(sock); sock = -1;
                        usleep(500000);
                        break;
                    }
                }
                discarding = 0;
                start = i + 1;
                if (sock < 0) break;
            }
            if (sock < 0) continue;
            if (start < inlen) memmove(inbuf, inbuf + start, inlen - start);
            inlen -= start;
            if (inlen > GW_MAX_LINE) {  /* oversized line: drop until the next newline */
                stats.bad++;
                reply(0, '?', 0, "TOO_LONG", NULL);
                inlen = 0;
                discarding = 1;
            }
        }
        if (sock < 0 || !authed) continue;
        uint64_t now = mono_ms();
        if (now >= next_status) { next_status = now + 100; poll_safety(); }
        if (sock >= 0 && now >= next_sup) { next_sup = now + 500; poll_sup(); }
    }
    if (sock >= 0) close(sock);
    return EXIT_SUCCESS;
}
