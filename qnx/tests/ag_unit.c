/*
 * ag_unit: unit tests for the AisleGuard safety core and gateway parser.
 * Built with qcc and executed ON QNX 8.0 (scripts/run_qnx_tests.sh). Output: one line per test,
 * "PASS <id> <description>" or "FAIL <id> <description> (<detail>)", then a summary line.
 * SPDX-License-Identifier: Apache-2.0
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "ag_proto.h"
#include "safety_core.h"
#include "gw_parse.h"
#include "ag_hmac.h"

/* tests model a live supervisor (notice every step) unless they call (core_step)(...) directly */
static void tag_capture(const ag_input_t *in)
{   /* test inputs: the host capture clock (plant_seq) advances with the stream sequence */
    if (in) ((ag_input_t *)in)->snap.frame.plant_seq = in->snap.seq;
}
#define core_step(c, i, m, r) ((c)->sup_rx_ms = (m), tag_capture(i), core_step((c), (i), (m), (r)))

static int npass, nfail;
static char detail[160];

#define CHECK(cond, ...) do { if (!(cond)) { snprintf(detail, sizeof detail, __VA_ARGS__); return 0; } } while (0)

static void run(const char *id, const char *desc, int (*fn)(void))
{
    detail[0] = 0;
    if (fn()) { npass++; printf("PASS %s %s\n", id, desc); }
    else { nfail++; printf("FAIL %s %s (%s)\n", id, desc, detail); }
}

/* ---------- simulation helpers ---------- */
static ag_core_t C;
static uint64_t T;          /* mono ms */
static uint32_t SEQ;
static uint32_t DRIVER = 100;

static void boot(void)
{
    ag_cfg_t cfg;
    core_default_cfg(&cfg);
    T = 1000;
    SEQ = 0;
    DRIVER = 100;
    core_init(&C, &cfg, T, 1);
    core_set_sup(&C, AG_SUP_SENSOR_UP | AG_SUP_SAFETY_UP | AG_SUP_GATEWAY_UP, T, T);
}

typedef struct { float range; float vl, vr; int bump; uint32_t age; int same_seq; int present; float r_override; int beam; } fr_t;

static void feed_ex(fr_t f)
{
    ag_input_t in;
    memset(&in, 0, sizeof in);
    in.present = f.present;
    in.snap.have_data = 1;
    in.snap.driver_id = DRIVER;
    if (!f.same_seq) SEQ++;
    in.snap.seq = SEQ;
    for (int i = 0; i < AG_NBEAMS; i++) {
        /* small deterministic variation so consecutive frames are never identical */
        in.snap.frame.ranges[i] = f.range + 0.001f * (float)((SEQ + (uint32_t)i) % 7);
    }
    if (f.beam >= 0 && f.beam < AG_NBEAMS) in.snap.frame.ranges[f.beam] = f.r_override;
    in.snap.frame.enc_v_left = f.vl;
    in.snap.frame.enc_v_right = f.vr;
    in.snap.frame.bumper = (uint8_t)f.bump;
    in.age_ms = f.age;
    T += 50;
    core_step(&C, &in, T, T);
}

static void feed(float range, float v) { feed_ex((fr_t){ range, v, v, 0, 5, 0, 1, 0, -1 }); }

static void to_ready(void)
{
    boot();
    for (int i = 0; i < 25; i++) feed(6.0f, 0);
    core_ack(&C, T, T);
}

static int move(float v, float w) { return core_move(&C, 7, v, w, T, T); }

/* ---------- envelope ---------- */
static int t_stopdist(void)
{
    ag_cfg_t k; core_default_cfg(&k);
    CHECK(fabsf(core_stop_dist(&k, 0) - k.margin) < 1e-6f, "v=0");
    float v = 1.0f, expect = k.margin + v * k.t_react + v * v / (2 * k.a_brake);
    CHECK(fabsf(core_stop_dist(&k, v) - expect) < 1e-5f, "v=1 got %f", (double)core_stop_dist(&k, v));
    CHECK(core_stop_dist(&k, -1) == k.margin, "negative speed treated as 0");
    return 1;
}
static int t_vcap(void)
{
    ag_cfg_t k; core_default_cfg(&k);
    for (float d = 0.6f; d < 8.0f; d += 0.37f) {
        float v = core_v_cap(&k, d);
        CHECK(fabsf(core_stop_dist(&k, v) - d) < 1e-3f, "d=%f v=%f", (double)d, (double)v);
    }
    CHECK(core_v_cap(&k, k.margin) == 0.0f && core_v_cap(&k, 0.1f) == 0.0f, "inside margin must be 0");
    CHECK(core_v_cap(&k, NAN) == 0.0f, "NaN distance must be 0");
    return 1;
}
static int t_beams(void)
{
    CHECK(fabsf(core_beam_angle_deg(0) + 90) < 1e-4f && fabsf(core_beam_angle_deg(7)) < 1e-4f &&
          fabsf(core_beam_angle_deg(14) - 90) < 1e-4f, "beam angles");
    return 1;
}

/* ---------- boot + recovery ---------- */
static int t_boot_denies(void)
{
    boot();
    CHECK(C.state == AG_ST_INITIALIZING, "initial state %s", ag_state_name(C.state));
    feed(6, 0);
    CHECK(C.state == AG_ST_IDLE, "after first tick %s", ag_state_name(C.state));
    int r = move(0.5f, 0);
    CHECK(r != 0 && C.auth_v == 0 && C.auth_w == 0, "move granted at boot");
    return 1;
}
static int t_recovery_count(void)
{
    boot();
    for (int i = 0; i < 20; i++) feed(6, 0);   /* first tick is INITIALIZING->IDLE */
    CHECK(C.state == AG_ST_IDLE, "should still validate, state %s count %u", ag_state_name(C.state), C.valid_count);
    feed(6, 0);
    CHECK(C.state == AG_ST_RECOVERY_VALIDATION, "after n_valid frames: %s (%u)", ag_state_name(C.state), C.valid_count);
    CHECK(move(0.5f, 0) != 0 && C.auth_v == 0, "motion before ACK");
    CHECK(core_ack(&C, T, T) == 0 && C.state == AG_ST_READY, "ACK should be accepted");
    return 1;
}
static int t_ack_wrong_state(void)
{
    boot();
    feed(6, 0);
    CHECK(core_ack(&C, T, T) == AG_R_ACK_REJECTED_STATE && C.state == AG_ST_IDLE, "ACK in IDLE must be rejected");
    to_ready();
    CHECK(core_ack(&C, T, T) == AG_R_ACK_REJECTED_STATE, "ACK in READY must be rejected");
    return 1;
}
static int t_ack_stale(void)
{
    boot();
    for (int i = 0; i < 25; i++) feed(6, 0);
    CHECK(C.state == AG_ST_RECOVERY_VALIDATION, "precondition");
    T += 1000;  /* nothing new for 1 s: data is stale at ACK time */
    int r = core_ack(&C, T, T);
    CHECK(r != 0 && C.state != AG_ST_READY, "ACK with stale data accepted (r=%d state=%s)", r, ag_state_name(C.state));
    return 1;
}
static int t_same_seq_no_count(void)
{
    boot();
    feed(6, 0);
    for (int i = 0; i < 50; i++) feed_ex((fr_t){ 6, 0, 0, 0, 5, 1, 1, 0, -1 });
    CHECK(C.valid_count <= 1 && C.state == AG_ST_IDLE, "repeated cached frame counted: %u", C.valid_count);
    return 1;
}
static int t_invalid_resets(void)
{
    boot();
    for (int i = 0; i < 15; i++) feed(6, 0);
    CHECK(C.valid_count >= 10, "precondition %u", C.valid_count);
    feed_ex((fr_t){ 6, 0, 0, 0, 5, 0, 1, NAN, 3 });
    CHECK(C.valid_count == 0, "invalid frame did not reset counter (%u)", C.valid_count);
    for (int i = 0; i < 19; i++) feed(6, 0);
    CHECK(C.state != AG_ST_RECOVERY_VALIDATION, "validated too early");
    feed(6, 0);
    CHECK(C.state == AG_ST_RECOVERY_VALIDATION, "should validate after 20 new valid frames (%u)", C.valid_count);
    return 1;
}
static int t_stale_resets(void)
{
    boot();
    for (int i = 0; i < 15; i++) feed(6, 0);
    feed_ex((fr_t){ 6, 0, 0, 0, 900, 0, 1, 0, -1 });
    CHECK(C.valid_count == 0, "stale frame did not reset counter");
    return 1;
}

/* ---------- motion ---------- */
static int t_clear_move(void)
{
    to_ready();
    CHECK(C.state == AG_ST_READY, "precondition %s", ag_state_name(C.state));
    CHECK(move(0.6f, 0.2f) == 0, "move rejected");
    CHECK(C.state == AG_ST_MOVING && fabsf(C.auth_v - 0.6f) < 1e-4f && fabsf(C.auth_w - 0.2f) < 1e-4f,
          "state %s auth %f", ag_state_name(C.state), (double)C.auth_v);
    CHECK(core_invariant_ok(&C), "invariant");
    return 1;
}
static int t_corridor(void)
{
    /* aisle shelving to the sides (outside the travel corridor) must not slow the robot down */
    to_ready();
    ag_input_t in;
    memset(&in, 0, sizeof in);
    in.present = 1; in.snap.have_data = 1; in.snap.driver_id = DRIVER;
    for (int k = 0; k < 3; k++) {
        in.snap.seq = ++SEQ;
        for (int i = 0; i < AG_NBEAMS; i++) {
            float a = core_beam_angle_deg(i) * 3.14159265f / 180.0f;
            float sn = fabsf(sinf(a));
            /* side walls 1.5 m from the centre line */
            in.snap.frame.ranges[i] = sn > 0.2f ? fminf(7.9f, 1.5f / sn - 0.35f) : 7.9f;
            in.snap.frame.ranges[i] += 0.001f * (float)k;
        }
        T += 50;
        core_step(&C, &in, T, T);
    }
    move(0.6f, 0);
    CHECK(C.state == AG_ST_MOVING && fabsf(C.auth_v - 0.6f) < 1e-4f, "state %s dmin %f", ag_state_name(C.state), (double)C.dmin);
    /* a box in the corridor 1 m ahead, slightly off-centre, is seen */
    in.snap.seq = ++SEQ;
    in.snap.frame.ranges[8] = 1.0f;
    T += 50;
    core_step(&C, &in, T, T);
    move(0.6f, 0);
    CHECK(C.state == AG_ST_SLOWDOWN && C.dmin < 1.0f, "corridor obstacle missed: state %s dmin %f", ag_state_name(C.state), (double)C.dmin);
    return 1;
}
static int t_vmax_clamp(void)
{
    to_ready();
    move(3.0f, 0);
    CHECK(C.auth_v <= C.cfg.v_max + 1e-5f, "auth %f above v_max", (double)C.auth_v);
    return 1;
}
static int t_warning(void)
{
    to_ready();
    for (int i = 0; i < 3; i++) feed(1.6f, 0);   /* inside warn_dist(0.8) = 1.83 m, outside stop_dist */
    move(0.6f, 0.4f);
    CHECK(C.state == AG_ST_SLOWDOWN, "state %s dmin %f warn %f", ag_state_name(C.state), (double)C.dmin, (double)C.warn_dist);
    CHECK(C.auth_v > 0 && C.auth_v <= C.cfg.v_slow + 1e-5f, "auth %f", (double)C.auth_v);
    CHECK(C.auth_v <= core_v_cap(&C.cfg, C.dmin) + 1e-5f, "auth above v_cap");
    CHECK(core_invariant_ok(&C), "invariant");
    return 1;
}
static int t_protective(void)
{
    to_ready();
    feed(0.4f, 0);
    int r = move(0.5f, 0);
    CHECK(C.state == AG_ST_PROTECTIVE_STOP && C.auth_v == 0 && C.auth_w == 0, "state %s", ag_state_name(C.state));
    CHECK(r == AG_R_OBSTACLE_PROTECTIVE, "move result %s", ag_reason_name((unsigned)r));
    return 1;
}
static int t_inside_stop_dist(void)
{
    to_ready();
    move(1.0f, 0);
    feed(6, 1.0f);
    move(1.0f, 0);
    /* obstacle suddenly at 0.7 m while moving 1 m/s: stopping distance ~1.0 m */
    feed(0.7f, 1.0f);
    CHECK(C.state == AG_ST_PROTECTIVE_STOP && C.auth_v == 0, "state %s", ag_state_name(C.state));
    CHECK(C.reason == AG_R_INSIDE_STOP_DIST, "reason %s", ag_reason_name(C.reason));
    return 1;
}
static int t_protective_clear(void)
{
    to_ready();
    feed(0.4f, 0);
    CHECK(C.state == AG_ST_PROTECTIVE_STOP, "precondition");
    feed(0.65f, 0);   /* above margin but below margin + hysteresis */
    for (int i = 0; i < 20; i++) { move(0.5f, 0); feed(0.65f, 0); }
    CHECK(C.state == AG_ST_PROTECTIVE_STOP, "left stop without hysteresis clearance");
    for (int i = 0; i < 9; i++) { feed(5.0f, 0); move(0.5f, 0); }
    CHECK(C.state == AG_ST_PROTECTIVE_STOP, "left stop before clear_ticks");
    feed(5.0f, 0); move(0.5f, 0); feed(5.0f, 0); move(0.5f, 0);
    CHECK(C.state == AG_ST_MOVING, "should resume after clearing (%s)", ag_state_name(C.state));
    return 1;
}
static int t_bumper(void)
{
    to_ready();
    feed_ex((fr_t){ 6, 0, 0, 1, 5, 0, 1, 0, -1 });
    move(0.3f, 0);
    CHECK(C.state == AG_ST_PROTECTIVE_STOP && C.reason == AG_R_BUMPER && C.auth_v == 0, "state %s reason %s",
          ag_state_name(C.state), ag_reason_name(C.reason));
    return 1;
}
static int t_reverse(void)
{
    to_ready();
    move(-0.5f, 0);
    CHECK(C.auth_v == 0 && C.reason == AG_R_REVERSE_DENIED, "reverse auth %f reason %s", (double)C.auth_v,
          ag_reason_name(C.reason));
    return 1;
}
static int t_cmd_timeout(void)
{
    to_ready();
    move(0.5f, 0);
    CHECK(C.auth_v > 0, "precondition");
    for (int i = 0; i < 8; i++) feed(6, 0.5f);  /* 400 ms, no new command */
    CHECK(C.auth_v == 0 && C.state == AG_ST_READY && C.reason == AG_R_CMD_TIMEOUT, "auth %f state %s reason %s",
          (double)C.auth_v, ag_state_name(C.state), ag_reason_name(C.reason));
    return 1;
}
static int t_nan_command(void)
{
    to_ready();
    move(NAN, NAN);
    CHECK(C.auth_v == 0 && C.auth_w == 0, "NaN command authorised");
    return 1;
}

/* ---------- sensor faults ---------- */
static int t_stale(void)
{
    to_ready(); move(0.5f, 0);
    feed_ex((fr_t){ 6, 0.5f, 0.5f, 0, 400, 0, 1, 0, -1 });
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_STALE && C.auth_v == 0, "state %s reason %s",
          ag_state_name(C.state), ag_reason_name(C.reason));
    return 1;
}
static int t_stale_between_ticks(void)
{
    to_ready(); move(0.5f, 0);
    T += 400;  /* no tick for 400 ms; a move request must see the aged sample */
    int r = move(0.5f, 0);
    CHECK(r != 0 && C.auth_v == 0, "move granted on stale data");
    return 1;
}
static int t_missing(void)
{
    to_ready(); move(0.5f, 0);
    feed_ex((fr_t){ 6, 0, 0, 0, 5, 0, 0, 0, -1 });  /* devctl failed: driver not present */
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.auth_v == 0, "state %s", ag_state_name(C.state));
    return 1;
}
static int t_nan(void)
{
    to_ready();
    feed_ex((fr_t){ 6, 0, 0, 0, 5, 0, 1, NAN, 7 });
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_INVALID, "state %s", ag_state_name(C.state));
    return 1;
}
static int t_out_of_range(void)
{
    to_ready();
    feed_ex((fr_t){ 6, 0, 0, 0, 5, 0, 1, -1.0f, 2 });
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_INVALID, "negative range");
    to_ready();
    feed_ex((fr_t){ 6, 0, 0, 0, 5, 0, 1, 50.0f, 2 });
    CHECK(C.state == AG_ST_SENSOR_FAULT, "range above max");
    to_ready();
    feed_ex((fr_t){ 6, 9.0f, 9.0f, 0, 5, 0, 1, 0, -1 });
    CHECK(C.state == AG_ST_SENSOR_FAULT, "wheel speed implausible");
    return 1;
}
static int t_seq_backwards(void)
{
    to_ready();
    SEQ -= 5;
    feed(6, 0);
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_SEQ_ERROR, "state %s reason %s", ag_state_name(C.state),
          ag_reason_name(C.reason));
    return 1;
}
static int t_frozen(void)
{
    to_ready();
    move(0.6f, 0);
    ag_input_t in;
    memset(&in, 0, sizeof in);
    in.present = 1;
    in.snap.have_data = 1;
    in.snap.driver_id = DRIVER;
    for (int i = 0; i < AG_NBEAMS; i++) in.snap.frame.ranges[i] = 5.0f;
    in.snap.frame.enc_v_left = in.snap.frame.enc_v_right = 0.6f;
    for (int k = 0; k < 12; k++) {
        in.snap.seq = ++SEQ;
        T += 50;
        core_step(&C, &in, T, T);
        move(0.6f, 0);
    }
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_LIDAR_FROZEN, "state %s reason %s", ag_state_name(C.state),
          ag_reason_name(C.reason));
    return 1;
}
static int t_frozen_still_ok(void)
{
    /* identical frames while stationary are physically plausible and must not fault */
    to_ready();
    ag_input_t in;
    memset(&in, 0, sizeof in);
    in.present = 1; in.snap.have_data = 1; in.snap.driver_id = DRIVER;
    for (int i = 0; i < AG_NBEAMS; i++) in.snap.frame.ranges[i] = 5.0f;
    for (int k = 0; k < 20; k++) { in.snap.seq = ++SEQ; T += 50; core_step(&C, &in, T, T); }
    CHECK(C.state == AG_ST_READY, "state %s", ag_state_name(C.state));
    return 1;
}
static int t_encoder(void)
{
    to_ready();
    int k;
    for (k = 0; k < 40 && (C.state == AG_ST_MOVING || C.state == AG_ST_READY); k++) { move(0.6f, 0); feed(6, 0.0f); }
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_ENCODER_MISMATCH && C.auth_v == 0, "state %s reason %s",
          ag_state_name(C.state), ag_reason_name(C.reason));
    CHECK(k >= 10, "fault after only %d frames: too sensitive to start-up transients", k);
    return 1;
}
static int t_runaway(void)
{
    to_ready();
    for (int k = 0; k < 20; k++) feed(6, 0.8f);   /* wheels turning while nothing is authorised */
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_ENCODER_MISMATCH, "state %s", ag_state_name(C.state));
    return 1;
}
static int t_sensor_lost(void)
{
    to_ready(); move(0.5f, 0);
    core_set_sup(&C, AG_SUP_SAFETY_UP, T, T);
    feed(6, 0.5f);
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.reason == AG_R_SENSOR_LOST && C.auth_v == 0, "state %s",
          ag_state_name(C.state));
    return 1;
}
static int t_restart_not_recovered(void)
{
    to_ready(); move(0.5f, 0);
    core_set_sup(&C, AG_SUP_SAFETY_UP, T, T);                 /* crash */
    feed_ex((fr_t){ 6, 0, 0, 0, 5, 0, 0, 0, -1 });
    CHECK(C.state == AG_ST_SENSOR_FAULT, "fault expected");
    core_set_sup(&C, AG_SUP_SAFETY_UP | AG_SUP_SENSOR_UP, T, T);  /* restarted */
    DRIVER = 200;
    SEQ = 0;
    feed(6, 0);
    CHECK(C.state == AG_ST_RECOVERY_PENDING, "restart must lead to RECOVERY_PENDING, got %s", ag_state_name(C.state));
    CHECK(move(0.5f, 0) != 0 && C.auth_v == 0, "motion granted after restart");
    for (int i = 0; i < 25; i++) feed(6, 0);
    CHECK(C.state == AG_ST_RECOVERY_VALIDATION && C.auth_v == 0, "state %s", ag_state_name(C.state));
    CHECK(move(0.5f, 0) != 0, "motion before ACK");
    CHECK(core_ack(&C, T, T) == 0 && C.state == AG_ST_READY, "ACK");
    CHECK(C.auth_v == 0, "old request must not resume motion after ACK");
    return 1;
}
static int t_validation_lost(void)
{
    boot();
    for (int i = 0; i < 25; i++) feed(6, 0);
    CHECK(C.state == AG_ST_RECOVERY_VALIDATION, "pre");
    feed_ex((fr_t){ 6, 0, 0, 0, 5, 0, 1, NAN, 1 });
    CHECK(C.state == AG_ST_RECOVERY_PENDING && C.valid_count == 0, "state %s", ag_state_name(C.state));
    CHECK(core_ack(&C, T, T) != 0, "ACK accepted after validation lost");
    return 1;
}

/* ---------- E-stop and lockout ---------- */
static int t_estop(void)
{
    to_ready();
    move(0.5f, 0);
    core_estop(&C, T, T);
    CHECK(C.state == AG_ST_EMERGENCY_STOP && C.auth_v == 0, "estop state");
    for (int i = 0; i < 30; i++) feed(6, 0);
    CHECK(C.state == AG_ST_EMERGENCY_STOP, "estop must stay latched");
    CHECK(core_ack(&C, T, T) != 0, "ACK must not clear estop");
    CHECK(move(0.5f, 0) != 0 && C.auth_v == 0, "motion in estop");
    CHECK(core_reset(&C, T, T) == 0 && C.state == AG_ST_RECOVERY_PENDING, "reset -> %s", ag_state_name(C.state));
    CHECK(move(0.5f, 0) != 0, "motion right after reset");
    for (int i = 0; i < 25; i++) feed(6, 0);
    CHECK(core_ack(&C, T, T) == 0 && C.state == AG_ST_READY, "recovery after reset");
    return 1;
}
static int t_reset_without_estop(void)
{
    to_ready();
    CHECK(core_reset(&C, T, T) == AG_R_RESET_REJECTED && C.state == AG_ST_READY, "reset without estop");
    return 1;
}
static int t_lockout(void)
{
    to_ready(); move(0.5f, 0);
    core_set_sup(&C, AG_SUP_SAFETY_UP | AG_SUP_LOCKOUT, T, T);
    feed(6, 0);
    CHECK(C.state == AG_ST_LOCKOUT && C.auth_v == 0, "state %s", ag_state_name(C.state));
    for (int i = 0; i < 30; i++) feed(6, 0);
    core_set_sup(&C, AG_SUP_SAFETY_UP | AG_SUP_LOCKOUT | AG_SUP_SENSOR_UP, T, T);
    for (int i = 0; i < 30; i++) feed(6, 0);
    CHECK(C.state == AG_ST_LOCKOUT, "sensor up must not clear LOCKOUT");
    CHECK(core_ack(&C, T, T) != 0 && move(0.5f, 0) != 0, "ack/move in lockout");
    core_set_sup(&C, AG_SUP_SAFETY_UP | AG_SUP_SENSOR_UP, T, T);
    feed(6, 0);
    CHECK(C.state == AG_ST_RECOVERY_PENDING, "after operator reset: %s", ag_state_name(C.state));
    for (int i = 0; i < 25; i++) feed(6, 0);
    CHECK(core_ack(&C, T, T) == 0, "ack after lockout recovery");
    return 1;
}
static int t_estop_over_lockout(void)
{
    to_ready();
    core_set_sup(&C, AG_SUP_SAFETY_UP | AG_SUP_LOCKOUT, T, T);
    core_estop(&C, T, T);
    CHECK(C.state == AG_ST_EMERGENCY_STOP, "estop has priority");
    core_reset(&C, T, T);
    feed(6, 0);
    CHECK(C.state == AG_ST_LOCKOUT, "lockout persists after estop reset (%s)", ag_state_name(C.state));
    return 1;
}

/* ---------- events ---------- */
static int t_events(void)
{
    to_ready();
    feed(0.4f, 0);
    ag_event_t ev[64];
    uint32_t n = core_events_since(&C, 0, ev, 64);
    CHECK(n >= 4, "few events %u", n);
    for (uint32_t i = 1; i < n; i++) CHECK(ev[i].id == ev[i - 1].id + 1, "ids not consecutive");
    CHECK(ev[n - 1].to == AG_ST_PROTECTIVE_STOP, "last event %s", ag_state_name(ev[n - 1].to));
    /* overflow the ring and ask for old ids */
    for (int i = 0; i < 700; i++) { core_ack(&C, T, T); }
    n = core_events_since(&C, 0, ev, 64);
    CHECK(n == 64 && ev[0].id == C.next_id - AG_RING, "ring wrap oldest=%u next=%u", ev[0].id, C.next_id);
    return 1;
}

/* ---------- randomized invariant (SR-0) ---------- */
static uint32_t rng = 12345;
static uint32_t rnd(void) { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return rng; }
static float rf(float lo, float hi) { return lo + (hi - lo) * (float)(rnd() % 10000) / 10000.0f; }

static int t_fuzz(void)
{
    uint32_t seq_back = 0, gap_acc = 0;
    /* Mostly plausible operation with rare, randomly placed faults, so that the controller spends a
     * large share of steps authorising motion while every kind of fault and request is exercised. */
    boot();
    uint32_t moving = 0, faults = 0;
    for (int step = 0; step < 200000; step++) {
        uint32_t a = rnd() % 1000;
        if (a < 520) {
            int bad = (rnd() % 60) == 0;
            fr_t f = { rf(0.2f, 7.5f), 0, 0, 0, rnd() % 60, 0, 1, 0, -1 };
            float vtrue = C.prev_auth_v;                    /* plant roughly follows the command */
            f.vl = f.vr = vtrue + rf(-0.02f, 0.02f);
            if (bad) {
                faults++;
                switch (rnd() % 8) {
                case 0: f.age = 300 + rnd() % 500; f.same_seq = 1; break;   /* stale: the old frame re-read */
                case 1: f.r_override = NAN; f.beam = (int)(rnd() % AG_NBEAMS); break;
                case 2: f.same_seq = 1; break;                     /* cached */
                case 3: f.present = 0; break;                      /* driver gone */
                case 4: f.bump = 1; break;
                case 5: SEQ -= 3; seq_back = 3; break;             /* one out-of-order frame */
                case 6: DRIVER++; break;                           /* driver restarted */
                default: f.vl = f.vr = rf(-3.5f, 3.5f); break;     /* implausible encoder */
                }
            }
            feed_ex(f);
            if (seq_back) { SEQ += seq_back; seq_back = 0; }   /* stream continues at capture time */
        } else if (a < 900) {
            move(rf(-0.3f, 1.6f), rf(-1.5f, 1.5f));
        } else if (a < 960) {
            core_ack(&C, T, T);
        } else if (a < 965) {
            core_estop(&C, T, T);
        } else if (a < 975) {
            core_reset(&C, T, T);
        } else if (a < 985) {
            uint32_t bits = AG_SUP_SAFETY_UP | AG_SUP_SENSOR_UP;
            uint32_t r = rnd() % 20;
            if (r == 0) bits &= ~AG_SUP_SENSOR_UP;
            if (r == 1) bits |= AG_SUP_LOCKOUT;
            core_set_sup(&C, bits, T, T);
        } else {
            { uint32_t gap = rnd() % 500; T += gap; gap_acc += gap; if (rnd() % 64) SEQ += gap_acc / 50; gap_acc %= 50; }   /* host capture clock runs with time; sometimes a real backlog */
        }
        if (!core_invariant_ok(&C)) {
            snprintf(detail, sizeof detail, "SR-0 violated at step %d state %s auth %f/%f sensor_ok %d req %f", step,
                     ag_state_name(C.state), (double)C.auth_v, (double)C.auth_w, C.sensor_ok, (double)C.req_v);
            return 0;
        }
        if (C.auth_v != 0 || C.auth_w != 0) moving++;
    }
    CHECK(moving > 20000, "fuzz rarely reached motion (%u steps) - test not meaningful", moving);
    printf("     fuzz: 200000 steps, %u injected sensor faults, %u steps with non-zero authorisation, SR-0 held on every step\n",
           faults, moving);
    return 1;
}

/* ---------- gateway parser ---------- */
static int t_parse_ok(void)
{
    gw_cmd_t c;
    const char *f = "F 42 0.5 0.5 0 1 2 3 4 5 6 7 7.5 6 5 4 3 2 1 0.5";
    CHECK(gw_parse_line(f, strlen(f), &c) == GW_OK && c.op == 'F' && c.frame.plant_seq == 42 &&
          c.frame.ranges[14] == 0.5f && c.frame.magic == AG_FRAME_MAGIC && c.frame.size == sizeof(ag_frame_t), "frame");
    CHECK(gw_parse_line("M 7 0.5 -0.25", 13, &c) == GW_OK && c.id == 7 && c.v == 0.5f && c.w == -0.25f, "move");
    CHECK(gw_parse_line("A 8", 3, &c) == GW_OK && c.op == 'A' && c.id == 8, "ack");
    CHECK(gw_parse_line("X 9 2", 5, &c) == GW_OK && c.arg == 2, "fault");
    CHECK(gw_parse_line("C 10 0", 6, &c) == GW_OK && c.arg == 0, "crash");
    return 1;
}
static int t_sup_silent(void)
{
    /* supervisor stops sending notices: sensor data is no longer trusted, motion denied */
    to_ready();
    for (int i = 0; i < 5; i++) { feed(6.0f, 0.6f); move(0.6f, 0); }
    CHECK(C.state == AG_ST_MOVING, "moving first: %s", ag_state_name(C.state));
    ag_input_t in; memset(&in, 0, sizeof in);
    in.present = 1; in.snap.have_data = 1; in.snap.driver_id = DRIVER;
    for (int k = 0; k < 20; k++) {
        in.snap.seq = ++SEQ;
        for (int i = 0; i < AG_NBEAMS; i++) in.snap.frame.ranges[i] = 6.0f + 0.001f * (float)((SEQ + (uint32_t)i) % 7);
        in.snap.frame.enc_v_left = in.snap.frame.enc_v_right = 0.6f;
        in.snap.frame.plant_seq = SEQ; T += 50; (core_step)(&C, &in, T, T); move(0.6f, 0);
    }
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.auth_v == 0.0f, "state %s auth %f", ag_state_name(C.state), (double)C.auth_v);
    return 1;
}
static int t_frozen_validation(void)
{
    /* a frozen LiDAR picture never completes recovery validation, even with the robot standing still */
    boot();
    ag_input_t in; memset(&in, 0, sizeof in);
    in.present = 1; in.snap.have_data = 1; in.snap.driver_id = DRIVER;
    for (int i = 0; i < AG_NBEAMS; i++) in.snap.frame.ranges[i] = 5.0f;
    for (int k = 0; k < 60; k++) { in.snap.seq = ++SEQ; T += 50; core_step(&C, &in, T, T); }
    CHECK(C.state != AG_ST_RECOVERY_VALIDATION && C.valid_count < C.cfg.n_valid, "state %s valid %u", ag_state_name(C.state), C.valid_count);
    CHECK(core_ack(&C, T, T) != 0 && C.state != AG_ST_READY, "ACK must be rejected");
    return 1;
}
static int t_enc_zero_stopdist(void)
{
    /* encoder reads 0 while moving: stopping distance still assumes the authorised speed */
    to_ready();
    for (int i = 0; i < 5; i++) { feed(7.0f, 0.6f); move(0.6f, 0); }
    feed(7.0f, 0.0f); move(0.6f, 0);
    ag_cfg_t k; core_default_cfg(&k);
    CHECK(C.stop_dist >= core_stop_dist(&k, 0.59f), "stop_dist %f", (double)C.stop_dist);
    return 1;
}
static int t_resolution_clamp(void)
{
    /* a configured v_max above what 15 beams can protect is clamped at init */
    ag_cfg_t k; core_default_cfg(&k); k.v_max = 1.0f;
    ag_core_t c2; core_init(&c2, &k, 1000, 1);
    float vr = core_v_resolution(&k);
    CHECK(vr > 0.5f && vr < 0.8f, "v_resolution %f", (double)vr);
    CHECK(c2.cfg.v_max <= vr + 1e-6f && c2.cfg.v_slow <= c2.cfg.v_max, "v_max %f", (double)c2.cfg.v_max);
    return 1;
}
static int t_blindspot_sweep(void)
{
    /* sweep a 0.30 m circle across every lateral offset that would collide (|y| < 0.5 m from the travel line
       through... the robot centre) and every distance; ranges come from a ray model with beams starting at the
       body edge (as the simulator does). Wherever the controller does NOT see it, the true distance to contact
       must still be enough to stop from v_max with the reaction + latency allowance and >= 0.25 m to spare. */
    const float R = 0.35f, rob = 0.15f;
    float worst = 99.0f;
    for (int iy = 0; iy <= 50; iy++) {
        float y = 0.01f * (float)iy;
        for (int ix = 600; ix >= 40; ix--) {
            float x = 0.01f * (float)ix;
            float contact = x - sqrtf((R + rob) * (R + rob) - y * y);
            if (contact <= 0.0f) break;
            boot(); for (int i = 0; i < 25; i++) feed(7.9f, 0); core_ack(&C, T, T);
            ag_input_t in; memset(&in, 0, sizeof in);
            in.present = 1; in.snap.have_data = 1; in.snap.driver_id = DRIVER; in.snap.seq = ++SEQ;
            for (int i = 0; i < AG_NBEAMS; i++) {
                float a = core_beam_angle_deg(i) * 3.14159265f / 180.0f, dx = cosf(a), dy = sinf(a);
                float ox = R * dx - x, oy = R * dy - y;                 /* ray origin relative to circle centre */
                float b = ox * dx + oy * dy, cc = ox * ox + oy * oy - rob * rob, disc = b * b - cc;
                float t = (disc >= 0.0f) ? -b - sqrtf(disc) : -1.0f;
                in.snap.frame.ranges[i] = (t > 0.0f && t < 7.9f) ? t : 7.9f + 0.001f * (float)(SEQ % 7);
            }
            T += 50; core_step(&C, &in, T, T);
            if (C.dmin >= 7.0f && contact < worst) worst = contact;   /* not seen at this position */
        }
    }
    float v = C.cfg.v_max;
    float need = v * (C.cfg.t_react + C.cfg.extra_lat) + v * v / (2.0f * C.cfg.a_brake) + 0.25f;
    CHECK(worst >= need, "worst unseen distance to contact %.3f m < required %.3f m at v_max %.2f", (double)worst, (double)need, (double)v);
    printf("    (closest unseen 0.30 m object: %.3f m to contact; required %.3f m at v_max %.2f m/s)\n", (double)worst, (double)need, (double)v);
    return 1;
}
static int t_lag_backlog(void)
{
    /* frames keep arriving every 50 ms with small age, but the link has queued them 400 ms behind capture */
    to_ready();
    for (int i = 0; i < 30; i++) feed(6.0f, 0);
    CHECK(C.state == AG_ST_READY, "ready first: %s", ag_state_name(C.state));
    T += 400;                                     /* backlog appears: arrival now 400 ms later than capture clock */
    for (int i = 0; i < 3; i++) feed(6.0f, 0);
    CHECK(C.sensor_ok == 0 && C.sensor_reason == AG_R_STALE, "lag %u reason %s", C.lag_ms, ag_reason_name(C.sensor_reason));
    CHECK(C.auth_v == 0.0f && C.state == AG_ST_SENSOR_FAULT, "state %s", ag_state_name(C.state));
    return 1;
}
static int t_lag_constant_and_jitter(void)
{
    /* a constant delay present from the start is invisible (documented); +-25 ms arrival jitter never trips */
    boot();
    T += 1000;                                    /* 1 s delay from the very first frame */
    for (int i = 0; i < 25; i++) feed(6.0f, 0);
    core_ack(&C, T, T);
    for (int i = 0; i < 400; i++) { T += (i % 2) ? 25 : -25; feed(6.0f, 0); }
    CHECK(C.state == AG_ST_READY && C.sensor_ok, "state %s lag %u", ag_state_name(C.state), C.lag_ms);
    return 1;
}
static int t_lag_seq_backwards(void)
{
    /* the host capture clock goes backwards while the driver stream continues: fail closed, never re-arm silently */
    to_ready();
    for (int i = 0; i < 5; i++) { feed(6.0f, 0.6f); move(0.6f, 0); }
    CHECK(C.state == AG_ST_MOVING, "moving first: %s", ag_state_name(C.state));
    ag_input_t in; memset(&in, 0, sizeof in);
    in.present = 1; in.snap.have_data = 1; in.snap.driver_id = DRIVER;
    uint32_t base = C.lag_last_seq - 20u;                       /* 1 s behind the last capture stamp */
    CHECK(C.lag_last_seq > 20u, "setup seq %u", C.lag_last_seq);
    for (int k = 0; k < 30; k++) {
        in.snap.seq = ++SEQ;
        for (int i = 0; i < AG_NBEAMS; i++) in.snap.frame.ranges[i] = 6.0f + 0.001f * (float)((SEQ + (uint32_t)i) % 7);
        in.snap.frame.enc_v_left = in.snap.frame.enc_v_right = 0.6f;
        in.snap.frame.plant_seq = base + (uint32_t)k / 2u;      /* creeping forward but still behind */
        T += 50; C.sup_rx_ms = T; (core_step)(&C, &in, T, T); move(0.6f, 0);
        CHECK(C.auth_v == 0.0f, "frame %d authorised %f", k, (double)C.auth_v);
    }
    CHECK(C.state == AG_ST_SENSOR_FAULT && C.sensor_reason == AG_R_SEQ_ERROR, "state %s reason %s", ag_state_name(C.state), ag_reason_name(C.sensor_reason));
    return 1;
}
/* link handshake crypto: SHA-256 (FIPS 180-4 "abc") and HMAC-SHA-256 (RFC 4231 cases 1, 2 and 6) */
static int t_hmac_vectors(void)
{
    uint8_t o[32], k[131]; char hx[65];
    ag_sha256((const uint8_t *)"abc", 3, o); ag_hex(o, 32, hx);
    CHECK(strcmp(hx, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") == 0, "sha256 abc %s", hx);
    memset(k, 0x0b, 20);
    ag_hmac_sha256(k, 20, (const uint8_t *)"Hi There", 8, o); ag_hex(o, 32, hx);
    CHECK(strcmp(hx, "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7") == 0, "rfc4231 #1 %s", hx);
    ag_hmac_sha256((const uint8_t *)"Jefe", 4, (const uint8_t *)"what do ya want for nothing?", 28, o); ag_hex(o, 32, hx);
    CHECK(strcmp(hx, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843") == 0, "rfc4231 #2 %s", hx);
    memset(k, 0xaa, 131);
    const char *m6 = "Test Using Larger Than Block-Size Key - Hash Key First";
    ag_hmac_sha256(k, 131, (const uint8_t *)m6, strlen(m6), o); ag_hex(o, 32, hx);
    CHECK(strcmp(hx, "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54") == 0, "rfc4231 #6 %s", hx);
    uint8_t a[4] = {1, 2, 3, 4}, b[4] = {1, 2, 3, 5};
    CHECK(ag_ct_eq(a, a, 4) && !ag_ct_eq(a, b, 4), "ct_eq");
    CHECK(ag_unhex("zz", 1, a) != 0, "unhex rejects non-hex");
    return 1;
}

static int t_lag_driver_restart(void)
{
    /* a restarted driver (new id, new seq base) starts a new window instead of looking like huge lag */
    to_ready();
    for (int i = 0; i < 10; i++) feed(6.0f, 0);
    DRIVER++; SEQ = 5;
    for (int i = 0; i < 30; i++) feed(6.0f, 0);
    CHECK(C.sensor_ok && C.sensor_reason == AG_R_OK, "reason %s lag %u", ag_reason_name(C.sensor_reason), C.lag_ms);
    return 1;
}
static int t_parse_reject(void)
{
    gw_cmd_t c;
    struct { const char *s; int e; } bad[] = {
        { "", GW_E_EMPTY }, { "Q 1", GW_E_UNKNOWN_OP }, { "MM 1 0 0", GW_E_UNKNOWN_OP }, { "M 1 0", GW_E_ARG_COUNT },
        { "M 1 0 0 0", GW_E_ARG_COUNT }, { "M 1  0 0", GW_E_BAD_CHAR }, { "M 1 0 0 ", GW_E_BAD_CHAR },
        { "M -1 0 0", GW_E_BAD_NUMBER }, { "M 1x 0 0", GW_E_BAD_NUMBER }, { "M 99999999999 0 0", GW_E_BAD_NUMBER },
        { "M 1 0.5abc 0", GW_E_BAD_NUMBER }, { "M 1 9 0", GW_E_RANGE }, { "M 1 nan 0", GW_E_RANGE },
        { "X 1 5", GW_E_RANGE }, { "C 1 3", GW_E_RANGE }, { "A 1; rm -rf /", GW_E_ARG_COUNT },
        { "A $(reboot)", GW_E_BAD_NUMBER }, { "A\t1", GW_E_BAD_CHAR }, { "F 1 0 0 2 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1", GW_E_RANGE },
        { "F 1 0 0 0 1 1 1", GW_E_ARG_COUNT }, { " A 1", GW_E_BAD_CHAR },
    };
    for (unsigned i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        int e = gw_parse_line(bad[i].s, strlen(bad[i].s), &c);
        CHECK(e == bad[i].e, "'%s' -> %s, expected %s", bad[i].s, gw_err_name(e), gw_err_name(bad[i].e));
    }
    char longl[600];
    memset(longl, '1', sizeof longl);
    longl[0] = 'A'; longl[1] = ' ';
    CHECK(gw_parse_line(longl, sizeof longl, &c) == GW_E_TOO_LONG, "too long");
    char bin[4] = { 'A', ' ', '\x01', '1' };
    CHECK(gw_parse_line(bin, 4, &c) == GW_E_BAD_CHAR, "control char");
    return 1;
}
static int t_parse_nan_frame(void)
{
    gw_cmd_t c;
    const char *f = "F 1 0 0 0 nan 2 3 4 5 6 7 7.5 6 5 4 3 2 1 0.5";
    CHECK(gw_parse_line(f, strlen(f), &c) == GW_OK && isnan(c.frame.ranges[0]),
          "NaN reading must pass the transport so the driver/controller can flag it");
    return 1;
}

int main(void)
{
    printf("AisleGuard unit tests (safety core + gateway parser)\n");
    run("U01", "stopping distance formula", t_stopdist);
    run("U02", "v_cap is the inverse of stopping distance", t_vcap);
    run("U03", "LiDAR beam geometry", t_beams);
    run("U10", "boot: INITIALIZING -> IDLE, motion denied", t_boot_denies);
    run("U11", "recovery needs n_valid new frames then ACK", t_recovery_count);
    run("U12", "ACK rejected outside RECOVERY_VALIDATION", t_ack_wrong_state);
    run("U13", "ACK rejected when data is stale at ACK time", t_ack_stale);
    run("U14", "repeated (cached) frame does not count toward recovery", t_same_seq_no_count);
    run("U15", "invalid frame resets the validation counter", t_invalid_resets);
    run("U16", "stale frame resets the validation counter", t_stale_resets);
    run("U17", "losing validity in RECOVERY_VALIDATION returns to RECOVERY_PENDING", t_validation_lost);
    run("U20", "clear path: MOVING, authorised = requested", t_clear_move);
    run("U21", "speed request above v_max is clamped", t_vmax_clamp);
    run("U2A", "side shelving outside the travel corridor is ignored; corridor obstacle is not", t_corridor);
    run("U22", "warning zone: SLOWDOWN capped at v_slow and v_cap", t_warning);
    run("U23", "protective zone: PROTECTIVE_STOP, move rejected", t_protective);
    run("U24", "obstacle inside stopping distance at speed: PROTECTIVE_STOP", t_inside_stop_dist);
    run("U25", "leaving PROTECTIVE_STOP needs hysteresis + clear_ticks", t_protective_clear);
    run("U26", "bumper contact: PROTECTIVE_STOP", t_bumper);
    run("U27", "reverse motion denied (no rear coverage)", t_reverse);
    run("U28", "command timeout: authorisation drops to 0", t_cmd_timeout);
    run("U29", "NaN command is never authorised", t_nan_command);
    run("U30", "stale LiDAR: SENSOR_FAULT", t_stale);
    run("U31", "stale between ticks: move request denied", t_stale_between_ticks);
    run("U32", "missing driver: SENSOR_FAULT", t_missing);
    run("U33", "NaN reading: SENSOR_FAULT INVALID", t_nan);
    run("U34", "out-of-range readings: SENSOR_FAULT", t_out_of_range);
    run("U35", "sequence going backwards: SEQ_ERROR", t_seq_backwards);
    run("U36", "frozen LiDAR while encoders move: LIDAR_FROZEN", t_frozen);
    run("U37", "identical frames while stationary are accepted", t_frozen_still_ok);
    run("U38", "encoder reports no motion while authorised: ENCODER_MISMATCH", t_encoder);
    run("U39", "wheels turning with no authorisation: ENCODER_MISMATCH", t_runaway);
    run("U40", "supervisor reports sensor lost: SENSOR_FAULT", t_sensor_lost);
    run("U41", "restarted sensor is not a recovered sensor", t_restart_not_recovered);
    run("U42", "silent supervisor: sensor untrusted, motion denied", t_sup_silent);
    run("U43", "frozen LiDAR picture cannot pass recovery validation", t_frozen_validation);
    run("U45", "v_max clamped to what the beam pattern can protect", t_resolution_clamp);
    run("U46", "0.30 m object sweep: every unseen position still allows a stop", t_blindspot_sweep);
    run("U47", "transport backlog (frames queued 400 ms) is treated as stale", t_lag_backlog);
    run("U48", "constant delay is not flagged; 25 ms jitter does not trip", t_lag_constant_and_jitter);
    run("U49", "driver restart resets the lag window", t_lag_driver_restart);
    run("U4B", "capture clock going backwards fails closed", t_lag_seq_backwards);
    run("U4A", "SHA-256 / HMAC-SHA-256 known-answer vectors (link handshake)", t_hmac_vectors);
    run("U44", "zero encoder does not shrink the stopping distance", t_enc_zero_stopdist);
    run("U50", "E-stop latches; RESET then validation + ACK required", t_estop);
    run("U51", "RESET without E-stop rejected", t_reset_without_estop);
    run("U52", "LOCKOUT blocks motion; only operator reset clears it", t_lockout);
    run("U53", "E-stop has priority, LOCKOUT persists after E-stop reset", t_estop_over_lockout);
    run("U60", "event log ids, ordering and ring wrap", t_events);
    run("U70", "gateway parser accepts valid commands", t_parse_ok);
    run("U71", "gateway parser rejects malformed/unknown/injection input", t_parse_reject);
    run("U72", "NaN sensor values pass transport for downstream rejection", t_parse_nan_frame);
    run("U90", "SR-0 invariant holds over 200000 randomized steps", t_fuzz);
    printf("SUMMARY unit total=%d pass=%d fail=%d\n", npass + nfail, npass, nfail);
    return nfail ? 1 : 0;
}
