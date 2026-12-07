/* SPDX-License-Identifier: Apache-2.0 */
#include "ag_proto.h"

static const char *const st_names[AG_ST_COUNT] = {
    "INITIALIZING", "IDLE", "READY", "MOVING", "SLOWDOWN", "PROTECTIVE_STOP",
    "SENSOR_FAULT", "RECOVERY_PENDING", "RECOVERY_VALIDATION", "EMERGENCY_STOP",
    "LOCKOUT", "SHUTDOWN"
};

static const char *const r_names[AG_R_COUNT] = {
    "OK", "BOOT", "SENSOR_LOST", "NO_DATA", "STALE", "SEQ_ERROR", "INVALID",
    "LIDAR_FROZEN", "ENCODER_MISMATCH", "OBSTACLE_WARNING", "OBSTACLE_PROTECTIVE",
    "INSIDE_STOP_DIST", "BUMPER", "CLEAR", "NO_COMMAND", "CMD_TIMEOUT",
    "REVERSE_DENIED", "ESTOP", "RESET", "LOCKOUT", "LOCKOUT_CLEARED", "VALIDATING",
    "VALIDATED", "ACK_ACCEPTED", "ACK_REJECTED_STATE", "ACK_REJECTED_SENSOR",
    "RESET_REJECTED", "SENSOR_RESTARTED", "NOT_PERMITTED"
};

const char *ag_state_name(unsigned s) { return s < AG_ST_COUNT ? st_names[s] : "UNKNOWN"; }
const char *ag_reason_name(unsigned r) { return r < AG_R_COUNT ? r_names[r] : "UNKNOWN"; }

const char *ag_sup_kind_name(unsigned k)
{
    switch (k) {
    case AG_SE_STARTED: return "STARTED";
    case AG_SE_EXITED: return "EXITED";
    case AG_SE_RESTART_SCHEDULED: return "RESTART_SCHEDULED";
    case AG_SE_RESTARTED: return "RESTARTED";
    case AG_SE_RESTART_FAILED: return "RESTART_FAILED";
    case AG_SE_LOCKOUT: return "LOCKOUT";
    case AG_SE_LOCKOUT_RESET: return "LOCKOUT_RESET";
    case AG_SE_WATCHDOG_KILL: return "WATCHDOG_KILL";
    case AG_SE_TEST_CRASH: return "TEST_CRASH";
    case AG_SE_SENSOR_READY: return "SENSOR_READY";
    default: return "UNKNOWN";
    }
}

const char *ag_child_name(unsigned c)
{
    switch (c) {
    case AG_CHILD_SENSOR: return "ag_sensor";
    case AG_CHILD_SAFETY: return "ag_safety";
    case AG_CHILD_GATEWAY: return "ag_gateway";
    default: return "unknown";
    }
}
