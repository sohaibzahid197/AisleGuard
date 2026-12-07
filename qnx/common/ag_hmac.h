/*
 * Minimal SHA-256 / HMAC-SHA-256 (FIPS 180-4, RFC 2104) for the gateway link handshake.
 * Self-contained so the QNX target needs no extra shared library. Verified against RFC 4231 vectors (U50).
 * SPDX-License-Identifier: Apache-2.0
 */
#ifndef AG_HMAC_H
#define AG_HMAC_H
#include <stddef.h>
#include <stdint.h>

void ag_sha256(const uint8_t *msg, size_t len, uint8_t out[32]);
void ag_hmac_sha256(const uint8_t *key, size_t klen, const uint8_t *msg, size_t mlen, uint8_t out[32]);
/* constant-time compare; returns 1 if equal */
int ag_ct_eq(const uint8_t *a, const uint8_t *b, size_t n);
/* hex helpers: return 0 on success */
void ag_hex(const uint8_t *in, size_t n, char *out /* 2n+1 */);
int ag_unhex(const char *in, size_t n /* bytes */, uint8_t *out);

#endif
