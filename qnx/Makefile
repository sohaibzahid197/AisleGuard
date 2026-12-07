# AisleGuard QNX 8.0 build. Run inside an environment where qnxsdp-env.sh has been sourced
# (scripts/build_qnx.sh does this inside the qnx-build container).
# Target: x86_64 (QEMU). Toolchain: qcc -Vgcc_ntox86_64 (gcc 12.2.0, QNX SDP 8.0).

ARCH    ?= x86_64
CC      := qcc -Vgcc_nto$(ARCH)
OUT     := build/$(ARCH)
CFLAGS  := -std=gnu11 -O2 -g -Wall -Wextra -Werror -Wshadow -Wformat=2 -fstack-protector-strong \
           -D_FORTIFY_SOURCE=2 -Icommon -Isafety -Igateway
LDLIBS  := -lm

BINS := $(OUT)/ag_sensor $(OUT)/ag_safety $(OUT)/ag_supervisor $(OUT)/ag_gateway $(OUT)/ag_ctl \
        $(OUT)/ag_unit $(OUT)/ag_rmtest $(OUT)/ag_spoof

all: $(BINS)

$(OUT):
	mkdir -p $(OUT)

COMMON := common/ag_names.c

$(OUT)/ag_sensor: sensor/ag_sensor.c $(COMMON) common/ag_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ sensor/ag_sensor.c $(COMMON) $(LDLIBS)

$(OUT)/ag_safety: safety/ag_safety.c safety/safety_core.c safety/safety_core.h $(COMMON) common/ag_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ safety/ag_safety.c safety/safety_core.c $(COMMON) $(LDLIBS)

$(OUT)/ag_supervisor: supervisor/ag_supervisor.c $(COMMON) common/ag_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ supervisor/ag_supervisor.c $(COMMON) $(LDLIBS)

$(OUT)/ag_gateway: gateway/ag_gateway.c gateway/gw_parse.c gateway/gw_parse.h common/ag_hmac.c $(COMMON) common/ag_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ gateway/ag_gateway.c gateway/gw_parse.c common/ag_hmac.c $(COMMON) $(LDLIBS) -lsocket

$(OUT)/ag_ctl: tools/ag_ctl.c $(COMMON) common/ag_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ tools/ag_ctl.c $(COMMON) $(LDLIBS)

$(OUT)/ag_unit: tests/ag_unit.c safety/safety_core.c gateway/gw_parse.c common/ag_hmac.c $(COMMON) | $(OUT)
	$(CC) $(CFLAGS) -o $@ tests/ag_unit.c safety/safety_core.c gateway/gw_parse.c common/ag_hmac.c $(COMMON) $(LDLIBS)

$(OUT)/ag_spoof: tests/ag_spoof.c common/ag_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ tests/ag_spoof.c $(LDLIBS)

$(OUT)/ag_rmtest: tests/ag_rmtest.c $(COMMON) common/ag_proto.h | $(OUT)
	$(CC) $(CFLAGS) -o $@ tests/ag_rmtest.c $(COMMON) $(LDLIBS)

clean:
	rm -rf build

.PHONY: all clean
