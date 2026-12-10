#!/bin/sh
# R29 helper (the sensor is killed from outside, like R19), run as: on -p 22f sh ag_loadtest.sh <bin dir>
# Runs ABOVE the load so the test itself is never starved. The load is self-limiting (each loop stops
# after 6 s even if this script dies), so it can never leave the target unreachable.
# Pass/fail test of AisleGuard's priority design, not a QNX benchmark.
B=$1
tk() { $B/ag_ctl status | awk -F= '$1=="tick"{print $2}'; }
spid() { $B/ag_ctl sup | awk '$1=="ag_sensor"{sub("pid=","",$2); print $2}'; }
ncpu=$(pidin info | grep -c '^Processor')
if [ "$ncpu" -lt 1 ]; then echo "FAIL R29 (could not count CPUs, no load started)"; exit 0; fi
hogs=''; i=0
while [ $i -lt $ncpu ]; do
  # fork-free busy loop on the shell's own clock
  on -p 15f sh -c 'SECONDS=0; while [ $SECONDS -lt 6 ]; do :; done' & hogs="$hogs $!"; i=$((i+1))
done
sleep 1
alive=0; for h in $hogs; do kill -0 $h 2>/dev/null && alive=$((alive+1)); done
a=$(tk); p0=$(spid); slay -s KILL ag_sensor >/dev/null 2>&1
sleep 1; lost=$($B/ag_ctl status | grep -c 'sensor ok=0')
sleep 3; b=$(tk); p1=$(spid)
av=$($B/ag_ctl status | awk '$1=="authorised"{sub("v=","",$2); print $2}')
kill -9 $hogs >/dev/null 2>&1
echo "cpus=$ncpu load_procs_alive=$alive sensor_lost_seen=$lost sensor_pid $p0 -> $p1 authorised_v=$av"
if [ "$alive" -eq "$ncpu" ] && [ "$lost" -ge 1 ] && [ -n "$a" ] && [ -n "$b" ] && [ $((b-a)) -ge 60 ] \
   && [ -n "$p1" ] && [ "$p1" -gt 0 ] && [ "$p1" != "$p0" ] && [ "$av" = 0.00 ]; then
  echo 'PASS R29 safety keeps running and recovers a crash under full lower-priority CPU load'
else
  echo "FAIL R29 safety keeps running and recovers a crash under full lower-priority CPU load (ticks $a -> $b)"
fi
