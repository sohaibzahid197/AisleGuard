/*
 * Strict, allowlist-based parser for the host->QNX line protocol (see docs/COMMUNICATION_PROTOCOL.md).
 * No shell, no format strings, no dynamic memory. Every token is range-checked.
 * SPDX-License-Identifier: Apache-2.0
 */
#include "gw_parse.h"

#include <errno.h>
#include <stdlib.h>
#include <string.h>

const char *gw_err_name(int e)
{
    switch (e) {
    case GW_OK: return "OK";
    case GW_E_EMPTY: return "EMPTY";
    case GW_E_TOO_LONG: return "TOO_LONG";
    case GW_E_BAD_CHAR: return "BAD_CHAR";
    case GW_E_UNKNOWN_OP: return "UNKNOWN_OP";
    case GW_E_ARG_COUNT: return "ARG_COUNT";
    case GW_E_BAD_NUMBER: return "BAD_NUMBER";
    case GW_E_RANGE: return "RANGE";
    default: return "?";
    }
}

static int parse_u32(const char *s, uint32_t *out)
{
    if (!*s || *s == '-' || *s == '+') return -1;
    for (const char *p = s; *p; p++) if (*p < '0' || *p > '9') return -1;
    if (strlen(s) > 10) return -1;
    errno = 0;
    char *end;
    unsigned long long v = strtoull(s, &end, 10);
    if (errno || *end || v > 0xFFFFFFFFull) return -1;
    *out = (uint32_t)v;
    return 0;
}

static int parse_f(const char *s, float *out)
{
    if (!*s || strlen(s) > 24) return -1;
    for (const char *p = s; *p; p++) {
        char ch = *p;
        if (!((ch >= '0' && ch <= '9') || ch == '-' || ch == '+' || ch == '.' || ch == 'e' || ch == 'E' ||
              ch == 'n' || ch == 'a' || ch == 'N' || ch == 'A' || ch == 'i' || ch == 'f' || ch == 'I' || ch == 'F'))
            return -1;
    }
    errno = 0;
    char *end;
    float v = strtof(s, &end);
    if (*end || end == s) return -1;
    *out = v;  /* NaN/inf are passed through on purpose: the driver and controller must reject them */
    return 0;
}

int gw_parse_line(const char *line, size_t len, gw_cmd_t *out)
{
    memset(out, 0, sizeof *out);
    if (len == 0) return GW_E_EMPTY;
    if (len > GW_MAX_LINE) return GW_E_TOO_LONG;

    char buf[GW_MAX_LINE + 1];
    memcpy(buf, line, len);
    buf[len] = '\0';
    for (size_t i = 0; i < len; i++) {
        unsigned char ch = (unsigned char)buf[i];
        if (ch < 0x20 || ch > 0x7e) return GW_E_BAD_CHAR;
    }

    char *tok[24];
    int nt = 0;
    char *p = buf;
    while (*p) {
        if (*p == ' ') return GW_E_BAD_CHAR;  /* exactly one space between tokens */
        if (nt == 24) return GW_E_ARG_COUNT;
        tok[nt++] = p;
        char *sp = strchr(p, ' ');
        if (!sp) break;
        *sp = '\0';
        p = sp + 1;
        if (!*p) return GW_E_BAD_CHAR;          /* trailing space */
    }
    if (nt == 0) return GW_E_EMPTY;
    if (strlen(tok[0]) != 1) return GW_E_UNKNOWN_OP;
    char op = tok[0][0];
    out->op = op;

    switch (op) {
    case 'F': {
        if (nt != 5 + AG_NBEAMS) return GW_E_ARG_COUNT;
        uint32_t seq, bump;
        float el, er;
        if (parse_u32(tok[1], &seq) || parse_f(tok[2], &el) || parse_f(tok[3], &er) || parse_u32(tok[4], &bump))
            return GW_E_BAD_NUMBER;
        if (bump > 1) return GW_E_RANGE;
        ag_frame_t *f = &out->frame;
        f->magic = AG_FRAME_MAGIC;
        f->ver = AG_PROTO_VER;
        f->size = sizeof(ag_frame_t);
        f->plant_seq = seq;
        f->enc_v_left = el;
        f->enc_v_right = er;
        f->bumper = (uint8_t)bump;
        for (int i = 0; i < AG_NBEAMS; i++)
            if (parse_f(tok[5 + i], &f->ranges[i])) return GW_E_BAD_NUMBER;
        return GW_OK;
    }
    case 'M':
        if (nt != 4) return GW_E_ARG_COUNT;
        if (parse_u32(tok[1], &out->id) || parse_f(tok[2], &out->v) || parse_f(tok[3], &out->w)) return GW_E_BAD_NUMBER;
        if (!(out->v >= -5.0f && out->v <= 5.0f) || !(out->w >= -5.0f && out->w <= 5.0f)) return GW_E_RANGE;
        return GW_OK;
    case 'X':
    case 'C':
        if (nt != 3) return GW_E_ARG_COUNT;
        if (parse_u32(tok[1], &out->id) || parse_u32(tok[2], &out->arg)) return GW_E_BAD_NUMBER;
        if (op == 'X' && out->arg > AG_FM_MAX) return GW_E_RANGE;
        if (op == 'C' && out->arg >= AG_CHILD_COUNT) return GW_E_RANGE;
        return GW_OK;
    case 'A': case 'E': case 'R': case 'L': case 'Z': case 'P':
        if (nt != 2) return GW_E_ARG_COUNT;
        if (parse_u32(tok[1], &out->id)) return GW_E_BAD_NUMBER;
        return GW_OK;
    default:
        return GW_E_UNKNOWN_OP;
    }
}
