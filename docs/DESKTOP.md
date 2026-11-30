# gmatch Desktop (.exe) — architecture, storage, failure paths

Audience: whoever has to debug a user's install. Everything here is derived
from the code in `apps/desktop/electron/` and `apps/desktop/src/`; when a
behavior changes, update this file in the same commit.

## What the exe is

A single-file **portable** Electron app (electron-builder, `package.json`
`build:` block). No installer, no registry footprint: run it from anywhere.
First double-click can run twice (portable extraction); `requestSingleInstanceLock`
(`electron/main.cjs`) makes the second launch focus the first window instead of
spawning a second bundled server.

Two topologies, chosen once per launch in Settings → Server
(`electron/server-mode.cjs`, persisted in `userData/server-mode.json`):

- **host (default):** spawns the bundled server (bun sidecar on `:8790`,
  `electron/apiSidecar.cjs`); one world per host, LAN addresses shown for
  friends. No cloud account, no telemetry, no REQUIRED hosted service — the
  machine you are sitting at IS the node (the blind rendezvous below is a
  default, optional meeting point, not a dependency for running the world).
- **client (opt-in):** talks to someone else's node (a friend's machine, or any
  `http(s)://host[:port]` you were given). There is no hosted data default: the
  node a client is connected to is the directory and the sealed-mail relay for
  its clients, so a packaged build with no stored mode starts its own node
  instead of dialing a host that cannot hold a world. The separate, hosted
  rendezvous (sealed mail + public directory only) IS on by default — see below.
- **Worlds are per-server local caches (SPEC §12c).** Host mode is the single
  `official` world at the legacy `userData` root; a client switch records a
  `worldId` (`w_<hash>` of the node address) so the renderer namespaces cached
  SOCIAL data per world (feed snapshot, operation log, roster, chat seen) while
  identity, the idle save and the content-addressed media vault stay global.
- **A stored client pointer is resolved, never assumed.** Two shapes, two rules,
  because provenance and reachability answer different questions. A pointer
  written by an **older app** carries no `v` stamp and is **not dialed at all**:
  it is written `{ "paused": true, "pausedReason": "legacy" }`, keeping the
  address for a one-click Reconnect. An old deployment can still answer
  `/api/health` and still not be this install's world — evidence from the field,
  where exactly that left a user in an empty world while their own posts sat in
  local sqlite. A pointer **this app** wrote (`v: 2`) is health-checked once per
  launch (2.5 s bound, resolver-proof): an answer keeps it as the destination, a
  silent one is paused with `pausedReason: "unreachable"`. Either way the launch
  runs the bundled node and `server:state` carries `pausedUrl`/`pausedReason`,
  so Settings → Server explains which of the two happened and offers Reconnect /
  Forget it. No hostname list exists; nothing is deleted.

## Running with no hosted world (2026-10-24, host-free since 2026-11-26; rendezvous default 2026-11-27)

There is no hosted full node, so the app is self-sufficient: **host mode is the
default** and the bundled node is the world. That node also serves the signed
node directory and the sealed-mail relay for its clients, and gossips them
onward. Separately, the default shared rendezvous IS on: `getCentralApiUrl()`
(`src/utils/central.ts:23,48-64`) returns the deployed Worker
`https://gmatch-rendezvous.mcos-mateus.workers.dev`, one free Cloudflare Worker
backed by ONE SQLite Durable Object (no KV) that holds only sealed ciphertext
and self-declared directory metadata — never a profile, post, like or media
byte. `gmatch.central.url` / `VITE_CENTRAL_URL` point at another hub (a node you
run); `none`/`off`/`0` opts out. Nothing else in the client resolves to a hosted
address — the API base falls back to `http://127.0.0.1:8790`, a stored node is
kept only while it answers (the launch probe above; the renderer also drops a
stored base that fails its own `/api/health` probe), and the server directory is
also read from the node you are on.

What the local node gives you, with no third party involved:

| feature | where it lives now |
|---|---|
| feed, comments, likes, profiles, inbox | the local node's SQLite + blobs |
| media bytes | the Electron vault + IndexedDB (never uploaded) |
| DMs | sealed envelopes through the node's blind courier (`/api/mail`) |
| group chat, watch parties, groups, idle game | the local node's routes |
| posts/likes/comments between peers | signed operations, replicated peer-to-peer |

**Reaching a friend over the internet.** Your node must be reachable, or
yours and your friend's must be reachable from each other:

1. Settings → Server → *host* (the default) and note the LAN address the tab
   shows.
2. Make that port reachable from the internet: a port forward on the router,
   or a mesh/tunnel (Tailscale, Cloudflare Tunnel, a reverse proxy on a VPS you
   already have).
3. Put the PUBLIC address in the node's advertised address (Settings → Server
   → the server's address) and use *Copy share code* — the code carries the
   address, so your friend joins your node by pasting it.
4. Your friend's client then talks to your node as its courier and rendezvous:
   the sealed messages pass through it (it cannot read them) and the media and
   the signed operations travel **directly** between the two apps over WebRTC.

**Updates from a release and from peers.** The public feed is the project's
**GitHub Release**, whose asset carries a `digest` (`sha256:<hex>`) and a size.
A node can also serve `/release.json` and `/releases/<file>` from
`userData/releases`: `npm run dist` ends with `stage:release`, which copies the
built exe there and writes the manifest (version + sha256 + size), so the
builder's own node serves the new build to its peers. The updater asks every
feed in parallel — the node this install is connected to and the GitHub Release
(skipped when it does not answer). The sha256 in the manifest is what makes it
safe: the updater verifies it and discards a mismatch. A plain-http feed is
accepted only for a host on the user's own network (loopback or a private LAN
address).

**The honest limits.** Two nodes that are both unreachable from the public
internet cannot meet — that is NAT, not architecture, and no client-side code
fixes it. STUN covers most home connections; a symmetric NAT needs a reachable
node or a TURN relay. And when the direct WebRTC channel is blocked, the
swarm falls back to the node's WebSocket relay: the media still arrives, and
it stays sealed end to end — swarm-v1 wraps each chunk with a per-transfer DEK
sealed to the fetcher's ephemeral key, so the node relays ciphertext it cannot
open or alter (§10d). What the relay sees is metadata (who wants which object
id), not media. The direct path still wins on latency and reveals less. When
neither the GitHub
Release nor the connected node answers, the updater says "no host answered"
rather than pretend the app is current, and the artifact can still be copied
by hand.

## Boot flow (`electron/main.cjs`)

`main.cjs` is the composition root: it owns startup, the window and the
lifecycle, and registers the IPC handlers from `electron/ipc/*.cjs`, one module
per capability with its dependencies injected (`secure`, `cache`, `vault`,
`window`, `server`, `notify`, `app`, `booru`, `update`,
`domination-media`). A handler group is read in one file instead of inside a
2k-line orchestrator; `node --check` + `eslint electron` cover them (there is no
tsc for `.cjs`).

**Bounded runtime:** `main.cjs` caps the renderer heap at 256MB. The Goon Panel
renders without the old blurred cover and videos do not autoplay. GPU
acceleration stays ON: forcing software composition stalled the UI. Normal API
calls time out in 8s with one short retry (media exempt); pollers are deliberate
(lobby 5/8/12s, heartbeat 20s) because a retry storm freezes the renderer more
than any GPU process ever did.

**Media never eats the connection pool:** a signed `/api/objects/:id` stream
keeps the 120s budget, but `useObjectImage` runs at most 3 at once
(`MAX_CONCURRENT_OBJECT_FETCHES`). Chromium opens 6 connections per host, so an
unbounded start-them-all (a profile grid) left every other call — feed, lobby,
notifications, DELETE — queued behind media and dying at 8s. The budget is the
whole reason "nothing loads / nothing deletes" disappeared. Profile grid tiles
also load lazily (`IntersectionObserver`, 400px): only the avatar is eager.
`deletePostOnServer` reports `failed` (and keeps the tile) when a row the node
serves cannot be confirmed deleted, so a post never vanishes and reappears.

The local Bun API sidecar is supervised (`electron/sidecarSupervision.cjs`): a
crash or a failed health probe restarts it with capped exponential backoff, and
the attempt budget resets after ANY healthy answer — so a sidecar that died
while the app sat idle is brought back instead of leaving the profile empty. It
debounces failed probes (3 in a row), serialises/generation-tags them (a slow
reply from before a recovery cannot seed a new streak), and a recovery CANCELS
a restart already waiting in backoff. Before spawning it stops the old child
and waits for :8790 to actually close, so two Bun processes never fight over
the port. The app's default port is **8790**: `apiSidecar.cjs` defaults
`GMATCH_API_PORT` to 8790 and passes it to the Bun sidecar as `PORT`. The
`parseInt(process.env.PORT || '8080', 10)` at `apps/api/src/serve.ts:241` is only
the fallback for running `bun run src/serve.ts` bare — it is not the app's port.

Launch (`electron/apiSidecar.cjs`) arbitrates with an exclusive `api-lease.json`
in userData: the loser of a simultaneous start waits for the winner's node
instead of spawning into EADDRINUSE. A healthy sidecar left by a previous launch
is adopted only when it echoes this install's `instance_id` in `/api/health`
(derived from the storage key and passed as `GMATCH_INSTANCE_ID`) — a foreign
node on :8790 is never adopted, and an occupied port with no health answer is
waited on, never raced. `apps/api/src/serve.ts` binds the listener BEFORE any
SQLite work, so a duplicate launch loses at bind time without running
`ensureSchema`/`VACUUM` against another node's database. Stored server pointers
are defence-in-depth too: `server-mode.cjs` reads an unstamped client pointer as
paused (host locally) even before boot revalidation, and its probe writes are
compare-and-swap so a choice changed while the health check was in flight is
never clobbered.

The `booru` group also exposes `booru:timings` (read-only feed search metrics
from `electron/feedMetrics.cjs`). Its fetch path may include an optional
**mediaq** content provider (`electron/providers/mediaq.cjs`) at
`GMATCH_MEDIAQ_URL` (default `http://127.0.0.1:8765`); it auto-probes and is
silently skipped when absent, so a build with no mediaq behaves as before (local
sources only).

**mediaq setup suite (one-shot).** A first-run modal
(`src/components/mediaq/`) offers to install mediaq once.
`electron/mediaqInstaller.cjs` downloads `uv` (a single binary from Astral) and
runs `uv tool install --python 3.12 mediaq`, which pulls a managed CPython — so
Python is never bundled and nothing is installed system-wide.
`electron/mediaqSidecar.cjs` then runs the server on 127.0.0.1:8765 and stops it
on quit. The `mediaq` IPC group (`mediaq:status` / `mediaq:install` /
`mediaq:start`, with `mediaq:progress` events) drives the suite. A skipped or
failed install is a no-op for the feed.

1. `requestSingleInstanceLock` — duplicate launches exit after focusing.
2. `migrateUserData()` — one-shot move from the legacy `@goongrid` profile.
3. `mainLog()` + `uncaughtException`/`unhandledRejection` handlers — a fatal
   shows a native dialog AND writes `%APPDATA%\gmatch\main.log`.
4. Blocklist load — `userData/blocklist.json` (user-edited, Settings →
   Blocklist) overrides the packaged `shared/blocklist.json` (SPEC §8).
5. `initSecureKV()` (DPAPI) + `log:renderer` IPC — renderer `logger.error`
   calls ride the preload bridge into main.log.
6. `server-mode` decision; host mode spawns the sidecar with `ADMIN_PIN`
   (see below), `STORAGE_ENCRYPTION_KEY`, sqlite + blob paths.
7. Window: 1440x900 default, or the last bounds that still fit a screen
   (`userData/window-bounds.json`, validated by `window-bounds-core.cjs`).
8. Updater scheduled (packaged only).

## Where things live

All under `%APPDATA%\gmatch\` (`app.getPath('userData')`; also reachable via
Help → Troubleshooting → Open log folder):

| File | What | Notes |
|---|---|---|
| `main.log` (+`.1`) | main + renderer errors | rotates at ~1MB, one generation |
| `window-bounds.json` | last size/position | rejected if off-screen |
| `server-mode.json` | host/client + friend URL (+ optional `worldId` for a client world) | env `gmatch_SERVER_URL` overrides |
| `blocklist.json` | user blocklist | overrides packaged default |
| `admin-pin.txt` | host-mode admin PIN | 8 hex, minted per install |
| `storage.key` | 64-hex blob/PM encryption key | losing it = losing the local world |
| `orbit.sqlite`, `blobs/` | the host-mode world | server-managed |
| `media-vault/` | saved keepsake bytes + `manifest.json` | AES-256-GCM when `storage.key` exists; content-addressed |
| `secure-*.json` | DPAPI-encrypted KV | identity keys etc. |

Feed images are served from the main-process cache over the `gmcache://`
protocol (`imageCache.cjs`) into `diskImageCache.cjs`: bytes are **encrypted on
disk** (AES-256-GCM, `userData/imgcache/*.enc`, 300 MB LRU-by-last-use), not
held in RAM as this doc previously claimed. Nothing sensitive is stored
unencrypted — but bytes *do* survive a shutdown and are re-used next launch.

Saved keepsakes use a second store, `media-vault/` (`electron/vault.cjs`):
`manifest.json` maps a store key (source url / `local://<hash>`) to an on-disk
file, plus mime, bytes, atime, pins and the content hash when it is known. The
vault is content-addressed (`sha256(bytes)`, the renderer's `localRef`), so
re-pinning identical content reuses the file, and the renderer reads it back
over the loopback vault server (`vaultServer.cjs` → `/f/<file>`, Range-capable)
or the privileged `vault://` scheme.

Two edges matter when debugging a user's "my keepsake is gone":

- **Legacy rows** predate the recorded content hash: they are keyed by source
  url and named `sha256(url).<ext>` on disk, so `vault://f/<localRef>` used to
  resolve nothing even though the bytes were there. `vault.get()` now backfills
  on the first hash miss — it reads each hash-less row once (decrypting if
  `enc`), binds `hash`, and persists the manifest — so the cost is paid once per
  file, not per launch. Bytes that cannot be read or decrypted are skipped by
  the backfill and reported by `vault.probe()` (below).
- **`vault.probe(ref)`** (the `vault:get` IPC) distinguishes
  `{ state: 'local' }` / `{ state: 'absent' }` / `{ state: 'unreadable', reason }`
  (`missing-file` | `decrypt` | `read` | `ipc`) and never drops a row on a
  transient read failure. `vault.get()` still exists for internal callers.
- **Object-id lookup** (`entryFor`): manifest keys are the URL that served the
  bytes, so a post row that survives a world move (it knows only its
  `/api/objects/<id>`) now matches any stored key ending in that id. The feed
  probes this before asking the node (which stores no media) or a peer.
- **Terminal miss:** when the vault has no bytes, the path is a P2P descriptor
  and the bounded swarm ask times out, the tile reports a miss instead of
  "waiting for poster" forever. The row itself stays on the timeline (author,
  caption, counts are real even when the bytes are not on this device); only the
  media frame says "No preview". Nothing is deleted or fabricated.

## Failure paths (what the user sees when each layer breaks)

- **Renderer component throws:** ErrorBoundary → "This screen hit an error."
  with a Reload button; the stack lands in main.log.
- **Unhandled renderer error/rejection:** `src/main.tsx` listeners → main.log.
- **Main-process fatal:** native dialog + main.log; never a silent zombie.
- **Bundled server fails at boot:** dialog pointing at Settings → Server.
- **Bundled server dies later:** one automatic restart (main.log
  `sidecar restarted ok`); a second death shows a dialog.
- **Central node unreachable:** every fetch resolves to an honest HTTP 503
  (`src/utils/api.ts` `offlineErrorResponse`); UI shows offline chrome, never
  fabricated data.
- **Server switch saved:** "Saved. Restart now to switch servers." — the app
  never force-quits the user.
- **Keepsake bytes present but unreadable:** the viewer shows "Local media could
  not be read (reason)" — never "Media unavailable locally", which is reserved
  for a completed lookup that found nothing. Source url drift is not a failure:
  the vault is re-queried by content ref (`sha256(bytes)`) first.
- **Update:** see below.

## Self-update (`electron/updater.cjs`, `updater-core.cjs`)

Feed: the project's GitHub Release
(`https://api.github.com/repos/9matesu/gmatch/releases/latest`), plus the
manifest of the node this
install talks to when that node serves one. Both are asked on every check; the
winner is the highest version among the hosts that answered. The manifest
carries the absolute `downloadUrl` (the GitHub Release asset) plus the
sha256/size of those exact bytes, and the updater verifies both before the
swap. A host that is asleep, **stuck** or down is skipped (8 s budget each)
instead of blocking the check, and a stale host cannot hide a newer release.
There is no second public deployment to keep alive.

Check on boot + every 24h. Auto-downloads the new portable exe with a
progress percent, **verifies SHA-256 and the published size** (an
unpublished digest is shown honestly as unverified and is never installed),
then Settings → Update's "Install & Restart" hands a **hidden** cmd.exe a
retry-move script, quits, and the script swaps the file and relaunches.
Downgrade/bad-asset releases are rejected by `planCheck` (`updater-core.cjs`).

The cmd runs `windowsHide` **without** `detached`: a detached cmd has no
console, so every console exe the batch calls (the retry `ping`) allocates its
own visible window — the "reappearing command prompts" report. The batch
retries the move with a 3s/6s/10s backoff (30 tries, ~3 min) and, if it still
cannot replace the file, relaunches the OLD exe so no failure path ends with a
closed app.

**Verifying the swap on a real machine:** `node electron/updater-swap.e2e.cjs`
(Windows only) is the end-to-end check — it proves the A/B difference
(`windowsHide` without `detached` shows no console window; `detached` shows
one), then runs the real updater against a local feed with the installed file
locked (the antivirus-scan case) and asserts that the file is replaced, that
the batch needed a retry, and that **no console window appeared**. The
scripted checks live in `electron/updater-core.test.cjs` and
`electron/updater.test.cjs`.

**Hosting the artifact:** the site tree carries ONLY the current release exe
(`site/releases/gMatch-<version>-portable.exe`); older versions live in their
GitHub Releases. A tree with every historical exe (1 GB+) is a build-context
problem for the host, not a convenience. `site/release.json` is generated from
the bytes that are actually served, so the published hash is never hand-typed.

## Admin console in the exe

Host-mode installs keep only a salted scrypt hash in `userData/admin-pin.hash`
(`electron/admin-pin.cjs`); `apiSidecar.cjs` injects it as `ADMIN_PIN_HASH`, so
no plaintext PIN is written to disk or shown in the renderer. The first
identity this install loads owns the node (`userData/admin-owner.json`, also
read live by `/verify-pin`); only that identity gets the Admin button, and
Settings → Account & Security shows a status badge. Trust argument: whoever
can read `userData` already owns the sqlite, so the PIN keeps casual LAN
visitors out, not the disk owner.

## Troubleshooting quick table

| Symptom | Check |
|---|---|
| Double-click does nothing | `%APPDATA%\gmatch\main.log` (migration/boot failure) |
| Feed images dead / OFFLINE badge | idle grid shows source health; sources are public boorus, outages are normal |
| Friends cannot join | host mode + same LAN/VPN; Settings → Server shows the shareable addresses |
| Switched server, nothing changed | Settings → Server → Restart now |
| Locked out of admin console | Settings → Server (host mode) shows the passcode |
| Friend node code rejected | the code is ONE line starting `gmatch://node/`; re-copy via Servers -> Share. Joining needs the same LAN (or a port-forwarded host) |
| Server missing from the directory | host mode must be running (the heartbeat lists it while online); rows expire after 24h of silence |
| Update says "sha256 mismatch" | network middlebox; retry, or grab the .exe from the releases link |

## Release checklist

1. `apps/desktop/package.json`: bump `version`.
2. `npm run lint && npm run typecheck && npm run test` (0 errors, green).
3. `node electron/*.test.cjs` battery (admin-pin, customFolders, imageCache,
   secureStore, mainlog, window-bounds, booru-sources, server-mode,
   apiSidecar). `imageCacheMemory` was
   removed with the RAM cache it covered — the disk cache is exercised by
   `imageCache.test.cjs` plus the vitest suites. `apiSidecar.test.cjs` exists
   because two undefined identifiers in that file meant **every packaged
   host-mode launch threw before spawning the node** (empty world over an intact
   database); it asserts the spawn actually happens and that dev still lets
   `apps/api/.env.local` own `ADMIN_PIN`. `no-undef` is an eslint **error** for
   `electron/**`/`scripts/**` for the same reason.
4. `cd apps/desktop && npm run dist` → `release/gmatch-<version>-portable.exe`.
5. Smoke the artifact: single-instance, log writes, server switch panel,
   window bounds restore, update check.
6. Publish hashes/version where the site's release block expects them
   (single-source blocklist build notes, commit 282a348 pattern), then tag
   `v<version>` — `.github/workflows/release.yml` gates on lint/typecheck/
   tests and mirrors the exe to the GitHub release.
