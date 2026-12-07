/*
 * AisleGuard deterministic safety core.
 * Pure logic: no I/O, no clocks. Every input, including time, is passed in, so the
 * same code is exercised by the controller (ag_safety) and by the unit tests (ag_unit) on QNX.
 * SPDX-License-Identifier: Apache-2.0
 */
#ifndef SAFETY_CORE_H
#define SAFETY_CORE_H

#define AG_FRAME_MS 50   /* host frame clock unit: seq advances once per 50 ms of host capture time */
#define AG_SUP_STALE_MS 750u   /* supervisor notices arrive every 250 ms */
#include <stdint.h>
#include "ag_proto.h"

#define AG_RING 512

typedef struct {
    float    margin;          /* protective clearance at standstill, m */
    float    warn_extra;      /* warning band beyond the stopping distance, m */
    float    v_max;           /* m/s */
    float    v_slow;          /* speed cap inside the warning band, m/s */
    float    t_react;         /* s, assumed reaction time in the envelope */
    float    a_brake;         /* m/s^2, assumed braking deceleration */
    float    hyst;            /* m, extra clearance required to leave PROTECTIVE_STOP */
    float    w_max;           /* rad/s */
    float    robot_radius;    /* m, LiDAR ranges are measured from the body edge */
    float    corridor_half;   /* m, half-width of the protective travel corridor */
    float    min_obj_w;       /* m, smallest object the beam pattern must resolve (declared assumption) */
    float    extra_lat;       /* s, latency allowance on top of t_react (frame + tick) */
    uint32_t stale_ms;
    uint32_t cmd_timeout_ms;
    uint32_t n_valid;         /* consecutive new valid frames needed for recovery */
    uint32_t clear_ticks;     /* consecutive clear frames to leave PROTECTIVE_STOP */
    uint32_t frozen_frames;   /* identical LiDAR frames while moving -> disagreement */
    uint32_t enc_frames;      /* encoder/command mismatch frames -> fault */
} ag_cfg_t;

typedef struct {
    int           present;    /* 1 if the driver answered devctl */
    ag_snapshot_t snap;
    uint32_t      age_ms;     /* age of snap at sample time */
} ag_input_t;

typedef struct {
    ag_cfg_t   cfg;
    uint16_t   state;
    uint16_t   reason;
    uint32_t   tick;

    /* last input and when it was sampled (monotonic ms) */
    ag_input_t in;
    uint64_t   in_t;
    int        have_in;

    /* sensor tracking */
    int        have_last;
    uint32_t   last_seq;
    uint32_t   last_driver;
    float      last_ranges[AG_NBEAMS];
    uint32_t   frozen_cnt;
    uint32_t   enc_cnt;
    uint32_t   valid_count;
    uint32_t   clear_cnt;
    uint32_t   sensor_reason;
    int        sensor_ok;
    uint32_t   age_ms;

    /* supervisor level state */
    uint32_t   sup_bits;
    int        sup_known;
    uint64_t   sup_rx_ms;      /* mono time of the last supervisor state notice */
    uint64_t   now_ms;         /* mono time of the current step */
    uint32_t   same_cnt;       /* consecutive bit-identical LiDAR frames */
    /* transport-lag check: seq is the host capture clock in 50 ms units */
    int64_t    lag_min_a, lag_min_b;
    uint64_t   lag_bucket_t;
    uint32_t   lag_warm, lag_ms, lag_last_seq;
    int        lag_init, lag_stale;
    int lag_back;            /* last frame carried a capture stamp older than the previous one */

    /* command */
    float      req_v, req_w;
    uint64_t   req_t;
    int        have_req;
    uint32_t   cmd_id;
    float      auth_v, auth_w, prev_auth_v;
    float      dmin, stop_dist, warn_dist, v_cap, v_enc;
    int        estop_latched;
    uint32_t   moves_limited, moves_denied;
    int        denied_edge;

    /* event ring */
    ag_event_t ring[AG_RING];
    uint32_t   next_id;       /* id of next event, starts at 1 */
    uint64_t   rt_ms;         /* wall-clock ms for event stamps (set by caller) */
} ag_core_t;

void     core_default_cfg(ag_cfg_t *cfg);
void     core_init(ag_core_t *c, const ag_cfg_t *cfg, uint64_t mono_ms, uint64_t rt_ms);

/* One control step. in == NULL re-evaluates with the last sample (aged to now). */
void     core_step(ag_core_t *c, const ag_input_t *in, uint64_t mono_ms, uint64_t rt_ms);

/* Supervisor level notification (AG_SUP_* bits). Re-evaluates immediately (fail fast). */
void     core_set_sup(ag_core_t *c, uint32_t bits, uint64_t mono_ms, uint64_t rt_ms);

/* Requests. Return 0 if accepted, otherwise an AG_R_* rejection reason. */
int      core_move(ag_core_t *c, uint32_t id, float v, float w, uint64_t mono_ms, uint64_t rt_ms);
int      core_ack(ag_core_t *c, uint64_t mono_ms, uint64_t rt_ms);
int      core_estop(ag_core_t *c, uint64_t mono_ms, uint64_t rt_ms);
int      core_reset(ag_core_t *c, uint64_t mono_ms, uint64_t rt_ms);
void     core_shutdown(ag_core_t *c, uint64_t rt_ms);

/* Envelope maths (exposed for tests) */
float    core_stop_dist(const ag_cfg_t *cfg, float v);
/* Highest speed at which an object of width min_obj_w is guaranteed to be seen by at least one beam
 * before it is inside the braking distance (+ margin). core_init clamps v_max to this. */
float    core_v_resolution(const ag_cfg_t *cfg);
float    core_v_cap(const ag_cfg_t *cfg, float d);
float    core_beam_angle_deg(int i);

/* Copy events with id > since into out (max n). Returns count. */
uint32_t core_events_since(const ag_core_t *c, uint32_t since, ag_event_t *out, uint32_t n);

void     core_fill_status(const ag_core_t *c, ag_status_t *st);

/* Invariant SR-0, recomputed independently of the decision code (used by tests). */
int      core_invariant_ok(const ag_core_t *c);

#endif
