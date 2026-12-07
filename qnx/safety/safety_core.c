/*
 * AisleGuard deterministic safety core. See safety_core.h and docs/SAFETY_DESIGN.md.
 * SPDX-License-Identifier: Apache-2.0
 */
#include "safety_core.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

void core_default_cfg(ag_cfg_t *cfg)
{
    cfg->margin = 0.50f;
    cfg->warn_extra = 1.00f;
    cfg->v_max = 1.00f;
    cfg->v_slow = 0.35f;
    cfg->t_react = 0.15f;
    cfg->a_brake = 1.50f;
    cfg->hyst = 0.20f;
    cfg->w_max = 1.20f;
    cfg->robot_radius = 0.35f;
    cfg->corridor_half = 0.50f;
    cfg->min_obj_w = 0.30f;
    cfg->extra_lat = 0.10f;
    cfg->stale_ms = 300;
    cfg->cmd_timeout_ms = 300;
    cfg->n_valid = 20;
    cfg->clear_ticks = 10;
    cfg->frozen_frames = 8;
    cfg->enc_frames = 14;
}

float core_beam_angle_deg(int i)
{
    return -AG_FOV_DEG / 2.0f + (float)i * (AG_FOV_DEG / (float)(AG_NBEAMS - 1));
}

float core_stop_dist(const ag_cfg_t *cfg, float v)
{
    if (!(v > 0.0f)) v = 0.0f;
    return cfg->margin + v * cfg->t_react + (v * v) / (2.0f * cfg->a_brake);
}

/* Largest speed whose stopping distance still fits inside d. */
float core_v_resolution(const ag_cfg_t *cfg)
{
    /* adjacent beams are dtheta apart; a circle of diameter W at centre distance r spans 2*asin(W/2r) and is
       hit by some beam for sure while r <= (W/2)/sin(dtheta/2). Its surface is then r - W/2 - robot_radius from
       the body edge. Every speed whose (margin + reaction incl. extra latency + braking) fits is allowed. */
    const float pi = 3.14159265f;
    float dth = (AG_FOV_DEG / (float)(AG_NBEAMS - 1)) * pi / 180.0f;
    float r_g = (cfg->min_obj_w / 2.0f) / sinf(dth / 2.0f);
    float d = r_g - cfg->min_obj_w / 2.0f - cfg->robot_radius;
    if (!(d > cfg->margin)) return 0.0f;
    float a = cfg->a_brake, t = cfg->t_react + cfg->extra_lat;
    float v = a * (-t + sqrtf(t * t + 2.0f * (d - cfg->margin) / a));
    return v > 0.0f ? v : 0.0f;
}

float core_v_cap(const ag_cfg_t *cfg, float d)
{
    if (!(d > cfg->margin)) return 0.0f;
    float a = cfg->a_brake, t = cfg->t_react;
    float v = a * (-t + sqrtf(t * t + 2.0f * (d - cfg->margin) / a));
    return v > 0.0f ? v : 0.0f;
}

static int motion_state(unsigned s)
{
    return s == AG_ST_READY || s == AG_ST_MOVING || s == AG_ST_SLOWDOWN || s == AG_ST_PROTECTIVE_STOP;
}

static void push_event(ag_core_t *c, uint16_t type, uint16_t from, uint16_t to, uint16_t reason, const char *text)
{
    ag_event_t *e = &c->ring[c->next_id % AG_RING];
    memset(e, 0, sizeof *e);
    e->id = c->next_id++;
    e->t_ms = c->rt_ms;
    e->type = type;
    e->from = from;
    e->to = to;
    e->reason = reason;
    e->dmin = c->dmin;
    e->auth_v = c->auth_v;
    e->v_enc = c->v_enc;
    e->sensor_seq = c->have_in ? c->in.snap.seq : 0;
    e->sensor_reason = c->sensor_reason;
    e->sup_bits = c->sup_bits;
    e->valid_count = c->valid_count;
    if (text) {
        strncpy(e->text, text, sizeof e->text - 1);
    }
}

static void set_state(ag_core_t *c, uint16_t to, uint16_t reason, const char *text)
{
    if (c->state == to && c->reason == reason) return;
    uint16_t from = c->state;
    c->state = to;
    c->reason = reason;
    if (from != to) {
        char buf[72];
        if (!text) {
            snprintf(buf, sizeof buf, "%s -> %s (%s)", ag_state_name(from), ag_state_name(to), ag_reason_name(reason));
            text = buf;
        }
        push_event(c, AG_EV_STATE, from, to, reason, text);
    }
}

void core_init(ag_core_t *c, const ag_cfg_t *cfg, uint64_t mono_ms, uint64_t rt_ms)
{
    memset(c, 0, sizeof *c);
    c->cfg = *cfg;
    {   /* never run faster than the beam pattern can protect */
        float vr = core_v_resolution(&c->cfg);
        if (c->cfg.v_max > vr) c->cfg.v_max = vr;
        if (c->cfg.v_slow > c->cfg.v_max) c->cfg.v_slow = c->cfg.v_max;
    }
    c->next_id = 1;
    c->rt_ms = rt_ms;
    c->state = AG_ST_INITIALIZING;
    c->reason = AG_R_BOOT;
    c->sensor_reason = AG_R_NO_DATA;
    c->dmin = AG_RANGE_MAX;
    c->in_t = mono_ms;
    push_event(c, AG_EV_BOOT, AG_ST_INITIALIZING, AG_ST_INITIALIZING, AG_R_BOOT,
               "controller started: motion denied until validation + operator ACK");
}

void core_set_sup(ag_core_t *c, uint32_t bits, uint64_t mono_ms, uint64_t rt_ms)
{
    c->rt_ms = rt_ms;
    c->sup_rx_ms = mono_ms;
    int changed = !c->sup_known || bits != c->sup_bits;
    if (!c->sup_known || bits != c->sup_bits) {
        uint32_t old = c->sup_bits;
        int known = c->sup_known;
        c->sup_bits = bits;
        c->sup_known = 1;
        char buf[72];
        if (known && (old & AG_SUP_SENSOR_UP) && !(bits & AG_SUP_SENSOR_UP)) {
            snprintf(buf, sizeof buf, "supervisor: sensor process lost");
            push_event(c, AG_EV_SUPERVISOR, c->state, c->state, AG_R_SENSOR_LOST, buf);
        } else if (known && !(old & AG_SUP_SENSOR_UP) && (bits & AG_SUP_SENSOR_UP)) {
            snprintf(buf, sizeof buf, "supervisor: sensor restarted (not yet trusted)");
            push_event(c, AG_EV_SUPERVISOR, c->state, c->state, AG_R_SENSOR_RESTARTED, buf);
        }
        if ((bits & AG_SUP_LOCKOUT) && !(old & AG_SUP_LOCKOUT)) {
            push_event(c, AG_EV_SUPERVISOR, c->state, c->state, AG_R_LOCKOUT, "supervisor: restart budget exceeded -> LOCKOUT");
        } else if (known && !(bits & AG_SUP_LOCKOUT) && (old & AG_SUP_LOCKOUT)) {
            push_event(c, AG_EV_SUPERVISOR, c->state, c->state, AG_R_LOCKOUT_CLEARED, "supervisor: operator cleared LOCKOUT");
        }
    }
    if (changed && c->have_in) core_step(c, NULL, mono_ms, rt_ms);
}

static int finite_in(float x, float lo, float hi)
{
    return isfinite(x) && x >= lo && x <= hi;
}

/* Evaluates sensor trust. Updates tracking counters only when a new frame arrived. */
static uint32_t eval_sensor(ag_core_t *c, int fresh_sample, int *new_frame)
{
    *new_frame = 0;
    const ag_input_t *in = &c->in;
    /* the supervisor must be known and alive (level notice every 250 ms) before any sensor data is trusted */
    if (!c->sup_known || (c->now_ms > c->sup_rx_ms && c->now_ms - c->sup_rx_ms > AG_SUP_STALE_MS)) return AG_R_SENSOR_LOST;
    if (!(c->sup_bits & AG_SUP_SENSOR_UP)) return AG_R_SENSOR_LOST;
    if (!c->have_in || !in->present) return AG_R_SENSOR_LOST;
    const ag_snapshot_t *s = &in->snap;
    if (!s->have_data) return AG_R_NO_DATA;

    if (fresh_sample) {
        if (c->have_last && s->driver_id != c->last_driver) {
            c->have_last = 0;  /* new driver instance: new sequence stream */
            c->lag_init = 0;
            c->lag_back = 0;
            c->frozen_cnt = 0;
            c->enc_cnt = 0;
        }
        if (!c->have_last) {
            *new_frame = 1;
        } else if (s->seq > c->last_seq) {
            *new_frame = 1;
        } else if (s->seq < c->last_seq) {
            c->last_seq = s->seq;
            return AG_R_SEQ_ERROR;
        }
    }

    /* Transport lag: the host stamps seq from its capture clock (50 ms units), so (QNX arrival time - seq*50) is
     * constant while the link keeps up. Growth over the best value of the last 10-20 s means frames are queued
     * somewhere: treat as stale. A delay already present when the window (re)starts cannot be seen. */
    if (*new_frame) {
        int64_t rx = (int64_t)c->now_ms - (int64_t)in->age_ms;
        int64_t off = rx - (int64_t)s->frame.plant_seq * AG_FRAME_MS;   /* host capture clock, not the driver count */
        /* capture clock went backwards: fail closed and stay failed between frames (a driver restart re-arms) */
        c->lag_back = (c->lag_init && s->frame.plant_seq < c->lag_last_seq);
        if (c->lag_back) return AG_R_SEQ_ERROR;
        if (!c->lag_init || s->frame.plant_seq - c->lag_last_seq > 200u) {          /* start, new driver, or forward jump */
            c->lag_min_a = c->lag_min_b = off;
            c->lag_bucket_t = c->now_ms;
            c->lag_warm = 0;
            c->lag_init = 1;
        }
        if (c->now_ms - c->lag_bucket_t > 10000u) { c->lag_min_b = c->lag_min_a; c->lag_min_a = off; c->lag_bucket_t = c->now_ms; }
        if (off < c->lag_min_a) c->lag_min_a = off;
        int64_t m = c->lag_min_a < c->lag_min_b ? c->lag_min_a : c->lag_min_b;
        int64_t lag = off - m;
        c->lag_ms = lag > 0 ? (uint32_t)(lag > 100000 ? 100000 : lag) : 0;
        c->lag_last_seq = s->frame.plant_seq;
        if (c->lag_warm < c->cfg.n_valid) c->lag_warm++;
        c->lag_stale = (c->lag_warm >= c->cfg.n_valid && c->lag_ms + AG_FRAME_MS > c->cfg.stale_ms);
    }
    if (c->lag_back) return AG_R_SEQ_ERROR;
    if (c->lag_stale) return AG_R_STALE;
    if (c->age_ms > c->cfg.stale_ms) return AG_R_STALE;

    int plausible = !(s->health & AG_H_INVALID);
    for (int i = 0; i < AG_NBEAMS && plausible; i++) {
        if (!finite_in(s->frame.ranges[i], AG_RANGE_MIN, AG_RANGE_MAX)) plausible = 0;
    }
    if (!finite_in(s->frame.enc_v_left, -AG_WHEEL_MAX, AG_WHEEL_MAX) ||
        !finite_in(s->frame.enc_v_right, -AG_WHEEL_MAX, AG_WHEEL_MAX)) plausible = 0;

    float v_enc = plausible ? 0.5f * (s->frame.enc_v_left + s->frame.enc_v_right) : 0.0f;

    if (*new_frame) {
        if (plausible) {
            if (c->have_last && memcmp(c->last_ranges, s->frame.ranges, sizeof c->last_ranges) == 0) c->same_cnt++;
            else c->same_cnt = 0;
            /* LiDAR vs encoder: encoders say we move, LiDAR picture does not change at all */
            if (c->have_last && fabsf(v_enc) > 0.10f &&
                memcmp(c->last_ranges, s->frame.ranges, sizeof c->last_ranges) == 0) {
                c->frozen_cnt++;
            } else {
                c->frozen_cnt = 0;
            }
            /* Encoder vs authorised motion */
            if ((c->prev_auth_v > 0.20f && fabsf(v_enc) < 0.02f) ||
                (c->prev_auth_v < 0.01f && fabsf(v_enc) > 0.30f)) {
                c->enc_cnt++;
            } else {
                c->enc_cnt = 0;
            }
            memcpy(c->last_ranges, s->frame.ranges, sizeof c->last_ranges);
        }
        c->have_last = 1;
        c->last_seq = s->seq;
        c->last_driver = s->driver_id;
    }

    if (!plausible) return AG_R_INVALID;
    c->v_enc = v_enc;
    if (c->frozen_cnt >= c->cfg.frozen_frames) return AG_R_LIDAR_FROZEN;
    if (c->enc_cnt >= c->cfg.enc_frames) return AG_R_ENCODER_MISMATCH;
    return AG_R_OK;
}

/* Nearest obstacle inside the straight-ahead travel corridor (a rectangular protective field, like a
 * safety laser scanner field): each beam hit is projected into robot coordinates; hits whose lateral
 * offset is within corridor_half count, at their forward distance from the robot front. */
static void compute_geometry(ag_core_t *c)
{
    float dmin = AG_RANGE_MAX;
    if (c->sensor_ok) {
        const float R = c->cfg.robot_radius;
        for (int i = 0; i < AG_NBEAMS; i++) {
            float a = core_beam_angle_deg(i) * 3.14159265f / 180.0f;
            float r = c->in.snap.frame.ranges[i];
            float ca = cosf(a);
            if (ca <= 0.05f) continue;
            float lat = (R + r) * sinf(a);
            if (fabsf(lat) > c->cfg.corridor_half) continue;
            float fwd = (R + r) * ca - R;
            if (fwd < 0.0f) fwd = 0.0f;
            if (fwd < dmin) dmin = fwd;
        }
    } else {
        dmin = 0.0f;  /* unknown surroundings are treated as blocked */
    }
    c->dmin = dmin;
    c->v_cap = core_v_cap(&c->cfg, dmin);
    if (c->v_cap > c->cfg.v_max) c->v_cap = c->cfg.v_max;   /* report the effective envelope limit */
}

static void motion_eval(ag_core_t *c, uint64_t mono_ms, int new_frame)
{
    const ag_cfg_t *k = &c->cfg;
    int fresh = c->have_req && (mono_ms - c->req_t) <= k->cmd_timeout_ms;
    float v_req = fresh ? c->req_v : 0.0f;
    float w_req = fresh ? c->req_w : 0.0f;
    int reverse = 0;
    if (!isfinite(v_req)) v_req = 0.0f;
    if (!isfinite(w_req)) w_req = 0.0f;
    if (v_req < 0.0f) { v_req = 0.0f; reverse = 1; }  /* no rear LiDAR coverage */
    if (v_req > k->v_max) v_req = k->v_max;
    if (w_req > k->w_max) w_req = k->w_max;
    if (w_req < -k->w_max) w_req = -k->w_max;

    float v_now = fabsf(c->v_enc);
    float v_eval = v_req > v_now ? v_req : v_now;
    /* encoder may be failing (reads 0): never assume slower than what was last authorised */
    float v_sd = v_now > c->prev_auth_v ? v_now : c->prev_auth_v;
    c->stop_dist = core_stop_dist(k, v_sd);
    c->warn_dist = core_stop_dist(k, v_eval) + k->warn_extra;
    int bumper = c->in.snap.frame.bumper != 0;

    float av = 0.0f, aw = 0.0f;
    uint16_t next = AG_ST_READY, reason = AG_R_NO_COMMAND;

    int protective = bumper || c->dmin < k->margin || c->dmin < c->stop_dist;
    if (c->state == AG_ST_PROTECTIVE_STOP && !protective) {
        if (c->dmin >= k->margin + k->hyst && v_now < 0.05f) { if (new_frame) c->clear_cnt++; }
        else c->clear_cnt = 0;
        if (c->clear_cnt < k->clear_ticks) protective = 1;
    }

    if (protective) {
        next = AG_ST_PROTECTIVE_STOP;
        if (bumper) reason = AG_R_BUMPER;
        else if (c->dmin < k->margin) reason = AG_R_OBSTACLE_PROTECTIVE;
        else if (c->dmin < c->stop_dist) reason = AG_R_INSIDE_STOP_DIST;
        else reason = c->state == AG_ST_PROTECTIVE_STOP ? c->reason : AG_R_OBSTACLE_PROTECTIVE;
        if (c->state != AG_ST_PROTECTIVE_STOP) c->clear_cnt = 0;
    } else if (!fresh && c->have_req) {
        reason = AG_R_CMD_TIMEOUT;
    } else if (reverse) {
        reason = AG_R_REVERSE_DENIED;   /* the whole command is denied, never partially executed */
    } else if (v_req > 0.0f || w_req != 0.0f) {
        float cap = c->v_cap < k->v_max ? c->v_cap : k->v_max;
        if (c->dmin < c->warn_dist) {
            if (cap > k->v_slow) cap = k->v_slow;
            av = v_req < cap ? v_req : cap;
            aw = w_req * 0.5f;
            next = AG_ST_SLOWDOWN;
            reason = AG_R_OBSTACLE_WARNING;
        } else {
            av = v_req < cap ? v_req : cap;
            aw = w_req;
            next = AG_ST_MOVING;
            reason = AG_R_OK;
        }
    }

    c->auth_v = av;
    c->auth_w = aw;

    /* statistics + denied-move edge events */
    int requested = fresh && (c->req_v > 0.0f || c->req_w != 0.0f || c->req_v < 0.0f);
    if (requested && av + 1e-3f < (c->req_v > 0 ? c->req_v : 0.0f)) {
        if (av == 0.0f && aw == 0.0f) {
            c->moves_denied++;
            if (!c->denied_edge) {
                char buf[72];
                snprintf(buf, sizeof buf, "move %.2f m/s denied: %s", (double)c->req_v, ag_reason_name(reason));
                push_event(c, AG_EV_MOVE_DENIED, c->state, next, reason, buf);
                c->denied_edge = 1;
            }
        } else {
            c->moves_limited++;
        }
    } else {
        c->denied_edge = 0;
    }
    set_state(c, next, reason, NULL);
}

void core_step(ag_core_t *c, const ag_input_t *in, uint64_t mono_ms, uint64_t rt_ms)
{
    const ag_cfg_t *k = &c->cfg;
    c->rt_ms = rt_ms;
    c->now_ms = mono_ms;
    int fresh_sample = 0;
    if (in) {
        c->in = *in;
        c->in_t = mono_ms;
        c->have_in = 1;
        fresh_sample = 1;
        c->tick++;
    }
    c->age_ms = c->have_in ? c->in.age_ms + (uint32_t)(mono_ms - c->in_t) : 0xFFFFFFFFu;

    int new_frame = 0;
    uint32_t sr = eval_sensor(c, fresh_sample, &new_frame);
    c->sensor_reason = sr;
    c->sensor_ok = (sr == AG_R_OK);
    if (!c->sensor_ok) c->v_enc = 0.0f;
    compute_geometry(c);

    /* default: no motion. Only motion_eval can grant it. */
    c->prev_auth_v = c->auth_v;
    c->auth_v = 0.0f;
    c->auth_w = 0.0f;

    /* Latches, highest priority first */
    if (c->state == AG_ST_SHUTDOWN) return;
    if (c->estop_latched) { set_state(c, AG_ST_EMERGENCY_STOP, AG_R_ESTOP, NULL); return; }
    if (c->sup_bits & AG_SUP_LOCKOUT) { c->valid_count = 0; set_state(c, AG_ST_LOCKOUT, AG_R_LOCKOUT, NULL); return; }
    if (c->state == AG_ST_LOCKOUT) {  /* lockout just cleared by the operator at the supervisor */
        c->valid_count = 0;
        set_state(c, AG_ST_RECOVERY_PENDING, AG_R_LOCKOUT_CLEARED, NULL);
        return;
    }

    switch (c->state) {
    case AG_ST_INITIALIZING:
        c->valid_count = 0;
        set_state(c, AG_ST_IDLE, AG_R_VALIDATING, NULL);
        break;

    case AG_ST_IDLE:
    case AG_ST_RECOVERY_PENDING:
        if (c->sensor_ok) {
            /* a live LiDAR always shows some noise: a frozen picture must not validate (robot is still here) */
            if (new_frame && c->same_cnt >= 3) {
                if (c->valid_count) push_event(c, AG_EV_VALIDATION, c->state, c->state, AG_R_LIDAR_FROZEN, "validation counter reset (LiDAR picture frozen)");
                c->valid_count = 0;
            } else if (new_frame) c->valid_count++;
        } else if (c->valid_count) {
            char buf[72];
            snprintf(buf, sizeof buf, "validation counter reset at %u (%s)", c->valid_count, ag_reason_name(sr));
            c->valid_count = 0;
            push_event(c, AG_EV_VALIDATION, c->state, c->state, (uint16_t)sr, buf);
        }
        if (c->valid_count >= k->n_valid) {
            char buf[72];
            snprintf(buf, sizeof buf, "%u consecutive valid frames: waiting for operator ACK", c->valid_count);
            set_state(c, AG_ST_RECOVERY_VALIDATION, AG_R_VALIDATED, buf);
        }
        break;

    case AG_ST_SENSOR_FAULT:
        c->valid_count = 0;
        if (c->sensor_ok) set_state(c, AG_ST_RECOVERY_PENDING, AG_R_VALIDATING, NULL);
        break;

    case AG_ST_RECOVERY_VALIDATION:
        if (!c->sensor_ok) {
            c->valid_count = 0;
            set_state(c, AG_ST_RECOVERY_PENDING, (uint16_t)sr, NULL);
        }
        break;

    default:
        if (motion_state(c->state)) {
            if (!c->sensor_ok) {
                c->valid_count = 0;
                c->clear_cnt = 0;
                set_state(c, AG_ST_SENSOR_FAULT, (uint16_t)sr, NULL);
            } else {
                motion_eval(c, mono_ms, new_frame);
            }
        }
        break;
    }
}

int core_move(ag_core_t *c, uint32_t id, float v, float w, uint64_t mono_ms, uint64_t rt_ms)
{
    c->cmd_id = id;
    c->req_v = isfinite(v) ? v : 0.0f;
    c->req_w = isfinite(w) ? w : 0.0f;
    c->req_t = mono_ms;
    c->have_req = 1;
    core_step(c, NULL, mono_ms, rt_ms);
    if (!motion_state(c->state)) return AG_R_NOT_PERMITTED;
    if ((c->req_v > 0.0f || c->req_w != 0.0f) && c->auth_v == 0.0f && c->auth_w == 0.0f) return c->reason;
    return 0;
}

int core_ack(ag_core_t *c, uint64_t mono_ms, uint64_t rt_ms)
{
    core_step(c, NULL, mono_ms, rt_ms);  /* re-check sensors at ACK time */
    if (c->state != AG_ST_RECOVERY_VALIDATION) {
        char buf[72];
        snprintf(buf, sizeof buf, "operator ACK rejected: state is %s", ag_state_name(c->state));
        push_event(c, AG_EV_ACK, c->state, c->state, AG_R_ACK_REJECTED_STATE, buf);
        return AG_R_ACK_REJECTED_STATE;
    }
    if (!c->sensor_ok || c->valid_count < c->cfg.n_valid) {
        push_event(c, AG_EV_ACK, c->state, c->state, AG_R_ACK_REJECTED_SENSOR, "operator ACK rejected: sensors not valid");
        return AG_R_ACK_REJECTED_SENSOR;
    }
    push_event(c, AG_EV_ACK, c->state, AG_ST_READY, AG_R_ACK_ACCEPTED, "operator ACK accepted: recovery complete");
    c->valid_count = 0;
    c->have_req = 0;   /* stale requests from before the fault never resume motion */
    c->clear_cnt = 0;
    set_state(c, AG_ST_READY, AG_R_ACK_ACCEPTED, NULL);
    return 0;
}

int core_estop(ag_core_t *c, uint64_t mono_ms, uint64_t rt_ms)
{
    c->rt_ms = rt_ms;
    if (!c->estop_latched) {
        c->estop_latched = 1;
        push_event(c, AG_EV_ESTOP, c->state, AG_ST_EMERGENCY_STOP, AG_R_ESTOP, "EMERGENCY STOP latched");
    }
    c->have_req = 0;
    core_step(c, NULL, mono_ms, rt_ms);
    return 0;
}

int core_reset(ag_core_t *c, uint64_t mono_ms, uint64_t rt_ms)
{
    c->rt_ms = rt_ms;
    if (!c->estop_latched) {
        push_event(c, AG_EV_RESET, c->state, c->state, AG_R_RESET_REJECTED, "reset rejected: no emergency stop latched");
        return AG_R_RESET_REJECTED;
    }
    c->estop_latched = 0;
    c->valid_count = 0;
    c->have_req = 0;
    push_event(c, AG_EV_RESET, AG_ST_EMERGENCY_STOP, AG_ST_RECOVERY_PENDING, AG_R_RESET,
               "E-stop reset: re-validation + operator ACK required");
    set_state(c, AG_ST_RECOVERY_PENDING, AG_R_RESET, NULL);
    core_step(c, NULL, mono_ms, rt_ms);
    return 0;
}

void core_shutdown(ag_core_t *c, uint64_t rt_ms)
{
    c->rt_ms = rt_ms;
    c->auth_v = c->auth_w = 0.0f;
    set_state(c, AG_ST_SHUTDOWN, AG_R_OK, "controller shutting down: motion denied");
}

uint32_t core_events_since(const ag_core_t *c, uint32_t since, ag_event_t *out, uint32_t n)
{
    uint32_t first = since + 1;
    uint32_t oldest = c->next_id > AG_RING ? c->next_id - AG_RING : 1;
    if (first < oldest) first = oldest;
    uint32_t k = 0;
    for (uint32_t id = first; id < c->next_id && k < n; id++) out[k++] = c->ring[id % AG_RING];
    return k;
}

void core_fill_status(const ag_core_t *c, ag_status_t *st)
{
    memset(st, 0, sizeof *st);
    st->state = c->state;
    st->reason = c->reason;
    st->auth_v = c->auth_v;
    st->auth_w = c->auth_w;
    st->req_v = c->req_v;
    st->req_w = c->req_w;
    st->dmin = c->dmin;
    st->stop_dist = c->stop_dist;
    st->warn_dist = c->warn_dist;
    st->v_enc = c->v_enc;
    st->v_cap = c->v_cap;
    st->sensor_seq = c->have_in ? c->in.snap.seq : 0;
    st->sensor_age_ms = c->age_ms;
    st->health = c->have_in ? c->in.snap.health : AG_H_NODATA;
    st->fault_mode = c->have_in ? c->in.snap.fault_mode : 0;
    st->valid_count = c->valid_count;
    st->lag_ms = c->lag_ms;
    st->n_valid = c->cfg.n_valid;
    st->sup_bits = c->sup_bits;
    st->last_event_id = c->next_id - 1;
    st->tick = c->tick;
    st->moves_limited = c->moves_limited;
    st->moves_denied = c->moves_denied;
    st->cmd_id = c->cmd_id;
    st->sensor_reason = c->sensor_reason;
    if (c->have_in) memcpy(st->ranges, c->in.snap.frame.ranges, sizeof st->ranges);
    st->bumper = c->have_in ? c->in.snap.frame.bumper : 0;
    st->sensor_ok = (uint8_t)c->sensor_ok;
    st->estop_latched = (uint8_t)c->estop_latched;
    st->p_margin = c->cfg.margin;
    st->p_warn_extra = c->cfg.warn_extra;
    st->p_v_max = c->cfg.v_max;
    st->p_v_slow = c->cfg.v_slow;
    st->p_t_react = c->cfg.t_react;
    st->p_a_brake = c->cfg.a_brake;
    st->p_stale_ms = c->cfg.stale_ms;
    st->p_cmd_timeout_ms = c->cfg.cmd_timeout_ms;
}

/* SR-0: any non-zero authorisation requires every condition below. Written independently of
 * motion_eval so tests can cross-check the decision code. */
int core_invariant_ok(const ag_core_t *c)
{
    if (c->auth_v == 0.0f && c->auth_w == 0.0f) return 1;
    if (c->state != AG_ST_MOVING && c->state != AG_ST_SLOWDOWN) return 0;
    if (!c->sensor_ok || c->estop_latched) return 0;
    if (c->sup_bits & AG_SUP_LOCKOUT) return 0;
    if (!c->sup_known || !(c->sup_bits & AG_SUP_SENSOR_UP)) return 0;
    if (c->age_ms > c->cfg.stale_ms) return 0;
    if (c->in.snap.frame.bumper) return 0;
    if (c->auth_v < 0.0f || c->auth_v > c->cfg.v_max + 1e-4f) return 0;
    if (c->auth_v > core_v_cap(&c->cfg, c->dmin) + 1e-4f) return 0;
    if (c->dmin < c->cfg.margin) return 0;
    if (c->state == AG_ST_SLOWDOWN && c->auth_v > c->cfg.v_slow + 1e-4f) return 0;
    if (c->auth_v > c->req_v + 1e-4f) return 0;
    return 1;
}
