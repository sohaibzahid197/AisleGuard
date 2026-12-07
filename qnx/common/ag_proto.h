/*
 * AisleGuard shared protocol definitions (QNX 8.0).
 * Used by ag_sensor, ag_safety, ag_supervisor, ag_gateway, ag_ctl and tests.
 * SPDX-License-Identifier: Apache-2.0
 */
#ifndef AG_PROTO_H
#define AG_PROTO_H

#include <stdint.h>

#define AG_SENSOR_PATH   "/dev/robot_sensors"
#define AG_SAFETY_NAME   "aisleguard/safety"
#define AG_SUP_NAME      "aisleguard/supervisor"
#define AG_DATA_DIR      "/data/aisleguard"

#define AG_NBEAMS        15          /* LiDAR beams over 180 degrees, beam 7 = straight ahead */
#define AG_FOV_DEG       180.0f
#define AG_RANGE_MIN     0.05f       /* metres */
#define AG_RANGE_MAX     8.0f        /* metres */
#define AG_WHEEL_MAX     3.0f        /* m/s, plausibility bound for a wheel speed */

#define AG_FRAME_MAGIC   0x41474652u /* "AGFR" */
#define AG_PROTO_VER     1u

/* ---- Raw frame written into /dev/robot_sensors (binary, fixed size) ---- */
typedef struct {
    uint32_t magic;
    uint16_t ver;
    uint16_t size;              /* must equal sizeof(ag_frame_t) */
    uint32_t plant_seq;         /* sequence number from the sensor source */
    float    ranges[AG_NBEAMS]; /* metres */
    float    enc_v_left;        /* wheel encoder speeds, m/s */
    float    enc_v_right;
    uint8_t  bumper;            /* 1 = contact */
    uint8_t  pad[3];
} ag_frame_t;

/* Sensor driver health bits */
#define AG_H_NODATA        0x01u
#define AG_H_INVALID       0x02u  /* last accepted frame failed plausibility */
#define AG_H_FAULT_ACTIVE  0x04u  /* a simulated fault mode is active */

/* Simulated fault modes (test/demo only, clearly labelled as simulated) */
enum ag_fault_mode {
    AG_FM_NONE = 0,
    AG_FM_STALL = 1,         /* driver stops publishing new data (stale LiDAR) */
    AG_FM_CORRUPT = 2,       /* driver publishes out-of-range readings (invalid) */
    AG_FM_FREEZE_LIDAR = 3,  /* LiDAR values frozen while encoders keep moving (disagreement) */
    AG_FM_ENC_ZERO = 4,      /* encoders report zero (encoder failure) */
    AG_FM_MAX = 4
};

/* Snapshot returned by devctl(AG_DCMD_GET_SNAPSHOT) */
typedef struct {
    ag_frame_t frame;
    uint64_t   rx_ns;        /* CLOCK_MONOTONIC when the frame was accepted */
    uint32_t   seq;          /* driver sequence, +1 per accepted frame */
    uint32_t   health;       /* AG_H_* */
    uint32_t   fault_mode;
    uint32_t   accepted;
    uint32_t   rejected;
    uint32_t   driver_id;    /* pid of the driver instance */
    uint8_t    have_data;
    uint8_t    pad[7];
} ag_snapshot_t;

#ifdef __QNX__
#include <devctl.h>
#endif
#define AG_DCMD_GET_SNAPSHOT  __DIOF(_DCMD_MISC, 0x41, ag_snapshot_t)
#define AG_DCMD_SET_FAULT     __DIOT(_DCMD_MISC, 0x42, uint32_t)

/* ---- Safety controller states ---- */
enum ag_state {
    AG_ST_INITIALIZING = 0,
    AG_ST_IDLE,
    AG_ST_READY,
    AG_ST_MOVING,
    AG_ST_SLOWDOWN,
    AG_ST_PROTECTIVE_STOP,
    AG_ST_SENSOR_FAULT,
    AG_ST_RECOVERY_PENDING,
    AG_ST_RECOVERY_VALIDATION,
    AG_ST_EMERGENCY_STOP,
    AG_ST_LOCKOUT,
    AG_ST_SHUTDOWN,
    AG_ST_COUNT
};

/* ---- Reason codes ---- */
enum ag_reason {
    AG_R_OK = 0,
    AG_R_BOOT,
    AG_R_SENSOR_LOST,        /* sensor process not running (supervisor) */
    AG_R_NO_DATA,
    AG_R_STALE,
    AG_R_SEQ_ERROR,
    AG_R_INVALID,
    AG_R_LIDAR_FROZEN,       /* LiDAR/encoder disagreement */
    AG_R_ENCODER_MISMATCH,   /* encoder vs commanded motion */
    AG_R_OBSTACLE_WARNING,
    AG_R_OBSTACLE_PROTECTIVE,
    AG_R_INSIDE_STOP_DIST,
    AG_R_BUMPER,
    AG_R_CLEAR,
    AG_R_NO_COMMAND,
    AG_R_CMD_TIMEOUT,
    AG_R_REVERSE_DENIED,
    AG_R_ESTOP,
    AG_R_RESET,
    AG_R_LOCKOUT,
    AG_R_LOCKOUT_CLEARED,
    AG_R_VALIDATING,
    AG_R_VALIDATED,
    AG_R_ACK_ACCEPTED,
    AG_R_ACK_REJECTED_STATE,
    AG_R_ACK_REJECTED_SENSOR,
    AG_R_RESET_REJECTED,
    AG_R_SENSOR_RESTARTED,
    AG_R_NOT_PERMITTED,
    AG_R_COUNT
};

/* ---- Event types ---- */
enum ag_event_type {
    AG_EV_STATE = 1,
    AG_EV_ACK,
    AG_EV_ESTOP,
    AG_EV_RESET,
    AG_EV_SUPERVISOR,
    AG_EV_MOVE_DENIED,
    AG_EV_BOOT,
    AG_EV_VALIDATION
};

/* ---- Messages to ag_safety (above _IO_MAX so they never collide with I/O messages) ---- */
#define AG_MSG_BASE 0x4100
enum ag_msg_type {
    AG_MSG_MOVE = AG_MSG_BASE + 1,
    AG_MSG_ACK,
    AG_MSG_ESTOP,
    AG_MSG_RESET,
    AG_MSG_STATUS,
    AG_MSG_EVENTS
};

typedef struct {
    uint16_t type;
    uint16_t ver;            /* AG_PROTO_VER */
    uint32_t id;             /* client command id */
    float    v;              /* requested linear m/s */
    float    w;              /* requested angular rad/s */
    uint32_t since;          /* for AG_MSG_EVENTS: return events with id > since */
} ag_req_t;

typedef struct {
    int32_t  result;         /* 0 = accepted, else AG_R_* rejection reason */
    uint16_t state;
    uint16_t reason;
    float    auth_v, auth_w; /* authorised command (0 unless MOVING/SLOWDOWN) */
    float    req_v, req_w;   /* last request seen */
    float    dmin;           /* nearest obstacle in the travel sector, m */
    float    stop_dist;      /* protective boundary at current speed, m */
    float    warn_dist;      /* warning boundary at requested speed, m */
    float    v_enc;          /* measured speed from encoders, m/s */
    float    v_cap;          /* max speed that can still stop before dmin */
    uint32_t sensor_seq;
    uint32_t sensor_age_ms;
    uint32_t health;
    uint32_t fault_mode;
    uint32_t valid_count;
    uint32_t n_valid;
    uint32_t sup_bits;       /* AG_SUP_* as last reported by supervisor */
    uint32_t last_event_id;
    uint32_t boot_id;        /* pid of this controller instance */
    uint32_t tick;
    uint32_t moves_limited;
    uint32_t moves_denied;
    uint32_t cmd_id;
    uint32_t sensor_reason;  /* AG_R_OK when sensors are valid */
    float    ranges[AG_NBEAMS];
    uint8_t  bumper;
    uint8_t  sensor_ok;
    uint8_t  estop_latched;
    uint8_t  pad;
    /* demo parameters (read-only at runtime) */
    float    p_margin, p_warn_extra, p_v_max, p_v_slow, p_t_react, p_a_brake;
    uint32_t p_stale_ms, p_cmd_timeout_ms;
    uint32_t lag_ms;         /* transport lag vs best recent (host capture clock); see safety_core.c */
} ag_status_t;

typedef struct {
    uint32_t id;
    uint32_t pad0;
    uint64_t t_ms;           /* CLOCK_REALTIME, ms */
    uint16_t type;           /* ag_event_type */
    uint16_t from;           /* state before */
    uint16_t to;             /* state after */
    uint16_t reason;         /* ag_reason */
    float    dmin;
    float    auth_v;
    float    v_enc;
    uint32_t sensor_seq;
    uint32_t sensor_reason;
    uint32_t sup_bits;
    uint32_t valid_count;
    char     text[72];
} ag_event_t;

#define AG_EVENTS_PER_REPLY 16
typedef struct {
    int32_t    result;
    uint32_t   count;
    uint32_t   boot_id;
    uint32_t   pad;
    ag_event_t ev[AG_EVENTS_PER_REPLY];
} ag_events_reply_t;

/* ---- Supervisor ---- */
#define AG_SUP_SENSOR_UP   0x01u
#define AG_SUP_LOCKOUT     0x02u
#define AG_SUP_SAFETY_UP   0x04u
#define AG_SUP_GATEWAY_UP  0x08u

enum ag_sup_msg {
    AG_SUP_MSG_STATUS = AG_MSG_BASE + 0x20,
    AG_SUP_MSG_LOCKOUT_RESET,
    AG_SUP_MSG_TEST_CRASH,        /* test hook: kill a child (requires -T) */
    AG_SUP_MSG_TEST_FAIL_RESTART  /* test hook: make the next sensor restart fail (requires -T) */
};

enum ag_child { AG_CHILD_SENSOR = 0, AG_CHILD_SAFETY = 1, AG_CHILD_GATEWAY = 2, AG_CHILD_COUNT = 3 };

typedef struct {
    uint16_t type;
    uint16_t ver;
    uint32_t id;
    uint32_t arg;            /* child index for TEST_CRASH */
    uint32_t since;          /* return supervisor events with id > since */
} ag_sup_req_t;

typedef struct {
    uint32_t id;
    uint32_t pad0;
    uint64_t t_ms;
    uint16_t child;
    uint16_t kind;           /* ag_sup_event_kind */
    int32_t  pid;
    int32_t  status;         /* wait status or errno */
    uint32_t failures_in_window;
    char     text[64];
} ag_sup_event_t;

enum ag_sup_event_kind {
    AG_SE_STARTED = 1,
    AG_SE_EXITED,
    AG_SE_RESTART_SCHEDULED,
    AG_SE_RESTARTED,
    AG_SE_RESTART_FAILED,
    AG_SE_LOCKOUT,
    AG_SE_LOCKOUT_RESET,
    AG_SE_WATCHDOG_KILL,
    AG_SE_TEST_CRASH,
    AG_SE_SENSOR_READY
};

#define AG_SUP_EVENTS_PER_REPLY 8
typedef struct {
    int32_t  result;
    uint32_t bits;                       /* AG_SUP_* */
    int32_t  pid[AG_CHILD_COUNT];
    uint32_t restarts[AG_CHILD_COUNT];
    uint32_t failures_in_window;         /* sensor crashes + failed restarts in last 60 s */
    uint32_t window_s;
    uint32_t max_failures;
    uint32_t test_hooks;
    uint32_t boot_id;
    uint32_t count;
    ag_sup_event_t ev[AG_SUP_EVENTS_PER_REPLY];
} ag_sup_status_t;

/* Pulse codes */
#ifdef __QNX__
#include <sys/neutrino.h>
#else
#define _PULSE_CODE_MINAVAIL 0  /* host-side unit builds only */
#endif
#define AG_PULSE_TICK       (_PULSE_CODE_MINAVAIL + 1)
#define AG_PULSE_SUPSTATE   (_PULSE_CODE_MINAVAIL + 2)  /* value = AG_SUP_* bits */
#define AG_PULSE_HEARTBEAT  (_PULSE_CODE_MINAVAIL + 3)
#define AG_PULSE_CHILD      (_PULSE_CODE_MINAVAIL + 4)
#define AG_PULSE_SUPTICK    (_PULSE_CODE_MINAVAIL + 5)

const char *ag_state_name(unsigned s);
const char *ag_reason_name(unsigned r);
const char *ag_sup_kind_name(unsigned k);
const char *ag_child_name(unsigned c);

#endif
