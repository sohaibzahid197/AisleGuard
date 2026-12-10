# Competitor and originality analysis

| Product / project | What it already solves | What it does not do (our contribution) |
|---|---|---|
| **Safety laser scanners**: SICK nanoScan3/microScan3, Pilz PSENscan, Omron OS32C, Keyence SZ *(to verify model names)* | Certified warning and protective fields, with speed-based field switching | Closed boxes: no inspectable logic, no system-level sensor-freshness or process supervision, no incident replay |
| **ROS 2 Nav2 Collision Monitor**: https://docs.nav2.org/configuration/packages/collision_monitor/configuring-collision-monitor-node.html *(verified)* | Polygon stop/slowdown/approach zones, slowdown ratio, minimum points to trigger. **Closest software analogue.** | Explicitly not safety-certified; Linux + DDS; no supervisor-driven restart, no stale-sensor lockout and no operator-acknowledged resume |
| **ROS 2 lifecycle / Nav2 lifecycle manager + bond** *(to verify)* | Node liveness and managed bring-up | No "re-validate, then human ACK before motion" interlock |
| **QNX SLM / High Availability Manager** *(to verify for 8.0)* | Generic launch, monitor and restart | Not aware of robot safety state. AisleGuard adds the safety-aware recovery gate on top of the same idea. |
| **Simulators**: Gazebo, Isaac Sim, Webots | Full physics and sensors | Heavy, and no safety-supervision layer. We use a lightweight 2D plant on purpose. |
| **Robot fault-injection research** (robustness fuzzers, sensor-noise plugins) *(to verify)* | Offline robustness testing | Not built into a runtime supervisor with a live fault panel |
| **QNX Robotics Summit 2026 demos**: https://www.therobotreport.com/qnx-brings-hands-on-demonstrations-new-research-2026-robotics-summit/ *(search result)* | Shows that QNX positions itself as a "deterministic foundation" for robotics | No public open-source QNX AMR safety-supervisor reference found |

## Hackathon field
- The Devpost gallery returns 403 to automated fetches and is normally hidden until judging, so **overlap is unknown**.
- Known entries from Discussions (see the shared research notes): QNX Trace Studio, qnx-mcp, CAN FD in QEMU, F Prime port, open62541/libmodbus ports, **Pathfuzz (resmgr fuzzing)**, a **service-readiness / fault-injection dev tool**, a C++ AI gateway port, and Raspberry Pi entries. Past QNX student hackathons featured Pi robotics builds, so **expect other robotics entries**.
- The nearest overlap risk is the "fault-injection dev tool" entry, which is in the Developer Tooling category. We stand apart by being an **application-level, domain-specific product** in Robotics & Medical.

## Originality claim (honest)
We do not claim a new safety concept. The contribution is:
1. A **QNX-native reference architecture** where the sensor boundary is a resource manager, decisions are synchronous `MsgSend`/`MsgReply`, and supervision uses process isolation plus restart.
2. A **safety-aware recovery interlock**: restart → re-validation of N good frames → operator ACK, with a restart budget and lockout.
3. **Explainable decisions**: every tick carries a reason code, recorded on QNX and replayable.
4. An **advisory-only local LLM** that narrates incidents from the recorded log and is physically unable to command motion (separate host process, no write path).
