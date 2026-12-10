#!/bin/sh
# R29 helper (the sensor is killed from outside, like R19), run as: on -p 22f sh ag_loadtest.sh <bin dir>
# Runs ABOVE the load so the test itself is never starved. The load is self-limiting (stops after 6 s
# even if this script dies), so it can never leave the target unreachable.
B=$1
tk() { $B/ag_ctl status | awk -F= '$1=="tick"{print $2}'; }
spid() { $B/ag_ctl sup | awk '$1=="ag_sensor"{sub("pid=","",$2); print $2}'; }
ncpu=$(pidin info | grep -c '^Processor')
end=$(( $(date +%s) + 6 ))
hogs=''; i=0
while [ $i -lt $ncpu ]; do
  on -p 15f sh -c "while [ \$(date +%s) -lt $end ]; do :; done" & hogs="$hogs $!"; i=$((i+1))
done
sleep 1; a=$(tk); p0=$(spid); slay -s KILL ag_sensor >/dev/null 2>&1; sleep 4; b=$(tk); p1=$(spid)
av=$($B/ag_ctl status | awk '$1=="authorised"{sub("v=","",$2); print $2}')
kill -9 $hogs >/dev/null 2>&1
echo "cpus=$ncpu load_procs=$ncpu ticks_before=$a ticks_after=$b sensor_pid $p0 -> $p1 authorised_v=$av"
if [ -n "$a" ] && [ -n "$b" ] && [ $((b-a)) -ge 60 ] && [ -n "$p1" ] && [ "$p1" -gt 0 ] && [ "$p1" != "$p0" ] && [ "$av" = 0.00 ]; then
  echo 'PASS R29 safety keeps running and recovers a crash under full lower-priority CPU load'
else
  echo 'FAIL R29 safety keeps running and recovers a crash under full lower-priority CPU load'
fi
