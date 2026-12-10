#!/bin/bash
# Run the on-target QNX test suites (unit + resource manager + process tests) ON the QNX 8.0 VM.
# Stops any running AisleGuard instance first (tests need exclusive access to /dev/robot_sensors).
set -uo pipefail
source "$(dirname "$0")/env.sh"
REP="$AG_ROOT/tests/reports/qnx"
mkdir -p "$REP"
"$(dirname "$0")/qnx_stop.sh" >/dev/null 2>&1
hdr() { echo "# $1"; echo "# host: $(qnx_ssh 'uname -a')"; echo "# date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"; }

{ hdr "AisleGuard unit tests executed on QNX (ag_unit)"; qnx_ssh "$QNX_DIR/bin/ag_unit"; echo "exit=$?"; } > "$REP/unit_qnx.txt" 2>&1

{ hdr "AisleGuard resource manager tests executed on QNX (ag_rmtest)"
  qnx_ssh "cd $QNX_DIR; ($QNX_DIR/bin/ag_sensor > $QNX_DIR/logs/rmtest_sensor.log 2>&1 &) ; sleep 1; $QNX_DIR/bin/ag_rmtest; echo exit=\$?
           echo '--- R17 kill the driver: the kernel removes the device path ---'
           slay -s KILL ag_sensor; sleep 1
           if [ -e /dev/robot_sensors ]; then echo 'FAIL R17 device path removed when driver dies'; else echo 'PASS R17 device path removed when driver dies'; fi
           echo '--- R18 restart the driver: path is registered again by a new pid ---'
           ($QNX_DIR/bin/ag_sensor >> $QNX_DIR/logs/rmtest_sensor.log 2>&1 &) ; sleep 1
           if [ -c /dev/robot_sensors ]; then echo 'PASS R18 restarted driver re-registers device'; else echo 'FAIL R18 restarted driver re-registers device'; fi
           cat /dev/robot_sensors | head -3
           slay -s KILL ag_sensor"
} > "$REP/rm_qnx.txt" 2>&1


qnx_scp "$AG_ROOT/qnx/tests/ag_loadtest.sh" "$QNX_SSH_HOST:$QNX_DIR/ag_loadtest.sh"
{ hdr "AisleGuard process-level tests executed on QNX (supervisor restart / persistence / local trust)"
  # every check below uses fresh logs and positive evidence, so a missing tool or empty log cannot pass vacuously
  qnx_ssh "B=$QNX_DIR/bin; L=$QNX_DIR/logs; rm -f $QNX_DIR/lockout.latched $QNX_DIR/estop.latched $QNX_DIR/events.log $QNX_DIR/events.log.1; mkdir -p \$L; for f in ag_supervisor ag_safety ag_sensor ag_gateway; do : > \$L/\$f.log; done
    \$B/ag_supervisor -D -T -b \$B -H 10.0.2.2 -p $AG_LINK_PORT; sleep 2
    spid() { \$B/ag_ctl sup | awk '\$1==\"ag_sensor\"{sub(\"pid=\",\"\",\$2); print \$2}'; }
    echo '--- R19 four real sensor crashes (SIGKILL from outside) -> LOCKOUT persisted to disk ---'
    for d in 1.6 2.6 4.6 1; do slay -s KILL ag_sensor >/dev/null 2>&1; sleep \$d; done
    if \$B/ag_ctl sup | grep -q 'lockout=1' && [ -e $QNX_DIR/lockout.latched ]; then echo 'PASS R19 LOCKOUT entered and persisted'; else echo 'FAIL R19 LOCKOUT entered and persisted'; \$B/ag_ctl sup; fi
    echo '--- R20 supervisor killed and restarted: LOCKOUT is restored, sensor stays down ---'
    slay -s KILL ag_supervisor; slay -s KILL ag_gateway; slay -s KILL ag_safety; slay -s KILL ag_sensor; sleep 1
    \$B/ag_supervisor -D -T -b \$B -H 10.0.2.2 -p $AG_LINK_PORT; sleep 2
    sp=\$(spid); echo \"sensor pid reported by the restarted supervisor: \$sp\"
    if \$B/ag_ctl sup | grep -q 'lockout=1' && [ -n \"\$sp\" ] && [ \"\$sp\" -le 0 ] && \$B/ag_ctl sup | grep -q 'LOCKOUT restored from'; then echo 'PASS R20 LOCKOUT restored after supervisor restart'; else echo 'FAIL R20 LOCKOUT restored after supervisor restart'; \$B/ag_ctl sup; fi
    if \$B/ag_ctl status | grep -q 'state=LOCKOUT'; then echo 'PASS R21 controller reports LOCKOUT after supervisor restart'; else echo 'FAIL R21 controller reports LOCKOUT after supervisor restart'; \$B/ag_ctl status | head -2; fi
    echo '--- R23 an unrelated process spoofs supervisor all-clear + controller heartbeats: ignored ---'
    out=\$(\$B/ag_spoof); echo \"\$out\"; sleep 0.5
    if echo \"\$out\" | grep -q 'sent 40' && \$B/ag_ctl status | grep -q 'state=LOCKOUT' && grep -q 'rejected SUPSTATE' \$L/ag_safety.log; then echo 'PASS R23 spoofed SUPSTATE cannot lift LOCKOUT'; else echo 'FAIL R23 spoofed SUPSTATE cannot lift LOCKOUT'; \$B/ag_ctl status | head -2; fi
    echo '--- R22 a non-gateway local process cannot reset LOCKOUT; the disk latch stays ---'
    if ! \$B/ag_ctl lockout-reset >/dev/null 2>&1 && [ -e $QNX_DIR/lockout.latched ] && \$B/ag_ctl sup | grep -q 'lockout=1' && grep -q 'rejected request' \$L/ag_supervisor.log; then echo 'PASS R22 LOCKOUT reset refused from non-gateway process'; else echo 'FAIL R22 LOCKOUT reset refused from non-gateway process'; fi
    echo '--- clean restart without LOCKOUT for the next checks ---'
    slay -s KILL ag_supervisor; slay -s KILL ag_gateway; slay -s KILL ag_safety; slay -s KILL ag_sensor; sleep 1; rm -f $QNX_DIR/lockout.latched
    \$B/ag_supervisor -D -T -b \$B -H 10.0.2.2 -p $AG_LINK_PORT; sleep 3
    echo '--- R26 a non-gateway local process cannot MOVE / ACK / RESET; E-stop stays open to everyone ---'
    m=0; \$B/ag_ctl move 0.5 0 >/dev/null 2>&1 || m=1; a=0; \$B/ag_ctl ack >/dev/null 2>&1 || a=1
    \$B/ag_ctl estop >/dev/null 2>&1; e=\$?; sleep 0.3; \$B/ag_ctl status | grep -q 'state=EMERGENCY_STOP' && es=1 || es=0
    r=0; \$B/ag_ctl reset >/dev/null 2>&1 || r=1; \$B/ag_ctl status | grep -q 'state=EMERGENCY_STOP' && still=1 || still=0
    echo \"move_refused=\$m ack_refused=\$a estop_rc=\$e estopped=\$es reset_refused=\$r still_estopped=\$still\"
    if [ \$m = 1 ] && [ \$a = 1 ] && [ \$e = 0 ] && [ \$es = 1 ] && [ \$r = 1 ] && [ \$still = 1 ] && [ -e $QNX_DIR/estop.latched ] && grep -q 'rejected command' \$L/ag_safety.log; then echo 'PASS R26 only the supervised gateway may command motion/ACK/RESET; E-stop open'; else echo 'FAIL R26 only the supervised gateway may command motion/ACK/RESET; E-stop open'; fi
    echo '--- R27 E-stop latch survives a full restart (persisted, fail closed) ---'
    slay -s KILL ag_supervisor; slay -s KILL ag_gateway; slay -s KILL ag_safety; slay -s KILL ag_sensor; sleep 1
    \$B/ag_supervisor -D -T -b \$B -H 10.0.2.2 -p $AG_LINK_PORT; sleep 2
    if \$B/ag_ctl status | grep -q 'state=EMERGENCY_STOP'; then echo 'PASS R27 E-stop restored after restart'; else echo 'FAIL R27 E-stop restored after restart'; \$B/ag_ctl status | head -2; fi
    rm -f $QNX_DIR/estop.latched
    echo '--- R24 supervisor alone is killed and restarted: orphans are cleaned up, exactly one of each child ---'
    slay -s KILL ag_supervisor; sleep 1
    \$B/ag_supervisor -D -T -b \$B -H 10.0.2.2 -p $AG_LINK_PORT; sleep 3
    n0=\$(pidin -p ag_supervisor | awk 'NR>1{print \$1}' | sort -u | wc -l | tr -d ' ')
    n1=\$(pidin -p ag_sensor | awk 'NR>1{print \$1}' | sort -u | wc -l | tr -d ' '); n2=\$(pidin -p ag_safety | awk 'NR>1{print \$1}' | sort -u | wc -l | tr -d ' '); n3=\$(pidin -p ag_gateway | awk 'NR>1{print \$1}' | sort -u | wc -l | tr -d ' ')
    echo \"supervisor=\$n0 sensor=\$n1 safety=\$n2 gateway=\$n3\"
    if [ \"\$n0\" = 1 ] && [ \"\$n1\" = 1 ] && [ \"\$n2\" = 1 ] && [ \"\$n3\" = 1 ]; then echo 'PASS R24 no duplicate children after supervisor restart'; else echo 'FAIL R24 no duplicate children after supervisor restart'; echo 'R24 diagnostics:'; pidin -f an | grep -E 'ag_|safedose|flowsensor'; tail -8 \$L/ag_supervisor.log; fi
    echo '--- R25 event log written by a separate RR-10 thread; the control thread is FIFO ---'
    pidin -p ag_safety
    t1=\$(pidin -p ag_safety | awk 'NR>1 && \$2==1{print \$4}'); t2=\$(pidin -p ag_safety | awk 'NR>1 && \$2==2{print \$4}')
    if [ \"\${t1#\${t1%?}}\" = f ] && [ \"\$t2\" = 10r ] && [ -s $QNX_DIR/events.log ] && grep -q 'BOOT' $QNX_DIR/events.log; then echo 'PASS R25 separate log writer thread at prio 10 RR, events logged'; else echo \"FAIL R25 separate log writer thread at prio 10 RR, events logged (t1=\$t1 t2=\$t2)\"; fi
    echo '--- R29 full CPU load from lower-priority work: controller keeps running, crashed sensor still restarted, motion stays denied ---'
    on -p 22f sh $QNX_DIR/ag_loadtest.sh \$B
    echo '--- R28 supervisor killed and NOT restarted: controller denies motion, then exits (fail closed) ---'
    slay -s KILL ag_supervisor; sleep 1
    s1=\$(\$B/ag_ctl status 2>/dev/null | head -3)
    echo \"\$s1\"
    sleep 3
    if echo \"\$s1\" | grep -q 'authorised v=0.00' && echo \"\$s1\" | grep -q 'sensor ok=0' && ! pidin -p ag_safety 2>/dev/null | grep -q ag_safety && grep -q 'supervisor gone, exiting' \$L/ag_safety.log; then echo 'PASS R28 lost supervisor: motion denied, controller exits'; else echo 'FAIL R28 lost supervisor: motion denied, controller exits'; pidin -p ag_safety; fi
    slay -s KILL ag_supervisor; slay -s KILL ag_gateway; slay -s KILL ag_safety; slay -s KILL ag_sensor; rm -f $QNX_DIR/lockout.latched $QNX_DIR/estop.latched
    true"
} > "$REP/proc_qnx.txt" 2>&1

grep -hE '^(PASS|FAIL|SUMMARY)' "$REP/unit_qnx.txt" "$REP/rm_qnx.txt" "$REP/proc_qnx.txt" | grep -E 'FAIL|SUMMARY'
echo "pass: $(grep -hc '^PASS' "$REP/unit_qnx.txt" "$REP/rm_qnx.txt" "$REP/proc_qnx.txt" | paste -sd+ - | bc)  fail: $(cat "$REP/unit_qnx.txt" "$REP/rm_qnx.txt" "$REP/proc_qnx.txt" | grep -c '^FAIL')"
