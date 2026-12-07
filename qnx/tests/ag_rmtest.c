/*
 * ag_rmtest: runtime tests for the /dev/robot_sensors resource manager. Runs ON QNX against a live
 * ag_sensor with no other writer attached. Output format matches ag_unit.
 * SPDX-License-Identifier: Apache-2.0
 */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#include <devctl.h>

#include "ag_proto.h"

static int npass, nfail, fd = -1;
static char detail[160];
static uint32_t pseq;

#define CHECK(cond, ...) do { if (!(cond)) { snprintf(detail, sizeof detail, __VA_ARGS__); return 0; } } while (0)

static void run(const char *id, const char *desc, int (*fn)(void))
{
    detail[0] = 0;
    if (fn()) { npass++; printf("PASS %s %s\n", id, desc); }
    else { nfail++; printf("FAIL %s %s (%s)\n", id, desc, detail); }
}

static ag_frame_t frame(float r)
{
    ag_frame_t f;
    memset(&f, 0, sizeof f);
    f.magic = AG_FRAME_MAGIC;
    f.ver = AG_PROTO_VER;
    f.size = sizeof f;
    f.plant_seq = ++pseq;
    for (int i = 0; i < AG_NBEAMS; i++) f.ranges[i] = r + 0.01f * (float)i;
    f.enc_v_left = f.enc_v_right = 0.1f;
    return f;
}

static int snap(ag_snapshot_t *s) { return devctl(fd, AG_DCMD_GET_SNAPSHOT, s, sizeof *s, NULL); }

static int t_exists(void)
{
    struct stat sb;
    CHECK(stat(AG_SENSOR_PATH, &sb) == 0, "stat: %s", strerror(errno));
    CHECK(S_ISCHR(sb.st_mode), "not a character device (mode %o)", (unsigned)sb.st_mode);
    return 1;
}
static int t_open(void)
{
    fd = open(AG_SENSOR_PATH, O_RDWR);
    CHECK(fd >= 0, "open: %s", strerror(errno));
    ag_snapshot_t s;
    CHECK(snap(&s) == EOK, "devctl");
    pseq = s.frame.plant_seq + 5000;  /* well past any previous writer */
    return 1;
}
static int t_write_snapshot(void)
{
    ag_snapshot_t a, b;
    CHECK(snap(&a) == EOK, "snap a");
    ag_frame_t f = frame(3.0f);
    CHECK(write(fd, &f, sizeof f) == (ssize_t)sizeof f, "write: %s", strerror(errno));
    CHECK(snap(&b) == EOK, "snap b");
    CHECK(b.seq == a.seq + 1 && b.frame.plant_seq == f.plant_seq && b.have_data, "seq %u->%u plant %u", a.seq, b.seq,
          b.frame.plant_seq);
    CHECK(b.frame.ranges[3] == f.ranges[3] && !(b.health & AG_H_INVALID), "data/health");
    CHECK(b.driver_id != 0, "driver id");
    return 1;
}
static int t_read_text(void)
{
    int rfd = open(AG_SENSOR_PATH, O_RDONLY);
    CHECK(rfd >= 0, "open ro");
    char buf[1100];
    ssize_t n = read(rfd, buf, sizeof buf - 1);
    close(rfd);
    CHECK(n > 0, "read %zd", n);
    buf[n] = 0;
    CHECK(strstr(buf, "AisleGuard sensor driver") && strstr(buf, "lidar_m="), "text: %.60s", buf);
    return 1;
}
static int t_wrong_size(void)
{
    char small[10] = { 0 };
    errno = 0;
    CHECK(write(fd, small, sizeof small) == -1 && errno == EINVAL, "errno %d", errno);
    return 1;
}
static int t_bad_magic(void)
{
    ag_frame_t f = frame(3);
    f.magic = 0xdeadbeef;
    errno = 0;
    CHECK(write(fd, &f, sizeof f) == -1 && errno == EINVAL, "errno %d", errno);
    return 1;
}
static int t_bad_version(void)
{
    ag_frame_t f = frame(3);
    f.ver = 99;
    errno = 0;
    CHECK(write(fd, &f, sizeof f) == -1 && errno == EINVAL, "errno %d", errno);
    return 1;
}
static int t_duplicate(void)
{
    ag_frame_t f = frame(3);
    CHECK(write(fd, &f, sizeof f) == (ssize_t)sizeof f, "first");
    ag_snapshot_t a, b;
    snap(&a);
    errno = 0;
    CHECK(write(fd, &f, sizeof f) == -1 && errno == EALREADY, "duplicate accepted, errno %d", errno);
    snap(&b);
    CHECK(a.seq == b.seq, "seq advanced on duplicate");
    return 1;
}
static int t_implausible(void)
{
    ag_frame_t f = frame(3);
    f.ranges[4] = -2.0f;
    CHECK(write(fd, &f, sizeof f) == (ssize_t)sizeof f, "write");
    ag_snapshot_t s;
    snap(&s);
    CHECK(s.health & AG_H_INVALID, "health 0x%x", s.health);
    f = frame(3);
    write(fd, &f, sizeof f);
    snap(&s);
    CHECK(!(s.health & AG_H_INVALID), "health stays invalid after a good frame");
    return 1;
}
static int t_burst(void)
{
    ag_snapshot_t a, b;
    snap(&a);
    for (int i = 0; i < 1000; i++) {
        ag_frame_t f = frame(2 + (float)(i % 5));
        CHECK(write(fd, &f, sizeof f) == (ssize_t)sizeof f, "write %d: %s", i, strerror(errno));
    }
    snap(&b);
    CHECK(b.seq == a.seq + 1000, "seq %u -> %u", a.seq, b.seq);
    return 1;
}
static int t_fault_bad_mode(void)
{
    uint32_t m = 9;
    CHECK(devctl(fd, AG_DCMD_SET_FAULT, &m, sizeof m, NULL) == EINVAL, "mode 9 accepted");
    return 1;
}
static int t_fault_stall(void)
{
    uint32_t m = AG_FM_STALL;
    CHECK(devctl(fd, AG_DCMD_SET_FAULT, &m, sizeof m, NULL) == EOK, "set stall");
    ag_snapshot_t a, b;
    snap(&a);
    ag_frame_t f = frame(3);
    write(fd, &f, sizeof f);
    snap(&b);
    CHECK(a.seq == b.seq && (b.health & AG_H_FAULT_ACTIVE) && b.fault_mode == AG_FM_STALL, "stall did not freeze seq");
    m = AG_FM_NONE;
    devctl(fd, AG_DCMD_SET_FAULT, &m, sizeof m, NULL);
    f = frame(3);
    write(fd, &f, sizeof f);
    snap(&b);
    CHECK(b.seq == a.seq + 1 && !(b.health & AG_H_FAULT_ACTIVE), "clear fault");
    return 1;
}
static int t_fault_corrupt(void)
{
    uint32_t m = AG_FM_CORRUPT;
    devctl(fd, AG_DCMD_SET_FAULT, &m, sizeof m, NULL);
    ag_frame_t f = frame(3);
    write(fd, &f, sizeof f);
    ag_snapshot_t s;
    snap(&s);
    m = AG_FM_NONE;
    devctl(fd, AG_DCMD_SET_FAULT, &m, sizeof m, NULL);
    CHECK((s.health & AG_H_INVALID) && s.frame.ranges[0] < 0, "corrupt mode not visible");
    return 1;
}
static int t_unknown_devctl(void)
{
    int dummy = 0;
    int rc = devctl(fd, __DIOT(_DCMD_MISC, 0x7f, int), &dummy, sizeof dummy, NULL);
    CHECK(rc != EOK, "unknown devctl accepted");
    return 1;
}
static int t_small_buffer(void)
{
    char tiny[8];
    int rc = devctl(fd, AG_DCMD_GET_SNAPSHOT, tiny, sizeof tiny, NULL);
    CHECK(rc != EOK, "snapshot into 8-byte buffer accepted");
    return 1;
}
static void *reader(void *arg)
{
    int *bad = arg;
    int f = open(AG_SENSOR_PATH, O_RDONLY);
    if (f < 0) { (*bad)++; return NULL; }
    for (int i = 0; i < 200; i++) {
        ag_snapshot_t s;
        if (devctl(f, AG_DCMD_GET_SNAPSHOT, &s, sizeof s, NULL) != EOK || !s.have_data) (*bad)++;
    }
    close(f);
    return NULL;
}
static int t_concurrent(void)
{
    pthread_t th[4];
    int bad[4] = { 0 };
    for (int i = 0; i < 4; i++) pthread_create(&th[i], NULL, reader, &bad[i]);
    for (int i = 0; i < 4; i++) pthread_join(th[i], NULL);
    CHECK(bad[0] + bad[1] + bad[2] + bad[3] == 0, "failed reads %d", bad[0] + bad[1] + bad[2] + bad[3]);
    return 1;
}

int main(void)
{
    printf("AisleGuard resource-manager runtime tests on %s\n", AG_SENSOR_PATH);
    run("R01", "device path registered as character device", t_exists);
    if (nfail) { printf("SUMMARY rm total=1 pass=0 fail=1\n"); return 1; }
    run("R02", "open + devctl GET_SNAPSHOT", t_open);
    run("R03", "write frame is published in snapshot", t_write_snapshot);
    run("R04", "read() returns human-readable snapshot", t_read_text);
    run("R05", "wrong-size write rejected EINVAL", t_wrong_size);
    run("R06", "bad magic rejected EINVAL", t_bad_magic);
    run("R07", "bad protocol version rejected EINVAL", t_bad_version);
    run("R08", "duplicate frame rejected EALREADY", t_duplicate);
    run("R09", "implausible frame flagged AG_H_INVALID", t_implausible);
    run("R10", "1000-frame burst all accepted in order", t_burst);
    run("R11", "invalid fault mode rejected", t_fault_bad_mode);
    run("R12", "simulated STALL freezes publication; clear resumes", t_fault_stall);
    run("R13", "simulated CORRUPT publishes flagged invalid data", t_fault_corrupt);
    run("R14", "unknown devctl rejected", t_unknown_devctl);
    run("R15", "snapshot devctl with undersized buffer rejected", t_small_buffer);
    run("R16", "4 concurrent readers x 200 snapshots", t_concurrent);
    printf("SUMMARY rm total=%d pass=%d fail=%d\n", npass + nfail, npass, nfail);
    return nfail ? 1 : 0;
}
