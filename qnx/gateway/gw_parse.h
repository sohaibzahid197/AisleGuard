/* Strict parser for the AisleGuard host->QNX line protocol. SPDX-License-Identifier: Apache-2.0 */
#ifndef GW_PARSE_H
#define GW_PARSE_H

#include <stddef.h>
#include <stdint.h>
#include "ag_proto.h"

#define GW_MAX_LINE 480

enum gw_err {
    GW_OK = 0,
    GW_E_EMPTY,
    GW_E_TOO_LONG,
    GW_E_BAD_CHAR,
    GW_E_UNKNOWN_OP,
    GW_E_ARG_COUNT,
    GW_E_BAD_NUMBER,
    GW_E_RANGE
};

typedef struct {
    char       op;        /* F M A E R X C L Z P */
    uint32_t   id;        /* command id (not for F) */
    float      v, w;      /* M */
    uint32_t   arg;       /* X: fault mode, C: child index */
    ag_frame_t frame;     /* F */
} gw_cmd_t;

int gw_parse_line(const char *line, size_t len, gw_cmd_t *out);
const char *gw_err_name(int e);

#endif
