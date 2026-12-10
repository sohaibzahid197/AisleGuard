# Problem validation

Status of sources: items marked **(verified)** were fetched this session. Items marked **(to verify)** come from background knowledge and must be checked before we quote them in public text.

## The real problem
Autonomous mobile robots (AMRs) and driverless trucks share aisles with people. The industry handles collision risk with a **layered safety architecture**:
- **Safety laser scanners** (IEC 61496-3) with a **warning field** (slow down) and a **protective field** (stop). The fields are switched by speed and direction ("field switching"), so the stopping zone grows with speed. *(to verify: exact standard wording)*
- **Stop categories** from IEC 60204-1: Cat 0 (remove power at once), Cat 1 (controlled stop, then remove power), Cat 2 (controlled stop, power kept). *(to verify)*
- **ISO 3691-4** (driverless industrial trucks, including AMRs) and **ANSI/A3 R15.08-1/-2** (industrial mobile robots) set requirements for detection, speed limits and stopping. *(to verify: titles and editions)*
- **ISO 13849-1 (PL)** / **IEC 61508 / 62061 (SIL)** give the functional-safety framework for the hardware and software that implement those functions. *(to verify)*

The human cost the standards address is real. US BLS counted **614 forklift-related deaths in 2011 to 2017** (74 to 94 a year), and being struck by the vehicle is a leading cause. *(verified: https://www.bls.gov/iif/factsheets/fatal-occupational-injuries-forklifts-2017.htm)* OSHA publishes investigated fatality summaries. *(verified URL: https://www.osha.gov/training/library/powered-industrial-trucks/fatalities-summary)*
We found **no authoritative AMR-specific collision statistic**. We therefore frame the problem as *the pedestrian-vehicle risk that AMR safety standards exist to reduce*, not as an "AMR accident epidemic".

## The narrower engineering problem AisleGuard addresses
Scanners and safety PLCs handle "obstacle inside field → stop". The **software layer around them** must still answer:
1. **Is the sensor data I'm deciding on fresh and plausible?** Stale frames, frozen sequence numbers, and LiDAR/encoder disagreement must deny motion, not pass silently.
2. **What happens when a sensor or control process crashes?** The failure must be contained, motion denied, and the process restarted in a controlled way.
3. **When is it safe to resume?** A restarted process must not silently re-grant motion. Recovery needs re-validation and a human acknowledgement, and a crash-looping process must be locked out.
4. **Why did the robot stop?** Operators and engineers need an explainable, replayable record of each decision.

These are system-architecture questions. A microkernel RTOS with isolated processes, synchronous message passing and resource managers answers them naturally. That is why the project is on QNX.

## Target users
- **Robotics/controls engineers** designing a supervisor layer on QNX: AisleGuard is a readable reference architecture.
- **Safety and test engineers:** a fault-injection harness and incident replay to reason about failure behaviour.
- **Site operators** (indirectly): the command-centre view shows why the robot stopped and what acknowledgement is needed.

## What we must NOT claim
- No compliance with or certification to ISO 3691-4, R15.08, ISO 13849, IEC 61508, IEC 61496 or any other standard. No PL/SIL.
- It is not a replacement for a safety-rated scanner or a safety PLC.
- It is not "QNX OS for Safety". QNX SDP 8.0 under the non-commercial licence does not make this app certified.
- No performance or latency claims about QNX, and no QNX-vs-Linux comparison (licence §4.6(i)).
- All thresholds are **demonstration parameters**.

**Claim we can make:** an inspectable, QNX-native demonstrator of a layered supervision architecture modelled on these industry concepts, with verified functional fault-handling behaviour.
