/*
 * ag_ctl: on-target command-line client for AisleGuard (uses QNX message passing directly).
 *   ag_ctl status | events [since] | sup | move <v> <w> | ack | estop | reset | lockout-reset
 *   ag_ctl fault <mode 0-4> | crash <0=sensor|1=safety|2=gateway> (crash needs supervisor -T)
 * SPDX-License-Identifier: Apache-2.0
 */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <devctl.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>

#include "ag_proto.h"

static int usage(void)
{
    fprintf(stderr, "usage: ag_ctl status|events [since]|sup|move <v> <w>|ack|estop|reset|lockout-reset|fault <0-4>|crash <0-2>\n");
    return 2;
}

static void print_status(const ag_status_t *s)
{
    printf("state=%s reason=%s result=%s\n", ag_state_name(s->state), ag_reason_name(s->reason),
           s->result ? ag_reason_name((unsigned)s->result) : "OK");
    printf("authorised v=%.2f w=%.2f  requested v=%.2f w=%.2f\n", (double)s->auth_v, (double)s->auth_w,
           (double)s->req_v, (double)s->req_w);
    printf("sensor ok=%u reason=%s seq=%u age_ms=%u fault_mode=%u valid=%u/%u\n", s->sensor_ok,
           ag_reason_name(s->sensor_reason), s->sensor_seq, s->sensor_age_ms, s->fault_mode, s->valid_count, s->n_valid);
    printf("dmin=%.2f stop_dist=%.2f warn_dist=%.2f v_cap=%.2f v_enc=%.2f estop=%u sup_bits=0x%x controller_pid=%u\n",
           (double)s->dmin, (double)s->stop_dist, (double)s->warn_dist, (double)s->v_cap, (double)s->v_enc,
           s->estop_latched, s->sup_bits, s->boot_id);
    printf("tick=%u\n", s->tick);
}

int main(int argc, char **argv)
{
    if (argc < 2) return usage();
    const char *cmd = argv[1];

    if (!strcmp(cmd, "fault")) {
        if (argc != 3) return usage();
        int fd = open(AG_SENSOR_PATH, O_WRONLY);
        if (fd < 0) { perror(AG_SENSOR_PATH); return 1; }
        uint32_t mode = (uint32_t)atoi(argv[2]);
        int rc = devctl(fd, AG_DCMD_SET_FAULT, &mode, sizeof mode, NULL);
        printf("fault mode %u: %s\n", mode, rc == EOK ? "set (SIMULATED)" : strerror(rc));
        return rc == EOK ? 0 : 1;
    }

    if (!strcmp(cmd, "sup") || !strcmp(cmd, "lockout-reset") || !strcmp(cmd, "crash")) {
        int coid = name_open(AG_SUP_NAME, 0);
        if (coid < 0) { perror("name_open " AG_SUP_NAME); return 1; }
        ag_sup_req_t r = { .ver = AG_PROTO_VER, .id = (uint32_t)getpid() };
        r.type = !strcmp(cmd, "sup") ? AG_SUP_MSG_STATUS : !strcmp(cmd, "crash") ? AG_SUP_MSG_TEST_CRASH : AG_SUP_MSG_LOCKOUT_RESET;
        if (r.type == AG_SUP_MSG_TEST_CRASH) { if (argc != 3) return usage(); r.arg = (uint32_t)atoi(argv[2]); }
        ag_sup_status_t s;
        if (MsgSend(coid, &r, sizeof r, &s, sizeof s) == -1) { perror("MsgSend"); return 1; }
        printf("result=%s lockout=%u failures_in_%us=%u (max %u) test_hooks=%u\n",
               s.result ? ag_reason_name((unsigned)s.result) : "OK", (s.bits & AG_SUP_LOCKOUT) ? 1 : 0, s.window_s,
               s.failures_in_window, s.max_failures, s.test_hooks);
        for (int c = 0; c < AG_CHILD_COUNT; c++)
            printf("  %-11s pid=%d restarts=%u\n", ag_child_name((unsigned)c), s.pid[c], s.restarts[c]);
        for (uint32_t i = 0; i < s.count; i++)
            printf("  ev %u [%s] %s: %s\n", s.ev[i].id, ag_child_name(s.ev[i].child), ag_sup_kind_name(s.ev[i].kind),
                   s.ev[i].text);
        return s.result ? 1 : 0;
    }

    int coid = name_open(AG_SAFETY_NAME, 0);
    if (coid < 0) { perror("name_open " AG_SAFETY_NAME); return 1; }
    ag_req_t r = { .ver = AG_PROTO_VER, .id = (uint32_t)getpid() };

    if (!strcmp(cmd, "events")) {
        r.type = AG_MSG_EVENTS;
        r.since = argc > 2 ? (uint32_t)atoi(argv[2]) : 0;
        for (;;) {
            ag_events_reply_t e;
            if (MsgSend(coid, &r, sizeof r, &e, sizeof e) == -1) { perror("MsgSend"); return 1; }
            for (uint32_t i = 0; i < e.count; i++) {
                printf("%4u %s -> %s  %-22s %s\n", e.ev[i].id, ag_state_name(e.ev[i].from), ag_state_name(e.ev[i].to),
                       ag_reason_name(e.ev[i].reason), e.ev[i].text);
                r.since = e.ev[i].id;
            }
            if (e.count < AG_EVENTS_PER_REPLY) break;
        }
        return 0;
    }
    if (!strcmp(cmd, "status")) r.type = AG_MSG_STATUS;
    else if (!strcmp(cmd, "ack")) r.type = AG_MSG_ACK;
    else if (!strcmp(cmd, "estop")) r.type = AG_MSG_ESTOP;
    else if (!strcmp(cmd, "reset")) r.type = AG_MSG_RESET;
    else if (!strcmp(cmd, "move") && argc == 4) { r.type = AG_MSG_MOVE; r.v = strtof(argv[2], NULL); r.w = strtof(argv[3], NULL); }
    else return usage();

    ag_status_t s;
    if (MsgSend(coid, &r, sizeof r, &s, sizeof s) == -1) { perror("MsgSend"); return 1; }
    print_status(&s);
    return s.result ? 1 : 0;
}
