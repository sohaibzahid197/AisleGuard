/*
 * Test tool: an unrelated local process tries to impersonate the supervisor (SUPSTATE "all clear") and the
 * controller (HEARTBEAT). The controller/supervisor must ignore both. Used by scripts/run_qnx_tests.sh (R23).
 * SPDX-License-Identifier: Apache-2.0
 */
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include "ag_proto.h"

int main(void)
{
    int s = name_open(AG_SAFETY_NAME, 0), v = name_open(AG_SUP_NAME, 0);
    if (s == -1 || v == -1) { perror("name_open"); return 2; }
    for (int i = 0; i < 40; i++) {
        MsgSendPulse(s, 10, AG_PULSE_SUPSTATE, (int)(AG_SUP_SENSOR_UP | AG_SUP_SAFETY_UP | AG_SUP_GATEWAY_UP));
        MsgSendPulse(v, 10, AG_PULSE_HEARTBEAT, 0);
        usleep(25000);
    }
    printf("sent 40 spoofed SUPSTATE and HEARTBEAT pulses\n");
    return 0;
}
