# Model routing (mandatory)

Every dispatched worker, reviewer or doc task MUST run on a **mixture of free
models**, never one shared model. A single model is rate-limited within a few
concurrent agents, which stalls work silently. Pick the best model **per job**
and rotate providers so no two busy agents share one model.

## The mixture

> **Verified 2026-11-27:** `crowllm` needs paid credit for most models
> (`Add credits to continue`), and `kilo` models WITHOUT a `:free` suffix are
> paid (`kilo/deepseek/deepseek-v4.1-flash-1017-fast` returned *add credits*).
> Use only the lanes in the table below.

| Job | Model (all jobs) |
|---|---|
| CODING / UI / VISION / REVIEW / DOCS / FALLBACK | `opencode/hy4-flash-free` (HY4 OpenCode) |

Use **`opencode/hy4-flash-free`** (HY4 OpenCode) for **every** dispatched worker,
reviewer and subagent. Run parallel work on HY4 OpenCode.

## Rules

1. **One model, one job, one provider per wave.** When launching N parallel
   workers, give each a DIFFERENT row/alternate so requests spread across
   `kilo`, `crowllm`, `tokenharbor`, `anymodel` and `9router`.
2. **Best fit first.** Coding → ERNIE/DeepSeek/Qwen. Visual or screenshot work
   → a vision model (GLM-4.6v, Nemotron Super VL, Omni Flash). Prose → GLM-5.3
   Flash or DeepSeek. Reviews → ERNIE / GLM thinking / Grok.
3. **Detect a stall.** No heartbeat and no file write for ~5 minutes, or a
   visible `Rate limit exceeded`, means that model is throttled. Wait **3–5
   minutes**, then relaunch the SAME task on the next alternate for its job
   (never the same model immediately).
4. **Never block a wave on one model.** If the primary is cold, launch on
   Alternate 1 immediately; a wave runs on mixed models, not one queue.
5. **Subagents too.** Every `subagent` call passes `opencode/hy4-flash-free`
   explicitly. Do not use other models for dispatch.
6. **Report the model in the receipt.** `worker_done` and dispatch specs name
   the model that ran, so a throttle is attributable.

## How it is applied

- Orchestrated workers: `orca orchestration worker-start ... --agent opencode
  --model <id>` (the `--model` flag; `\-\-worktree current` is required for an
  OpenCode model id).
- Subagents: the `model` argument of the subagent call.
- Default for every dispatch: `opencode/hy4-flash-free` (HY4 OpenCode).
