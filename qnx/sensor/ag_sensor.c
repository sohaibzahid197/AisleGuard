/*
 * ag_sensor: QNX 8.0 resource manager exposing the robot sensor interface at /dev/robot_sensors.
 *
 *   write(fd, &ag_frame_t, sizeof)   raw frame from the sensor source (via ag_gateway)
 *   read(fd, ...)                    human-readable snapshot (try: cat /dev/robot_sensors)
 *   devctl(AG_DCMD_GET_SNAPSHOT)     binary snapshot for ag_safety
 *   devctl(AG_DCMD_SET_FAULT)        simulated fault modes (demo/test only)
 *
 * SPDX-License-Identifier: Apache-2.0
 */
#include <errno.h>
#include <math.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/resmgr.h>

#include "ag_proto.h"

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t attr;

static ag_snapshot_t snap;
static uint32_t last_plant_seq;
static int have_plant_seq;
static uint32_t malformed;

static uint64_t mono_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static int plausible(const ag_frame_t *f)
{
    for (int i = 0; i < AG_NBEAMS; i++) {
        float r = f->ranges[i];
        if (!isfinite(r) || r < AG_RANGE_MIN || r > AG_RANGE_MAX) return 0;
    }
    if (!isfinite(f->enc_v_left) || fabsf(f->enc_v_left) > AG_WHEEL_MAX) return 0;
    if (!isfinite(f->enc_v_right) || fabsf(f->enc_v_right) > AG_WHEEL_MAX) return 0;
    return f->bumper <= 1;
}

/* Accept one frame: structural checks, duplicate rejection, simulated faults, plausibility. */
static int accept_frame(const ag_frame_t *in)
{
    if (in->magic != AG_FRAME_MAGIC || in->ver != AG_PROTO_VER || in->size != sizeof(ag_frame_t)) {
        malformed++;
        snap.rejected++;
        return EINVAL;
    }
    if (have_plant_seq && in->plant_seq <= last_plant_seq && last_plant_seq - in->plant_seq < 1000u) {
        snap.rejected++;  /* duplicate or replayed frame */
        return EALREADY;
    }
    have_plant_seq = 1;
    last_plant_seq = in->plant_seq;

    ag_frame_t f = *in;
    switch (snap.fault_mode) {
    case AG_FM_STALL:
        return EOK;  /* simulated stall: frame consumed but nothing new is published */
    case AG_FM_CORRUPT:
        for (int i = 0; i < AG_NBEAMS; i += 2) f.ranges[i] = -1.0f;
        break;
    case AG_FM_FREEZE_LIDAR:
        if (snap.have_data) memcpy(f.ranges, snap.frame.ranges, sizeof f.ranges);
        break;
    case AG_FM_ENC_ZERO:
        f.enc_v_left = f.enc_v_right = 0.0f;
        break;
    default:
        break;
    }
    snap.frame = f;
    snap.rx_ns = mono_ns();
    snap.seq++;
    snap.accepted++;
    snap.have_data = 1;
    snap.health = 0;
    if (!plausible(&f)) snap.health |= AG_H_INVALID;
    if (snap.fault_mode) snap.health |= AG_H_FAULT_ACTIVE;
    return EOK;
}

static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_write_verify(ctp, msg, ocb, NULL);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;

    size_t nbytes = _IO_WRITE_GET_NBYTES(msg);
    if (nbytes != sizeof(ag_frame_t)) {
        malformed++;
        snap.rejected++;
        return EINVAL;
    }
    ag_frame_t f;
    if (resmgr_msgget(ctp, &f, sizeof f, sizeof msg->i) != (ssize_t)sizeof f) return EFAULT;
    status = accept_frame(&f);
    if (status != EOK) return status;
    _IO_SET_WRITE_NBYTES(ctp, nbytes);
    return _RESMGR_NPARTS(0);
}

static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;

    static char text[1024];
    uint64_t age_ms = snap.have_data ? (mono_ns() - snap.rx_ns) / 1000000ull : 0;
    int n = snprintf(text, sizeof text,
                     "AisleGuard sensor driver (QNX resource manager)\n"
                     "driver_pid=%u seq=%u have_data=%u age_ms=%llu health=0x%x fault_mode=%u\n"
                     "accepted=%u rejected=%u malformed=%u plant_seq=%u\n"
                     "encoders v_left=%.3f v_right=%.3f bumper=%u\nlidar_m=",
                     snap.driver_id, snap.seq, snap.have_data, (unsigned long long)age_ms, snap.health,
                     snap.fault_mode, snap.accepted, snap.rejected, malformed, snap.frame.plant_seq,
                     (double)snap.frame.enc_v_left, (double)snap.frame.enc_v_right, snap.frame.bumper);
    for (int i = 0; i < AG_NBEAMS && n < (int)sizeof text - 16; i++)
        n += snprintf(text + n, sizeof text - (size_t)n, "%s%.2f", i ? "," : "", (double)snap.frame.ranges[i]);
    n += snprintf(text + n, sizeof text - (size_t)n, "\n");

    size_t len = (size_t)n;
    size_t off = (size_t)ocb->offset;
    size_t avail = off < len ? len - off : 0;
    size_t nb = avail < msg->i.nbytes ? avail : msg->i.nbytes;
    if (nb) {
        SETIOV(ctp->iov, text + off, nb);
        ocb->offset += (off_t)nb;
    }
    _IO_SET_READ_NBYTES(ctp, nb);
    return _RESMGR_NPARTS(nb ? 1 : 0);
}

static int io_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_devctl_default(ctp, msg, ocb);
    if (status != (int)_RESMGR_DEFAULT) return status;

    void *data = _DEVCTL_DATA(msg->i);
    switch (msg->i.dcmd) {
    case AG_DCMD_GET_SNAPSHOT: {
        if (msg->i.nbytes < sizeof(ag_snapshot_t)) return EINVAL;
        ag_snapshot_t out = snap;
        memset(&msg->o, 0, sizeof msg->o);
        memcpy(data, &out, sizeof out);
        msg->o.nbytes = sizeof out;
        return _RESMGR_PTR(ctp, &msg->o, sizeof msg->o + sizeof out);
    }
    case AG_DCMD_SET_FAULT: {
        if (msg->i.nbytes < sizeof(uint32_t)) return EINVAL;
        uint32_t mode;
        memcpy(&mode, data, sizeof mode);
        if (mode > AG_FM_MAX) return EINVAL;
        snap.fault_mode = mode;
        if (mode) snap.health |= AG_H_FAULT_ACTIVE;
        else snap.health &= ~AG_H_FAULT_ACTIVE;
        printf("ag_sensor: simulated fault mode set to %u\n", mode);
        fflush(stdout);
        memset(&msg->o, 0, sizeof msg->o);
        return _RESMGR_PTR(ctp, &msg->o, sizeof msg->o);
    }
    default:
        return ENOTTY;
    }
}

int main(void)
{
    struct sched_param sp = { .sched_priority = 16 };
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);

    dispatch_t *dpp = dispatch_create();
    if (!dpp) { perror("ag_sensor: dispatch_create"); return EXIT_FAILURE; }

    resmgr_attr_t rattr;
    memset(&rattr, 0, sizeof rattr);
    rattr.nparts_max = 1;
    rattr.msg_max_size = 2048;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read;
    io_funcs.write = io_write;
    io_funcs.devctl = io_devctl;
    iofunc_attr_init(&attr, S_IFCHR | 0660, NULL, NULL);

    memset(&snap, 0, sizeof snap);
    snap.driver_id = (uint32_t)getpid();
    snap.health = AG_H_NODATA;

    int id = resmgr_attach(dpp, &rattr, AG_SENSOR_PATH, _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr);
    if (id == -1) { perror("ag_sensor: resmgr_attach " AG_SENSOR_PATH); return EXIT_FAILURE; }

    printf("ag_sensor: pid %d registered %s\n", getpid(), AG_SENSOR_PATH);
    fflush(stdout);

    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    for (;;) {
        dispatch_context_t *n = dispatch_block(ctp);
        if (!n) { if (errno == EINTR) continue; perror("ag_sensor: dispatch_block"); return EXIT_FAILURE; }
        ctp = n;
        dispatch_handler(ctp);
    }
}
