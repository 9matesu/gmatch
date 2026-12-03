# gmatch — Babecock Idle

Adults-only (18+) desktop app: an Electron + React shell (feed, duels, chat,
P2P, hacks, moderation) wrapping the **Babecock · Idle** clicker game. Read
`docs/SPEC.md` (product + merge plan) and `docs/ARCHITECTURE-P2P.md` before
large changes; `docs/DESKTOP.md` covers the exe's runtime internals.

> **18+ / SAFETY (non-negotiable):** the app gates on an age screen at first
> launch. The desktop client MUST apply the blocklist (docs/SPEC.md §8) rejecting
> any tag suggesting minors or prohibited content, and must only request
> `rating:explicit`/adult pools. Enforcement is client-side only — the API stores
> tags verbatim and never hard-blocks them. No telemetry, no uploads; images are
> fetched read-only from public booru APIs.
>
> Blocklist single source of truth is `shared/blocklist.json`; the rule is one
> implementation (`packages/shared/src/blocklist.ts` — `normalizeTagText` +
> `hitsAtTokenStart`), with a CommonJS mirror for the main process
> (`apps/desktop/electron/blocklistRule.cjs`) pinned against it by a parity
> test (`apps/desktop/src/game/blocklistParity.test.ts`).

## Model routing (mandatory)

Every dispatched worker, reviewer or doc task runs on a **mixture of free
models** — never one shared model, which throttles and stalls a whole wave.
Pick the best model **per job** (CODING vs UI/vision vs REVIEW vs DOCS) and
spread parallel agents across providers (`kilo`, `crowllm`, `tokenharbor`,
`anymodel`, `9router`). The full matrix, alternates and stall/recovery rules
live in `docs/MODEL-ROUTING.md`; pass `--model <id>` to
`orca orchestration worker-start` and `model` to every subagent call. Use
`opencode/hy4-flash-free` (HY4 OpenCode) for EVERY dispatched worker, reviewer
and subagent. When a model rate-limits or shows no heartbeat for ~5 min,
wait 3–5 min and resume that task on the next alternate.

## Layout (npm workspaces — there is no root `src/`)

- `apps/desktop/src/` — renderer (Vite + React 19 + Tailwind 4). Import via `@/` → `apps/desktop/src`.
- `apps/desktop/electron/` — main + preload, **CommonJS `.cjs`** (package is `type: module`, so keep `require`).
- `apps/api/` — Hono + SQLite on Bun (`bun run src/serve.ts`); packaged as a local sidecar on `:8790`.
- `packages/{crypto,protocol,shared}` — vendored `@orbit/*` libraries, consumed through TS path aliases in `apps/desktop/tsconfig.json` (no build step).
- `shared/{blocklist,sources}.json` — imported by main + vite config and shipped via electron-builder `extraResources`.

## Commands

Root commands fan out with `--workspaces --if-present`.

- `npm install` · `npm run lint` · `npm run typecheck` · `npm run test` — full gate, all workspaces. **Lint gate = 0 errors** (warnings allowed); `packages/*` have no lint script.
- `npm run build` — vite build of `apps/desktop` only.
- `npm run electron` — desktop app; `npm run dev` — browser dev.
- Single desktop test (from `apps/desktop`): `npx vitest run src/services/vault.test.ts`. Even one file takes ~1 min to start (setup + jsdom env) — not a hang.
- Single API test: `npm test -w @orbit/api -- src/routes/<file>.test.ts`.
- **Electron main tests have no vitest/npm runner.** Each `apps/desktop/electron/*.test.cjs` is a standalone node script: `cd apps/desktop && node electron/vault.test.cjs`. They are invisible to `npm run test`.
- E2E: `cd apps/desktop && NODE_ENV=test npx playwright test` — boots vite on `:5273` plus a hermetic Bun sidecar on `:8791` with a fresh DB under `I:/tmp/gmatch-e2e` (Windows paths are pinned in `playwright.config.ts`; workers=1 because every spec drives one node).
- Release exe: `cd apps/desktop && npm run dist` (icon → stage api → vite build → electron-builder portable).

## Testing quirks

- Desktop vitest runs `environment: 'node'`; component tests opt into jsdom per file with `// @vitest-environment jsdom` on line 1.
- Desktop vitest only includes `src/**/*.test.{ts,tsx}` — nothing under `electron/`.
- `apps/desktop/vitest.config.ts` pins `NODE_ENV=test` deliberately: a shell exporting `NODE_ENV=production` would otherwise ship React's production build and break `React.act`.
- `tsc` covers `src/**` + `vite.config.ts` only. `electron/*.cjs` are guarded by eslint + their node tests, not typecheck.

## Runtime wiring worth knowing

- The renderer never calls booru APIs directly: the idle feed fetches in the
  main process over IPC (one client, `apps/desktop/src/services/booru.ts`); the
  social feed carries peer uploads over the swarm, never from a booru. Any
  fetch failure must fall back to offline SVG placeholders (SPEC §6), never
  crash or fabricate.
- `npm run dev` boots a local Bun sidecar and talks to it only (`vite.config.ts`); there is no remote dev mode. Since gmatch 2.0 there is **no hosted WORLD**: the site is a static release page and every install's own node holds its world; that node is also a directory + sealed-mail relay for its clients. The **default rendezvous is on**: `getCentralApiUrl()` (`apps/desktop/src/utils/central.ts:23,48-64`) returns the deployed Worker `https://gmatch-rendezvous.mcos-mateus.workers.dev` — one free Cloudflare Worker backed by ONE SQLite Durable Object (no KV), holding only sealed ciphertext and self-declared directory metadata. `gmatch.central.url` / `VITE_CENTRAL_URL` point at another hub; `none`/`off`/`0` opts out. A pointer to the retired `*.gmatch.pages.dev` courier is dropped, never dialed.
- Two separate economies, never bridged (SPEC §2): idle `pts` live only in the localStorage save (`gmatch.save.v1`); server `g$` is the authoritative `EconomyService` ledger.
- Single 18+ gate is the shell's `AgeGateModal` (mirrored into the idle store); don't add a second one.

## UI rules (mandatory)

- **ZERO manual setup. Ever.** The user is assumed non-technical. NEVER require
  joining by code, pasting a URL, editing config, or any "advanced" step. All
  connection, discovery and repair must be automatic and seamless. If a feature
  cannot work without a manual step, it is not done — move the state to a
  reachable relay instead. This is a hard product rule, not a preference.
- **Never add micro-copy, anywhere.** Micro-copy means any explanatory secondary
  text below `TYPE.sub`: helper sentences, "take your time" lines, captions that
  restate a control, or "click to…" hints. Do not write it in new code; do not
  reintroduce it when editing old code. Use a short label at `TYPE.sub` or above,
  or a `MONO` counter. If a control needs a longer explanation, put it in an
  `aria-label`/`title` for accessibility, not as visible helper text. When you
  find existing micro-copy, DELETE it — do not restyle it.
- The clicker's image-first contract is `docs/CLICKER-REPLAN.md` rev 3. The
  picture is the focus: it is NOT a card, it is never cropped or made to expand
  on load, and fullscreen is an explicit optional icon action. Random card drops
  are separate from the picture and are free; the player can Accept, Edit or
  Decline. No new currency, no hidden odds (show the drop rate).
- **No emoji, ever.** Use ONE icon set already in the repo (`@phosphor-icons/react`
  or `lucide-react`, never both on one surface), `currentColor`, no gradients and
  no glow-as-affordance. Compact visual buttons keep a 44px invisible hit box.
- **No broken images, ever.** Resolve media in this order: encrypted vault /
  IndexedDB / `gmcache://` first; if there are no local bytes but there is a
  provider link, fetch it as the LAST layer and persist the bytes into the vault.
  If neither yields bytes, DELETE the row — never show a broken `<img>`, an
  infinite spinner, or a hotlinked dead URL. This is a product directive, not a
  suggestion.
- **Navigation is never trapped.** Browser Back/Forward must work on every page,
  including `#/grid`; every overlay closes on Escape (and backdrop where it
  applies) and returns focus to its trigger. Only a real modal may trap focus,
  and only while it is open.

## Dev procedure (mandatory)

1. Read this file + `docs/SPEC.md` before touching code.
2. branch → TDD (economy logic first, tests next to the code) → `npm run lint` (0 err) → `npm run test` (green) → `npm run build` → merge.
3. DRY, small injectable units. No clever monoliths, no fabricated data.
4. Behavior changes update the doc that describes them (`docs/SPEC.md`, `docs/DESKTOP.md`) in the same commit.
5. Release: bump the version in `apps/desktop/package.json`, run the full gate, `npm run dist`, then tag `v*` — `.github/workflows/release.yml` re-runs lint/typecheck/test on the tag. The website deploy is part of "done", not an optional extra: the tag job ships the exe, publishes the GitHub Release, derives `site/release.json` and deploys Pages **only** when the repo has `CLOUDFLARE_API_TOKEN`. That secret is currently absent, so the Pages step is skipped — immediately deploy from this machine with `cd site && node deploy-pages.mjs` (local Wrangler login is available) and verify `https://gmatch.pages.dev/release.json` reports the new version. Never finish a release with the site still on the previous version.
