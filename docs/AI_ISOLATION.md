# AI isolation

The optional incident analyst (`host/backend/src/ai.ts`) uses a **local** Ollama model (`llama3.2`,
default `http://127.0.0.1:11434`). It is advisory only and **cannot influence the robot**.

## What it does

- `GET /api/ai` reports whether Ollama is reachable and the model is installed.
- `POST /api/incidents/:id/explain` sends one recorded incident (deterministic summary + up to 60
  compact QNX events) with a fixed prompt and returns at most 4000 characters of text.
- The response is labelled `advisory: true`, *"Advisory, AI-generated, cannot control the robot"*.
- The prompt states that the model only explains recorded events and must not authorise motion,
  change thresholds, recommend bypassing safety functions or claim certification.
- A deterministic, template-based summary (`summarize()` in `incidents.ts`) is always available
  without AI.

## Why it cannot control anything

| Property | Enforcement | Test |
|---|---|---|
| `ai.ts` imports only `./incidents.ts` (no link, protocol builders, app state, actions, `node:net`, `child_process`) | module structure | H20 |
| `incidents.ts` imports no control modules and no `cmd*` builders | module structure | H21 |
| `actions.ts`, `app.ts`, `link.ts` never reference `ai.ts` or `explainIncident` | module structure | H22 |
| The only call site of `explainIncident(` returns the result as an HTTP response | `http.ts` | H22 |
| Commands can only reach QNX through allowlisted actions; no action takes free text | `actions.ts` | H34, H35 |
| Even a reachable command cannot authorise motion: only `ag_safety` on QNX computes authorisation | QNX design | U-series |

The AI also has no QNX connection and runs nothing on QNX. AI failures (not installed, timeout after
90 s) return an error text and never block the UI.

## Residual risk

The model may produce wrong explanations. Output is text for a human reader and is labelled as a
hypothesis. If `AG_OLLAMA_URL` points to a non-local server, incident data leaves the machine.
