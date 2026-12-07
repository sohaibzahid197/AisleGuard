# AisleGuard requirements overview

The details are in:
- [functional_requirements.md](functional_requirements.md)
- [non_functional_requirements.md](non_functional_requirements.md)
- [safety_requirements.md](safety_requirements.md)
- [acceptance_criteria.md](acceptance_criteria.md)
- [risk_register.md](risk_register.md)

## Scope tiers
### Mandatory (M): must ship by 14 Dec
- M1 `ag_sensord` QNX resource manager at `/dev/robot_sensors` (read, write, devctl)
- M2 `ag_safetyd` deterministic controller: validation, envelope, state machine, `name_attach` service
- M3 `ag_supervisor`: spawns and monitors sensord and safetyd, controlled restart, budget and lockout
- M4 `ag_bridge`: the QNX↔Mac TCP link
- M5 Mac plant simulator: 2D warehouse, robot kinematics, ray-cast LiDAR, encoders, obstacles
- M6 Command Center dashboard: live map, state, sensors, envelope, authorisation, fault panel, alerts, supervisor, recovery, timeline
- M7 Fault injection for scenarios T1 to T14
- M8 Incident log recorded on QNX + replay in the dashboard
- M9 Automated tests: unit tests on QNX, integration and scenario tests, reports
- M10 Docs, licence, build/run, QNX technology mapping, demo video

### Optional (O): only after all M items pass
- O1 Local AI incident analyst (Ollama `llama3.2`, already installed), with a deterministic fallback summary that is always available
- O2 secpol policy restricting writes to `/dev/robot_sensors`
- O3 Codelab: "Your first QNX 8.0 resource manager on an Apple Silicon Mac" (Best Codelab bonus)

### Future (F): written up only, not built
Multiple robots, ROS 2 bridge, real LiDAR driver via the QNX DDK, aarch64/Raspberry Pi target, QNX OS for Safety path.

### Excluded (X)
3D rendering, path planning beyond scripted waypoints, cloud services, paid APIs, real hardware, certification claims, and any QNX performance benchmark.
