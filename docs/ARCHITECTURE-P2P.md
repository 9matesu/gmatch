# gmatch P2P / Swarm Architecture Specification

> **Status:** Authoritative (v1.5.0+)  
> **Core Principle:** Blind Courier Routing + Zero-Knowledge WebRTC Mesh + Local-First Swarm Seeding.

---

## 1. System Overview

Since 2026-10-24 there is **no central data deployment**: every packaged copy of
the app runs **its own node** (host mode is the default). Since 2026-11-07 the
hosted courier function and its D1 were removed and the release page is static.
Since 2026-11-27 a free, always-on, zero-knowledge rendezvous is back — one
Cloudflare Worker (`worker/`, `gmatch-rendezvous`) holding ONLY sealed envelope
ciphertext and bounded, self-declared directory metadata. It is the DEFAULT
rendezvous: `getCentralApiUrl()` (`utils/central.ts:23,48-64`) returns the
deployed `https://gmatch-rendezvous.mcos-mateus.workers.dev` unless
`gmatch.central.url` / `VITE_CENTRAL_URL` override it or `none`/`off`/`0` opt
out. Storage is ONE SQLite-backed Durable Object, NOT KV (a 60 s heartbeat
exhausts the free KV write budget). It exists because "the node each client is
connected to is the rendezvous" fails when no peer's node is reachable. Two
rendezvous now coexist: the hosted mailbox/directory (reachability) and each
node for its own clients (SPEC §12b). Neither is a world, never a data base.
Signed presence beacons AND signed social operations
are published to BOTH the node/mesh and public mailbox tokens on the hosted box,
so two installs on different nodes read one roster, see each other online, and
exchange verified posts/profile updates even with no shared node and no TURN.
Every operation is re-validated by the receiver's authorizer; the Worker only
moves base64 bytes it cannot read or authenticate. The hosted mailbox guarantees a meeting point for
sealed mail, presence and discovery — NOT a direct WebRTC channel: a
symmetric-NAT pair still needs an explicitly configured TURN or the node's
`SWARM_FRAME` relay as transport.

A packaged install runs a **full node**: it stores the world it serves
(profiles, posts, objects, presence) and is the directory, the mail relay and
the swarm rendezvous for its clients. The **courier** shape is the same code
with `SITE_SERVICES` set: blind and stateless, holding only
sealed envelopes and relayed swarm frames, with every other route 404 at the
edge. The two are one codebase with one env flag, not two deployments. The old
hosted courier is gone (since 2026-11-26) — the courier shape is a capability a
node can run. The only hosted origin the app assumes is the blind rendezvous
Worker above: it carries sealed mail and discovery metadata, never world data.

The courier role moved from "one central host" to "the node each client is
connected to":

```
        +-------------------------+            +-------------------------+
        |      Node A (you)       |            |      Node B (friend)    |
        |  bundled Bun, :8790     |            |  bundled Bun, :8790     |
        |  full node: world +    |            |  full node: world +    |
        |  relay for its clients|            |  relay for its clients|
        +-------------------------+            +-------------------------+
             ^          |                             ^          |
   sealed mail |        | presence beacon              |        | presence beacon
   (opaque)    |        | (signed, names the node)     |        |
                +------------ WebRTC mesh ----------------+
                (direct: media chunks, signed operations)
```

Two clients on the SAME node find each other through that node (it relays the
presence beacons and the swarm frames) and then talk **directly** over WebRTC.
Two clients on DIFFERENT nodes meet through the directory: a beacon names the
node a peer lives on, so the sealed envelope is dropped straight into that
node's mailbox — the node still cannot open it.

### Core Architecture Pillars

1. **Blind Courier Relay (`/api/mail/:token` & `/api/mail/ws`):**
   - The courier only handles sealed binary envelopes (`Envelope v2`) addressed by 64-hex BLAKE3 delivery tokens.
   - The courier learns nothing about the sender's identity, the message body, or the routing kind.
   - In COURIER mode it deliberately returns `404 Not Found` for the legacy central
     endpoints (`/api/users/online`, `/api/posts`, `/api/objects`, `/api/signal/*`);
     a FULL node serves them to signed clients.
   - A node whose WebSocket is unavailable (a relay behind a proxy that drops upgrades) offers the HTTP mailbox only, so `MailClient` polls that origin every 20 s instead of opening `/api/mail/ws`.

2. **Ephemeral Presence Discovery:**
   - Peers discover each other by broadcasting signed presence beacons to a shared public presence mailbox token (`sha256Hex('orbit-global-presence-v1')`).
   - The courier stores no roster database. Beacons have a 60-second TTL. Clients query the mailbox, or watch it via WebSocket on a node that offers one, maintaining an in-memory roster of currently active peers.

3. **Courier-Routed WebRTC Signaling:**
   - Peer connection setup (SDP Offers, SDP Answers, ICE Candidates) is routed via sealed 1-to-1 envelopes over the blind courier (`/api/mail/:token`).
   - Envelopes are encrypted using X25519 ECIES under the recipient's encryption public key. Even the signaling negotiation is completely zero-knowledge to the courier.

4. **WebRTC DataChannel Mesh & Chunked Swarm:**
   - Direct peer-to-peer data channels (`gmatch-mesh`) transmit social feeds, chats, and image/video media.
- Large media files are divided into 5 KiB chunks and distributed via `SWARM_WANT` and `SWARM_CHUNK` protocols.
- Every node that downloads or creates media persists it to local IndexedDB and acts as a seeder (`hydrateLocalObjects`).
- Swarm frames enforce chunk metadata/length bounds and a 64 MiB object ceiling. A fetched object is only reported as received after local persistence succeeds; session RAM caching alone is not durability evidence. Pending retry state is bounded and validates object IDs and SHA-256 hashes. Duplicate chunk re-delivery (relay/transport replay) is an idempotent no-op, never a fetch failure; every other malformed frame still aborts the transfer without storing bytes.

---

## 2. Presence & Discovery Protocol

### Global Presence Token

Peers derive the shared public presence mailbox token via a deterministic SHA-256 hash:

```typescript
const PRESENCE_TOKEN = sha256Hex('orbit-global-presence-v1')
```

### Presence Beacon Structure

Every 60 seconds (or immediately upon returning to foreground), an active peer generates and signs an announcement beacon:

```typescript
export interface PresenceBeacon {
  orbitId: string             // SHA-256 of Ed25519 public key
  publicKeyHex: string        // Ed25519 public key
  encryptionPubHex: string    // X25519 encryption public key
  displayName: string         // User's configured handle
  pfpUrl?: string             // Avatar URL or local object ID
  timestamp: number           // Current Unix epoch ms
  sig: string                 // Ed25519 signature over canonical beacon data
}
```

### Wire Transmission

The beacon is packed into an `announce` envelope and posted to the courier:

```http
PUT /api/mail/e5f3c1a... (PRESENCE_TOKEN)
Content-Type: application/json

{
  "env": {
    "v": 2,
    "kind": "announce",
    "to": "e5f3c1a...",
    "id": "e4a7b9c1d2e3f4a5",
    "sealed": "<base64 encoded inner beacon>",
    "exp": 1727180400000
  }
}
```

### Roster Compilation & Verification

Peers retrieve active beacons via `GET /api/mail/:PRESENCE_TOKEN` or listen in real-time via `wss://.../api/mail/ws`.
Upon receipt:
1. **Freshness Verification:** Drops any beacon where `Date.now() - beacon.timestamp > 120_000` ms (or in the future by > 30s).
2. **Signature Verification:** Verifies `beacon.sig` against `beacon.publicKeyHex`.
3. **Orbit ID Verification:** Ensures `sha256Hex(beacon.publicKeyHex) === beacon.orbitId`.
4. **Roster Synthesis:** Compiles the live peer list without any server-side database.

---

## 3. WebRTC Signaling Protocol

Legacy centralized signaling via `/api/signal/*` is deprecated on the blind courier. Signaling now occurs over E2E-encrypted mailboxes.

### Envelope Routing

1. Peer A determines Peer B's delivery token:
   $$\text{token} = \text{blake3}(\text{Peer B's Ed25519 Public Key})$$
2. Peer A seals the SDP Offer or ICE candidate using Peer B's X25519 `encryptionPubHex`:
   ```typescript
   seal1to1(payload, 'signal', senderKeys, recipientKeys, { to: token, exp: Date.now() + 60_000 })
   ```
3. Peer A sends the sealed envelope:
   ```http
   PUT /api/mail/<Peer B Token>
   ```
4. Peer B (watching its token on `/api/mail/ws`) receives the notification, fetches the envelope, decrypts the payload with its private X25519 key, and responds with an SDP Answer via Peer A's delivery token.

### Signaling Payload Formats

```typescript
type CourierSignalPayload =
  | {
      type: 'offer'
      sessionId: string
      fromOrbitId: string
      fromPubKeyHex: string
      fromEncPubHex: string
      sdp: RTCSessionDescriptionInit
    }
  | {
      type: 'answer'
      sessionId: string
      fromOrbitId: string
      fromPubKeyHex: string
      fromEncPubHex: string
      sdp: RTCSessionDescriptionInit
    }
  | {
      type: 'ice'
      sessionId: string
      fromOrbitId: string
      candidate: RTCIceCandidateInit
    }
```

### NAT Traversal & ICE Hygiene

- Peer connections configure STUN by default (`defaultIceConfig()`) — Google (`stun.l.google.com:19302`) primary with Cloudflare (`stun.cloudflare.com:3478`) fallback — plus an explicitly configured TURN from Settings/environment when present, which forces `iceTransportPolicy:'relay'`. No anonymous free TURN is bundled: the former public relay is globally 401/blackholed, so claiming one would be a fabrication.
- **Presence survives a hidden window.** The 60s heartbeat skips local swarm noise when the document is hidden, but still publishes the signed beacon to the node + hosted mailbox (TTL 90s). A full node also starts ONE bounded direct mesh attempt for a peer whose signed beacon names a different node; same-node peers keep the local relay.
- **Global IPv6 host candidates are signaled** (`2000::/3`); ULA/link-local/loopback stay hidden. IPv6-capable peers behind CGNAT connect directly with no relay. No free anonymous TURN is bundled (Cloudflare TURN needs a card); an explicit TURN from Settings/env remains the IPv4-only fallback.
- **Radmin VPN host candidates (`26.0.0.0/8`) are signaled**, so two peers on the same Radmin network connect directly; a validated direct channel over Radmin is labelled `VPN direct (Radmin)`. Other private/CGNAT literals stay hidden.
- Private LAN IP candidates are stripped/sanitized before dispatch over the courier (`sanitizeCandidate`) to prevent internal network leakage.
- **STUN is a short list, not one host (2026-11-28).** `STUN_SERVERS` is Google
  (`stun.l.google.com:19302`) primary + Cloudflare (`stun.cloudflare.com:3478`)
  fallback — both free, stateless, no account. A network that cannot resolve one
  still has the other, and host candidates (mDNS, global IPv6, Radmin) plus the
  node WS relay remain the fallback when no direct channel forms. The direct dial
  deadline is 30s so a slow IPv6/Radmin handshake is not declared relay early.
  TURN still appends: explicitly configured TURN (Settings/env) forces the
  relay-forced posture.

### Transport selection is explicit and bounded (2026-10-22)

The mesh does not "try WebRTC and hope". Every peer has a transport phase in a
component-scoped registry (`utils/transportState.ts`, wired in
`hooks/useP2P.ts`):

| phase | meaning |
|---|---|
| `idle` | no attempt yet |
| `connecting-direct` | a direct dial is in flight; the relay session is alive meanwhile |
| `direct` | **validated**: the DataChannel has opened. The only promotion path |
| `relay` | the direct attempt failed or its deadline expired; frames ride the node |
| `failed` | no path at all (the UI says `sem rota`, never "connecting" forever) |

Rules the state machine enforces:

- **Promotion requires validation.** A phase becomes `direct` only when the
  DataChannel opens; a successful ICE trickle or a glare-handled offer proves
  nothing. `markRelayInUse` never demotes a validated direct path.
- **Attempts are bounded.** A direct dial has a deadline
  (`createTransportRegistry` default `directDeadlineMs` = 30 s, `utils/transportState.ts:121`;
  the tick in `useP2P` expires it and marks the failure with a reason). It must
  outlast the mesh dial's own 30 s timeout: a shorter deadline killed slow
  IPv6/Radmin handshakes that were still gathering, declaring a viable direct
  path as relay before it opened.
- **Failure is not a restart.** After a failed direct, the relay keeps
  carrying frames and a retry is scheduled with exponential backoff
  (`baseRetryMs` 1.5 s doubling, capped at `maxRetryMs` 30 s, ±25 % jitter so
  two peers retrying do not lock-step). A later success promotes to `direct`
  without tearing anything down.
- **The label is the truth.** The chat roster shows `swarmTransportLabel`:
  `P2P direto` only for a validated direct phase, `relay via nó (NAT)` for the
  relay, `sem rota` for failed — no implied direct path that does not exist.

ICE candidates are buffered until the remote description exists and deduped
(`courierSignaling.ts`), and the mesh connection watcher reports terminal
failures to the same registry instead of leaving a peer "connecting" forever.

**What this does not claim:** the relay does not solve hard symmetric NAT for
the DIRECT path. It guarantees the mesh still works (sealed, bounded) in
exactly the cases where a direct hole cannot be punched. Real cross-NAT
evidence needs two separate networks — the reproducible runbook is
`apps/desktop/nat-lab/README.md` (explicitly **not executed** in this
environment); the executed in-repo proof is the two-process harness in §4.

### Direct messages ride the same sealed path (no DM route)

There is no direct-message route. `/api/pm` is retired and 404s on every node —
its client-side edit/delete/report calls used to fail silently. Chat DMs are
ordinary sealed envelopes on the blind courier, distinguished only by the
decrypted body kind (`utils/mail-dm.ts`, one decoder):

| kind | meaning | auth/rule |
|---|---|---|
| `dm` | message (text + optional attachment id; optional bounded `c` card share) | signed, sealed to the recipient's `encryptionPubHex` |
| `dm_ack` | delivery acknowledgement | flips the sender's row to `delivered` |
| `dm_read` | read watermark (`ts`) | flips to `Seen` only when `readTs >= msg.ts`, view-gated on the reader's side |
| `dm_edit` | correction | author-only, last-write-wins on `ts` |
| `dm_del` | delete-for-everyone | leaves a local tombstone; a replay cannot resurrect it |
| `dm_react` | emoji reaction (optional bounded `em` ref: `:key:` + sha256) | aggregated per actor; attributed to the thread peer; an inbound emote hash is stored only when it matches the receiver's local registry |
| `dm_typing` | transient ping | never persisted; throttled 3s, fresh for 8s |
| `fc_invite` / `fc_accept` | feeding-challenge invite / acceptance | no chat row; routed to the local durable challenge store |
| `fc_crop` / `fc_answer` / `fc_verdict` / `fc_advance` | content hashes, guest answer, host verdict, next round | bounded fields; host-only verdict; sender must equal `match.peerId`; idempotent by `(matchId, round, attempt, transitionId)` |

Unknown kinds are ignored by older clients (the body fails to decode), so the
courier needed no change and the store is still the only source of history.
The `fc_*` family uses `k` as its kind discriminator and keeps `t` for the
transition id; an older client sees an unknown `t`, returns null, and lets the
frame route onward — the courier still moves only opaque ciphertext. Inbound
frames are buffered while chat is unmounted and recent matches are re-announced
on peer-online, so a verdict cannot be lost to a route change or a reload.

### Mesh-carried DMs: a sealed envelope over the swarm (SWARM_DM)

The courier mailbox is the durable path, but it has a hard prerequisite: a
REACHABLE node. Two peers behind NATs with no reachable mailbox could not chat
at all — the sealed envelope had nowhere to land. The mesh now carries the
SAME envelope:

- **One frame, one format.** `SWARM_DM` (`packages/protocol/src/swarm-frame.ts`)
  carries an `Envelope` v2 — the identical ciphertext the mailbox carries. The
  relay allowlist shape-checks it (`parseEnvelope`: `v:2`, a known `kind`,
  bounded `to`/`id`/`sealed`, optional `fromEph`); the node moves ciphertext it
  cannot open, exactly as it does for a mailbox envelope. There is NO second DM
  format: `utils/mail-dm.ts` `decodeBody` is still the one decoder.
- **Send** (`useCourierDms`): the facade seals the envelope ONCE with `seal1to1`
  and broadcasts it via `sendSwarmFrame` (direct DataChannel, the local-tab
  channel, or the node's `SWARM_FRAME` relay — the guaranteed fallback when
  direct ICE fails), THEN still PUTs it to the mailbox. The mesh copy is
  fire-and-forget; the mailbox stays the durable fallback and a real `dm_ack`
  is still the only proof of delivery (never fabricated).
- **Receive** (`useCourierDms` → `setSwarmDmHandler` in `p2pSwarm.ts`): the
  inbound frame is routed through the existing `routeInboundFrame` /
  `handleSwarmMessage` pipe; the handler opens it with the recipient's private
  key (`open1to1`), which VERIFIES the sender's Ed25519 signature over
  `kind|id|to|body` — the SAME authorization the swarm-op path uses. A forged
  or foreign envelope throws and is dropped; nothing is stored. The opened body
  is then handled exactly as the courier path handles it, so ack/read/edit/
  delete/react all work over the mesh unchanged, and a message that arrives by
  BOTH paths is deduped by message id.

### WAN two-peer harness (`scripts/wan-two-peer.mjs`, `npm run test:wan`)

Modelled on `p2p-two-process.mjs`: the production engine runs in TWO real OS
processes (distinct identity, world, operation log and durable store) with the
parent as an UNTRUSTED relay that is never given a transfer key. It adds a real
ICE leg — a genuine `RTCPeerConnection` DataChannel using public STUN
(`defaultIceConfig`; no anonymous free TURN exists), the parent relaying the SDP — and
asserts (a) a signed `post.create` crosses, (b) media arrives byte-identical
(sha256 == content id), (c) a SEALED DM round-trips (send → ack) over the mesh,
and (d) no plaintext media slice crosses the relay. It is HONEST: when a real
direct WAN path cannot be established in the runtime (e.g. no global
`RTCPeerConnection`, as in current Node), it FAILS LOUD and names the failing
leg — the relay legs (a–d) still run over the guaranteed `SWARM_FRAME` fallback
so the social/media/DM logic is proven even then. A PASS requires the direct
ICE leg AND the relay legs.

**Real-ICE browser leg (`scripts/wan-ice.mjs`, `npm run test:wan:ice`).** Node
has no global `RTCPeerConnection`, so that harness cannot open a direct channel
here; Chromium can. `wan-ice-entry.ts` is bundled for the browser and loaded
into TWO isolated Playwright contexts (distinct identity, world and durable
store). It opens a genuine `RTCPeerConnection` DataChannel with the production
direct-first config (`peerConnectionConfig(null)`: public STUN, no forced
relay), the node relaying ONLY the SDP, then proves the real wire: (a) a signed
`post.create` built by `createSocialOperation` with the production manifest
binding, verified on the peer by `validateSocialOperation`; (b) 48 KiB of real
`SWARM_CHUNK` frames reassembled and verified byte-identical against the
content id by `sha256HexBlob`; (c) a sealed `Envelope` v2 DM opened by
`open1to1` (signature = authorization) and acked; (d) no plaintext media slice
anywhere the untrusted relay could see (media crossed DTLS-encrypted,
page-to-page). Executed on this machine: **PASS** on all four legs — one-machine
simulation (two networks are not simulated), so this proves real public-STUN
ICE and the production wire, not cross-NAT behaviour on two real networks.

Relay availability is diagnosed, not silently claimed: on this machine the
former public TURN `openrelay.metered.ca` resolves to `192.0.2.1` (TEST-NET
blackhole), refuses TCP:80, and the shared account is globally 401. A STUN-only
probe gathers `host` + `srflx` normally. The harness prints that diagnosis and
uses the direct path it can actually prove; an explicitly configured TURN (from
Settings/env) still forces relay where the user has one. A blocked egress fails
loud with the exact leg name, never a fake pass.

**Drain correctness.** A notice is emitted only after the envelope is written,
so a box listing that was already running cannot contain it. `MailClient.pull()`
coalesces concurrent drains and queues one further pass whenever a notice
arrives mid-drain; absorbing it (the previous behaviour) left a message on the
courier until something unrelated pulled. The watch socket is built by
`wsUrlForBase` (`utils/api.ts`) so a relative API base (browser dev, riding the
Vite proxy) resolves to the page origin instead of the invalid `ws:///api/mail/ws`.

**The receiver drains every legitimate mailbox (2026-11-04).** The sender
chooses the box — a peer who learned our node from a signed beacon drops the
envelope into THAT node's mailbox, one who never learned a node uses the
rendezvous. A receiver that drained only its primary (the rendezvous courier)
therefore never saw mail addressed to its own node's box — the whole sealed
DM round trip was dead in a two-instance run (`e2e/courier-two-instance.spec.ts`,
unmasked and green). `MailClient` accepts `extraBases` (bounded to 4,
deduped): `useCourierDms` always passes the node the client is connected to
when it differs from the mail base; each distinct base gets a watch socket
(a base behind a WS-dropping proxy falls back to polling) and is drained (with
ack) on every pull.
One server piece was required for browser contexts: `serve.ts`'s fast-path
`/api/health` now answers with CORS headers — without them a cross-origin
client's health probe is unreadable, courier mode is never detected, and no
beacon is ever broadcast.

### The release feed (2026-10-24, host-free since 2026-11-26)

The manifest is served by the node this install is connected to (and by the
project's GitHub Release, which is where the artifact actually lives):

| route | what |
|---|---|
| `GET /release.json` | `{ file, version, sha256, sizeBytes }` — the manifest |
| `GET /releases/<file>` | the portable build |

The node directory is `userData/releases` on a packaged install (empty by
default). `npm run dist` ends with `stage:release`, which copies the built
exe there and writes the manifest — so the builder's own node serves the new
build to everyone who joined it. The updater asks every feed in parallel: the
node this install is connected to, and the public feed — the project's **GitHub
Releases API** (`/repos/9matesu/gmatch/releases/latest`), whose asset carries a
`digest` (`sha256:<hex>`) and a `size` for verification. A host that does not
answer is skipped instead of blocking the check. The manifest's sha256 is what
makes the download safe: the updater verifies it and discards a mismatch, and a
plain http feed is accepted only for a host on the user's own network (loopback
or a private LAN address) — never for a public one.

### Group chat is a sealed room (2026-10-22)

The node owns the GROUP; the ROOM carries the words. A group maps to a room
whose id is derived from the group id (`group_<id>`), so every member
computes the same room without a directory lookup. The DEK is the secret and
cannot be derived: it is created once and shipped inside the sealed 1:1
invite. Two members may open the group before they meet — the first room
wins the DEK and a later invite merges the membership instead of replacing
it (an equal epoch never replaces; a higher epoch — a leave — does).

Every message is group-sealed once and then ECIES-copied to each member's
mailbox, so the node relays ciphertext it cannot open. The node's own group
rows stay as the history from before the room existed; the two lists are
merged by id and ordered by time.

### A peer on another node (2026-10-21)

The courier is the node a client is connected to — there is no central one any
more. A peer that lives on a DIFFERENT node is still reachable, because:

- the presence beacon carries the **node URL** the peer is connected to, and
  the URL is inside the signed payload (`presence-v1|orbitId|pubkey|ts|node`).
  A relay that rewrites the address breaks the signature, so the beacon is
  dropped instead of being redirected. A beacon from a client that does not
  know the field still verifies against the old payload.
- that URL is **dialable** (2026-11-07). The API base is not: the packaged
  app talks to its own node over `127.0.0.1` (a peer would read that as its
  OWN loopback) and a browser build rides the dev proxy with no address at
  all. `resolveNodeAddress` (`utils/serverAddress.ts`) asks the node for the
  addresses it answers on (`GET /api/servers/node` → `lanUrls`) and signs the
  LAN one into the beacon; a non-loopback base — a client joined to a
  friend's node — is already the answer. The client then drains that SAME
  box: `useCourierDms` adds the node's address as a mailbox base when the API
  base hides it, so an envelope addressed to our node is READ instead of
  waiting out its TTL on a box nobody polls.
- the presence token is a well-known public constant, so a client can read the
  presence mailbox of any node it knows (ours, plus the nodes the directory
  lists). That is how a peer on another node enters the roster.
- the sealed envelope is then dropped into **that** node's mailbox
  (`MailClient.send(..., { base })`), not into ours. The ciphertext is
  identical either way: the node moves bytes it cannot open.

The registry (`utils/peerNodes.ts`) is a bounded localStorage hint: peer id →
node URL, plus the set of known nodes. It is fed by beacons and by the
directory (`/api/servers`), and it is a hint, never authority — losing it
costs one rediscovery, not a message.

**What this does not buy:** two peers whose nodes are both unreachable from
the public internet (behind a NAT with no port forward) still cannot meet.
Either node must be reachable, or a third node must relay for them. STUN
covers most home NATs; a symmetric NAT without a reachable node does not.

### What the relay fallback costs (the honest price of a blocked direct path)

When the direct WebRTC channel cannot be established, the swarm falls back to
the node's WebSocket relay (`SWARM_FRAME`), which is the guaranteed path: the
data still flows, through the node the user chose. Two things differ from the
direct path, and both are worth stating plainly:

- **The transport is weaker than DTLS, but the media is still sealed.** The
  direct DataChannel is DTLS-encrypted link-to-link between the two peers.
  The relay fallback carries the same frames over the node's socket. Since
  swarm-v1 (2026-10-22) the chunk stream itself is end-to-end encrypted —
  a sealed per-transfer key bound to the fetcher's ephemeral offer — so the
  node relays ciphertext it cannot open and cannot alter undetected
  (§4 "swarm-v1"). What the node still learns: WHO wants WHICH object id,
  and the object's size in chunks — metadata, not media. DMs and room
  messages are sealed envelopes the node cannot open.
- **The latency is the node's, not the peers'.**

So the direct path is still the better path — no relay hop, lower latency, the
node learns nothing — but it is no longer a privacy cliff: since swarm-v1 the
chunk stream stays sealed end to end on either transport. What a blocked direct
path still costs is latency and a metadata view for the node (who wants which
id).

**Node-hosted lanes are probed, not assumed.** `detectMailMode` reports "courier"
for both a full node and the blind courier, so it cannot gate gameplay. The UI
probes an unauthenticated `GET /api/lobby/invites`: 404 means the node does not
host stateful routes, and lobby/queue/group chat and game invites say so instead
of failing as 404s. Courier DMs and sealed rooms never touch the node and are
exempt.

### Persistence, unread state and the notification centre (2026-10-18)

The blind courier stores no per-user state, so **the message store is the only
source of truth** and everything the UI shows about unread messages is derived
from it:

- Threads and rooms are durable locally (DPAPI-scoped per identity). Message
  identity is the envelope id, so a replayed envelope, a retry, or an
  out-of-order arrival cannot duplicate or reorder a row.
- Read state (`dmSeen`/`roomSeen`, last-conversation pointer) is **identity
  scoped** (`utils/scopedSeen.ts`); it used to be plain localStorage, so a
  second identity inherited the first one's stamps. A one-time migration keeps
  existing read state.
- The unread badge in the chat view and the DM/room rows in the header
  notification centre are computed from the **same** stamps
  (`countThreadUnread` / `countMentions`) at render time — there is no second
  counter to drift, and a delivered-but-unread message is never reported as
  read.
- A read receipt is emitted only by a real user action: opening the
  conversation (view-gated on document visibility) or tapping its notification
  row. Neither the message loader nor expanding the notification centre marks
  anything read.
- If the control socket drops, frames pushed meanwhile were never received.
  `orbitWebSocket` emits `__ws_reconnected` and `useLobby` answers with **one**
  forced read of the lobby + notification/invite lists — a catch-up, not a
  polling loop.

The courier's store is not durable for a recipient that is offline with nobody
seeding to it: no relay keeps a DM for later, and the app does not claim
otherwise. Server-side engagement rows (`Notifications`) are a separate,
node-hosted system that does survive an offline client — the two are merged for
display only (SPEC §15) and never written into each other.

### Profile pictures are content-addressed too (2026-11-28)

A peer's `pfp_url` is often a node-local `/api/objects/<id>` that 404s on the
reader's node. The presence beacon now carries an optional signed `pfpHash`
(the avatar's sha256, derived from local bytes or a hash-bearing ref); the
roster exposes it as `urn:sha256:<hash>`, and `Avatar` resolves it through the
same verified content ladder as post media. A wrong hash fails the signature or
the digest check; a peer with no local bytes honestly falls back to the
geometric avatar. No media is uploaded to the hosted rendezvous.

### Profile fields are signed state, not node rows (2026-10-22)

The operation log has been the write path for posts, reactions, comments,
follows and reports. Profile fields now replicate the same way:

**`profile.update`** — display name and bio are the actor's last signed
statement:

| field | rule |
|---|---|
| `objectId` | MUST equal `actorId` (a profile can only be rewritten by its actor) |
| payload | at least one of `displayName` (≤ 60 bytes) / `bio` (≤ 500); unknown keys refused |
| omitted field | "unchanged" |
| empty string | explicit CLEAR of that field (deletion semantics) |

Resolution is **deterministic and clock-free**: per actor, fold the accepted
`profile.update` entries in `actorSequence` order, applying only the fields
each entry names (`projectProfiles`). Because the authorizer refuses actor
equivocation, that order is total — every replica converges to the same name
and bio no matter the arrival order. `saveUserProfile` (the single funnel for
every profile patch in the app) also publishes the operation, and an accepted
inbound one feeds `rememberNames`, so peers resolve the latest signed display
name without asking a node. The protocol caps are deliberately looser than the
app's own caps (`MAX_DISPLAY_NAME_LENGTH` = 50, bio = 150): a wire limit
tighter than a writer's would silently stop valid local names from
replicating.

### Deletion is a tombstone plus a purge, with an honest boundary (2026-10-22)

- A validated `post.delete` hides the post from the feed (tombstones never
  resurrect: a replayed `post.create`, a re-announce, or a resync cannot
  bring it back — the authorizer refuses the conflicting operation).
- The same accepted tombstone makes replicas **withdraw the bytes**:
  `purgeSwarmObject(contentCid)` drops the RAM entry, the durable
  IndexedDB row and the on-disk vault copy for that content hash. After the
  purge the peer no longer answers WANTs for it and a restart cannot
  re-hydrate what is not stored.
- Boundary: a deletion can only purge what the replica actually holds, and a
  tombstone is only accepted after the author's chain is locally known (the
  authorizer refuses a successor whose predecessor is missing). An offline
  replica withdraws on the next operation wave — deletion is a request, not
  remote control. No peer can force another peer's disk to change before it
  hears the tombstone.

---

## 4. P2P Swarm & Content Sharing Protocol

### Swarm Framing

Media and posts are exchanged over the established WebRTC DataChannel (`gmatch-mesh`) using chunked frames:

```typescript
type SwarmMessage =
  | { type: 'SWARM_HAVE'; ids: string[] }
  | { type: 'SWARM_WANT'; id: string; transferId?: string; offerPub?: string }
  | { type: 'SWARM_KEY'; id: string; transferId: string; wrapped: string }
  | {
      type: 'SWARM_CHUNK'
      id: string
      index: number
      total: number
      mimeType: string
      dataBase64: string
      /** 'swarm-v1' means dataBase64 is DEK-sealed ciphertext (nonce + tag). */
      enc?: 'swarm-v1'
      transferId?: string
      nonce?: string
    }
  | { type: 'SWARM_CHALLENGE'; id: string; challenge: string }
  | { type: 'SWARM_RECEIPT'; id: string; receipt: unknown }
  | { type: 'SWARM_OP'; operation: unknown }        // signed social op (L4)
  | { type: 'SWARM_OP_ACK'; operationId: string; actorId: string }
```

### Chunking Mechanics

- **Chunk Size:** 5 KiB (`5 * 1024` bytes) per legacy (v0) chunk, 4 KiB
  (`SWARM_CHUNK_PAYLOAD`) sealed payload per swarm-v1 chunk — the smaller
  payload keeps the base64 AEAD frame inside the relay's frame-splitting
  threshold (`MAX_SWARM_FRAME_BYTES` = 8 KiB); the "64 KB" figure in earlier
  versions of this document was stale.
- **Request Cycle:** When a peer sees an image announcement or post referencing `objectId`, it broadcasts `SWARM_WANT` with the ID across:
  1. Active WebRTC mesh data channels (`broadcastMeshFrame`).
  2. Local tab cross-process `BroadcastChannel('orbit_p2p_swarm')`.
  3. The node's WS relay, wrapped as `{ type: 'SWARM_FRAME', swarm }` — the
     guaranteed fallback when no direct channel exists.
- **Response Cycle:** Any peer holding the object slices the binary buffer and sends sequential `SWARM_CHUNK` frames (4 MiB = 820 frames at legacy size).
- **Reassembly:** The requesting peer tracks received chunk indices in memory. Once all chunks are present, it assembles the final `Blob`, verifies the SHA-256 digest against `objectId`, and commits it to local IndexedDB.

### The node's WS relay carries the WHOLE client-to-client wire (2026-11-07)

The node's relay allowlist (`apps/api/src/ws-bus.ts`) is the boundary between
"the relay moves peer traffic" and "the relay invents server events" (audit
A2). It used to list only `SWARM_WANT`, `SWARM_HAVE`, `SWARM_CHUNK` and the
announce shapes — so the relay DROPPED `SWARM_KEY`, `SWARM_CHALLENGE`,
`SWARM_RECEIPT`, `SWARM_OP` and `SWARM_OP_ACK`.

That silently broke the relay path for exactly the traffic it exists for:

- a swarm-v1 transfer over the relay could never decrypt a chunk (the sealed
  DEK never arrived), so the "guaranteed fallback" moved nothing but
  ciphertext the receiver could not read;
- durable-replication receipts and signed social operations could not cross
  the node either.

The allowlist now carries every client-to-client frame, each with a shape
check (bounded strings, an object payload), while still refusing anything
that looks like a server-published event. The relay never opens a payload: the
`SWARM_KEY` body is sealed to the FETCHER's ephemeral offer key, a receipt is
a signature, and an operation carries its own author signature — the
receiver's authorizer decides, the relay only moves bytes.

**Boot re-offer is the pending wave, not a capped replay (2026-11-29).** On
launch `useP2P` calls `broadcastPendingOperations` directly: every operation
whose durable-log status is not `delivered` is handed to the swarm, oldest
first, and moved to `sending` with an attempt bumped. There is no 64-operation
window — a bounded replay permanently starved older never-acked operations
across every reload. Delivered operations are re-offered only by the
peer-online wave (`broadcastRecentOperations`, newest 120, ≤7 days, throttled
to one wave per 20 s), so a peer that joins later still receives history
without the boot wave double-sending acked work. A hydrated roster hint is
registered in the swarm even when its boot wake event is silenced — otherwise
every "known peer" session reported nobody online and peer-held media never
fetched.

### One swarm contract, both ends (2026-11-08)

The allowlist above was a hand-written list inside `apps/api/src/ws-bus.ts`,
while the frame shapes lived in the desktop's `p2pSwarm.ts` and the desktop
cast whatever arrived to `SwarmMessage` (`inner as SwarmMessage`,
`frame.swarm as P2PSwarmMessage`). The two ends could therefore disagree:
the relay carried a shape the client then dropped, and the client accepted a
shape the relay had never allowed.

- **The contract lives in `packages/protocol/src/swarm-frame.ts`** — the
  package both sides already import. It holds the byte-protocol frames
  (`SwarmMessage`), the announcement envelopes (`SwarmAnnounce`), the bounds
  (`SWARM_CHUNK_SIZE`, `SWARM_CHUNK_PAYLOAD`, `SWARM_MAX_OBJECT_BYTES`,
  `SWARM_MAX_CHUNKS`, `SWARM_MAX_CHUNK_BASE64`), the relay allowlist
  (`isRelayableSwarmFrame`) and the narrowing (`parseSwarmFrame`,
  `parseSwarmEnvelope`, `parseBareSwarmAnnounce`, `parseSwarmAnnounce`).
- **The node's allowlist IS the shared predicate.** `ws-bus.ts` calls
  `isRelayableSwarmFrame`; it no longer re-implements the list. The rule is
  one rule: bounded strings, an object payload, a chunk whose index belongs
  to its total, and nothing that looks like a server event.
- **The client narrows instead of casting.** Every inbound pipe — the relay
  socket, the local-tab channel and the direct mesh — goes through ONE route
  (`routeInboundFrame` in `useP2P.ts`), so there is one place that knows what
  a peer frame is. A field of the wrong type is DROPPED; a frame that does
  not fit its declared shape never reaches a handler.
- **One announcement handler, not two.** The local-tab channel used to carry
  its own copy of the announce logic (a weaker one: it never stored the
  object). Both pipes now use the same handler.
- **The relay's proof wins over the self-description.** When a frame came
  through the relay, the socket PROVED the sender (`relayedBy`). An
  announcement whose self-described user id disagrees is dropped — the same
  rule the object path already applied (`resolveClaimedOwner`).
- **The chunk count bound follows the smallest payload.** `SWARM_MAX_CHUNKS`
  is counted against the 4 KiB sealed chunk, so an object at the 64 MiB size
  limit fits in BOTH encodings (the legacy 5 KiB chunk needs fewer chunks).

**Assembly is honest about missing bytes.** A transfer is complete only when
it declared a size AND every index arrived (`req.total > 0 &&
chunks.size === req.total`). The bare size comparison used to fire on the
FIRST frame — even one that failed its AEAD check — and assembled an EMPTY
blob, which the durable store then rejected with a misleading "Invalid local
object". A chunk that never authenticated now fails the fetch with the
truth (`failed authenticated decryption`) instead of an empty object or a
timeout, and nothing is ever persisted from a partial transfer.

### swarm-v1: chunk transfers are sealed end to end (2026-10-22)

The media path is the one place the node used to see bytes it forwarded.
swarm-v1 closes that without changing what a receiver can prove:

1. The FETCHER generates a fresh ephemeral X25519 keypair per transfer and
   puts the public half in `SWARM_WANT.offerPub` (plus a per-transfer
   `transferId`). The private half never leaves its process.
2. The SEEDER creates a per-transfer data key (DEK) and seals it to that
   offer public key — the `SWARM_KEY` frame (`wrapped`). A seeder cannot read
   the DEK it hands out, and nobody but the offer holder can unseal it.
3. Each chunk is XChaCha20-Poly1305 ciphertext (`enc: 'swarm-v1'`,
   `nonce` fresh per chunk, unique per (transfer, chunk)). The AAD binds
   `version | objectId | index | total | transferId | senderOrbitId |
   receiverOfferPub` — a chunk cannot be replayed into another transfer,
   reordered, or re-aimed at another fetcher.
4. The receiver verifies the AEAD BEFORE hashing, and still verifies the
   SHA-256 against the object id before persisting. Confidentiality (AEAD)
   and integrity (content hash) stay separate, as they should.

Default-deny on legacy: an offer-less/legacy plaintext serve is DROPPED
unless ingest is explicitly opened (`setSwarmLegacyPlaintextEnabled` module
seam / `legacyPlaintext` session option), and every modern fetcher always
sends an offer. A public swarm joining peer never gets keys by joining:
keys are per-transfer and sealed to the fetcher's ephemeral key, not to the
object or the room. Multi-seeder races are bounded: a transfer keeps at most
`MAX_TRANSFER_KEYS` (4) candidate DEKs and tries them per chunk, so two
seeders answering the same WANT cost a bounded number of attempts, not a
hang. A chunk that fails every candidate is dropped and counted
(`badFrames`), with a flood threshold that fails the fetch instead of
grinding.

**Executed evidence (not a claim — a runnable harness):**
`apps/desktop/scripts/p2p-two-process.mjs` runs the production engine in two
real OS processes with the harness parent acting as an untrusted relay, and
asserts: (a) a 48 KiB object arrives byte-identical (sha256), (b) flipping ONE
byte of ONE relayed chunk fails the transfer at the AEAD check instead of
persisting bad bytes, (c) scanning every frame that crossed the relay finds no
plaintext media slice — only ciphertext and the sealed key. Run it with
`node scripts/p2p-two-process.mjs` from `apps/desktop` (needs only Node ≥ 22;
esbuild, already present via vite, compiles the worker once).

### SWARM_HAVE: advertise, don't broadcast the world (2026-10-19)

`SWARM_HAVE` used to be a no-op on receipt, so a peer that failed a fetch had
no way to learn that someone nearby held the bytes. It is now a deliberate
two-sided protocol:

- **Sending.** `announceHeldObjects()` advertises at most `SWARM_HAVE_LIMIT`
  (64) ids this session holds, most recent first. It fires after boot hydration
  and on `PEER_ONLINE_EVENT`, throttled to one advertisement per 10s so a
  flapping roster cannot become a HAVE storm.
- **Receiving.** A HAVE is an advertisement, not a mandate: the receiver asks
  only for ids it *already wants* (`wantSwarmObject`, populated by fetches that
  timed out and by tiles asking to be retried) and never for one it holds or
  has in flight. The wave is capped at 3 concurrent `SWARM_WANT`s and every
  request keeps its own timeout, so one slow id neither blocks the others nor
  fails them: each settles independently, and a failure stays *wanted* for the
  next advertisement instead of being forgotten.

Nothing is downloaded speculatively, so a peer advertising its whole library
costs a handful of round trips, not a library transfer.

### A descriptor is not bytes (2026-10-19)

An announcement carries an object's **provider link**, not its content. Older
builds encoded that link into the object's `data` field, so IndexedDB held a
row claiming to be media bytes while actually holding the URL text. Everything
downstream then treated the row as media: a blob URL of the URL string, a hash
that could never match the object id, a tile stuck on "Loading media…".

- **On write** (`utils/objectDescriptor.ts`, used by both the announce and the
  receive path of `useP2P`): the link is stored as `source_url`, `data` stays
  empty, and **real bytes are never overwritten by the link that points at
  them** — publishing or receiving an announcement for an object already held
  on disk leaves those bytes alone.
- **On read** (`App` gallery rebuild, `recoverDescriptorRow`): a row whose
  `data` decodes to a single short http(s)/`gmcache://`/`/api/objects/` URL is
  recognised as a descriptor. Detection is strict UTF-8 over a ≤4KB payload
  that must be exactly one URL, so real media can never be mistaken for a link.
  The recovery is **idempotent and non-destructive**: the row keeps its id and
  bytes, gains the `source_url` it was already carrying, and never
  re-imports. The gallery then renders it from that link instead of minting a
  blob of URL text.
- **Flags** are normalised by one function (`mediaFlag`: `1` / `0` / `null`).
  The two write paths used to drift — one mapped explicit `false` to `0`, the
  other wrote `null`, losing "explicitly private" — and an unknown flag is
  always `null`, never a guess.

### Who owns a relayed object (2026-10-19)

The relay socket proves its own sender at auth (a ticket), but the payload's
`user.id` and `owner_id` are just client-supplied text. So:

- The node stamps `relayedBy` with the authenticated identity on every
  client-to-client frame it forwards. A bare frame with a `type` key is still
  dropped (audit A2: a forged `feed`/`user_banned` must never shadow a
  server-published event) — only the explicit client-to-client allowlist
  relays, and always inside the `SWARM_FRAME` envelope.
- A receiver verifies the claim with `resolveClaimedOwner`: an `owner_id` equal
  to the proven sender is verified, an unattributed object belongs to the
  sender, and a claim that contradicts the sender is stored
  `owner_verified: false` and may never borrow that user's directory name or
  avatar. Relaying for someone else stays possible and visible; impersonating
  them does not.

### Local-First Seeding Lifecycle

1. **Upload/Creation:** When a user creates a post or story, the binary payload is forged locally (`forgeMediaLocally`) and stored directly in IndexedDB.
2. **Rehydration on Boot:** When the desktop app launches, `hydrateLocalObjects()` scans IndexedDB and mounts stored objects into the in-memory seeder index (`localObjects`).
3. **Zero Server Upload:** Media binaries are never uploaded to the courier. The courier only routes encrypted metadata. Content availability relies entirely on the peer swarm.

### Story tray warm-up (2026-09-25)

Browsing the feed should not pay a cold fetch per story. Three client-side
pieces, no protocol change:

- `useObjectImage` dedupes concurrent resolutions of the same object id
  (`inflight` map keyed like the LRU), so a feed tile and the story player can
  ask for the same object without racing — the loser previously orphaned a
  blob URL into leaked RAM.
- `prefetchObject(id, identity)` runs the same resolution path and populates
  the LRU, so a warm object costs nothing extra when it renders. The shell
  warms the leading stories (`STORY_PREFETCH_COUNT`, concurrency 3) whenever
  the list changes and the window is visible.
- The tray renders the localStorage boot mirror while the network revalidates
  (stale-first), instead of blanking itself for the whole first fetch.

### Bounded swarm RAM cache (2026-10-17)

`localObjects` in `utils/p2pSwarm.ts` — the in-heap copy of swarm bytes — is now
an LRU bounded to 64 objects / 96MB (a read refreshes recency). It used to be an
unbounded `Map`, so every object the app had ever seen stayed resident: the
"memory usage" symptom. Nothing durable is affected — bytes live in the vault
(disk) or IndexedDB, so an eviction costs one re-read — and boot hydration
(`hydrateLocalObjects`) fills to the same budget instead of 256MB.

### The remaining bounded stores (2026-11-12)

The same plan bounded the last four session-lifetime collections:

- `game/presenceStore.ts` — an ingest now drops records not re-sighted for 24h
  (the same window the P2P peer map's hydration uses). Every id ever seen used
  to live in the roster Map forever.
- `utils/mediaData.ts` — `localObjectUrlCache` (legacy IndexedDB object blob
  URLs) is an LRU capped at 512; a hit refreshes recency and eviction revokes
  the URL, freeing the Blob. The gallery rebuild re-mints every row it still
  holds, so a live row is never evicted; nothing durable is affected (the bytes
  stay in IndexedDB).
- `hooks/watchLocalShare.ts` — `verifiedIds` is a bounded ring (256); past the
  cap the oldest verified transfer id is forgotten, which at worst asks an
  ancient room entry to re-verify before claiming readiness again.
- `hooks/useP2P.ts` — the in-memory peer map is swept hourly by
  `pruneStalePeers` (entries unseen >24h are ghosts); storage hydration already
  applied the same window at boot.

---

## 5. Honest Boundaries & Fallback Behavior

| Feature | Courier mode (Pages) | Full node (packaged) |
| :--- | :--- | :--- |
| **User Accounts / Passwords** | None (Zero knowledge) | Self-generated Ed25519/X25519 Identity in local DPAPI / localStorage |
| **Media / Content Storage** | 404 (None stored) | Stored in local IndexedDB; seeded over WebRTC DataChannel |
| **Online Roster** | 404 (No server DB table) | In-memory roster synthesized from ephemeral 60s beacons |
| **Direct Messages** | Sealed 1-to-1 envelopes | Decrypted locally with private key; saved in local storage |
| **Network Relaying** | Blinds forwarding + TURN | Direct P2P transmission |

### Offline & Degraded Network Handling

- If no seeders are online for a requested media object, the client does not crash or hang: it renders an offline SVG placeholder indicating the media is currently dormant until a seeder comes online.
- When an offline peer returns, `announcePeerOnline` is triggered, causing failed tiles to re-issue `SWARM_WANT` requests.

### Watch-party rooms are persistent (2026-09-25)

A room outlives everyone in it, by design: `removeMember` never deletes, and
`serializeParties` writes name, media, queue, `current`, frame **and chat** to
`watchparties.json` every 30s (plus on SIGTERM). The *client* used to be the
weak link — a module-level store with no persistence, so a reload or a leave
forgot the room, and a **private** room you had left was unreachable because
the public listing hides private rooms.

- The client remembers joined room ids (`gmatch_watchparties_v1`, ids + name +
  last media URL only — never chat text) and re-joins on boot through the
  existing `GET /api/watchparty/:id`, whose snapshot carries the authoritative
  media, queue, position and chat. A `404` means the room really ended and the
  entry is forgotten; a network error keeps it for the next boot.
- Browse mode lists those remembered rooms as "Recently watched", which is the
  only way back into a private room you are not currently in.
- Because rooms are immortal, the server cap (`MAX_PARTIES`, 25) is the only
  reclaim path, and it now evicts **oldest-created-first** so a long-lived room
  you use daily is not the first casualty. A room with nobody in it stops
  holding its media blob after `EMPTY_MEDIA_LEASE_MS` (6h) - the room survives,
  the bytes do not.

#### Leaving is not closing (2026-10-17)

Two different acts, two different code paths:

- **Leave** (`leaveParty` → `watch.leave` → `removeMember`) is participant-only.
  The room, its queue, its chat and its remembered id all survive; the client
  keeps the id precisely because that is the only route back into a *private*
  room. Since 2026-11-28 the remembered row also carries `rejoinOnBoot:false`,
  written **synchronously** on leave: a reload no longer drops you back into a
  room you left, while "Recently watched" still lets you re-enter it manually.
- **Close** (`disbandParty` → `watch.disband` → `disbandWatch`) is authorized:
  the server requires `party.hostId === userId` and the room is dropped for
  everyone (`watch.gone`).

The emptied-room branch of `removeMember` used to return before touching the
host seat, so a host who left a room as its last member kept `controlsParty()`
forever: the next person in (the room is still open) could not play, pause, seek
or advance anything, which reads as "leaving closed the room". It now stamps
`hostLeftAt` like the non-empty branch, so the crown is released after
`HOST_SEAT_GRACE_MS` (8s) and the first member to join controls the room. There
is **no automatic ownership transfer** beyond that first-member promotion: a
room whose owner has gone is a room anyone can take over, and that limitation is
documented rather than papered over.

#### Shared local media: transfer first, then play (2026-10-17)

A consent-shared file never has a local path or blob URL in the queue — the
entry carries `/api/objects/<id>` (register-only row) plus `hash`, and peers
retrieve the bytes over the swarm.

- **The player now starts that retrieval.** `useObjectImage`'s swarm window is
  5s (right for a clip, hopeless for a movie) and nothing else triggered a
  fetch, so a peer's viewport sat black while the bytes were one request away.
  When the entry about to play is a shared local file, `WatchPartySlot` starts
  `useLocalEntryTransfer` (integrity-checked, cancellable, progress) and shows
  the reason — waiting / receiving N% / failed with a retry — instead of a dead
  player. A verified transfer re-issues the `PEER_ONLINE_EVENT` retry wave so
  the already-failed tile re-resolves.
- **Posters are generated and distributed.** `makeVideoPoster` grabs a frame
  (~1s in, ≤1280px JPEG) at share time; it is forged as an ordinary swarm object
  and queued as `thumb`. The server whitelists only `/api/objects/…` or plain
  http(s) there — a sender's local path is dropped, the entry still plays — and
  peers resolve the poster over the same swarm path (`NativeVideoPlayer`
  `poster`). Generation is best-effort: no canvas/decode ⇒ no poster, never a
  failed share.
- **Quality is honest.** The watch path does not transcode: the server streams
  the stored bytes (or relays the upstream URL) and the only bitrate logic picks
  the *highest* variant of an upstream post. There is no rendition ladder to
  fall back to, and none is claimed.

---

## 6. Durability & replication levels (2026-10-15, data-integrity milestone)

Four distinct outcomes, never conflated in the UI or in claims:

1. **Local durability** � the post (an `Objects` row) and its media bytes live
   on this machine. Media: IndexedDB `orbit-gallery` seed (survives restart) +
   optional `media-vault/`; metadata: a localStorage publish outbox
   (`gmatch_post_outbox_v1`) commits locally *before* any network call, so a
   server timeout never loses the post during normal operation (localStorage
   quota/write failures are best-effort and not transactional). Swarm retry
   records are bounded localStorage hints, not a durable operation log.
   Replication state is shown as
   `local` ? `pending` ? `replicated` on the optimistic tile. This is the only
   level the app guarantees without any peer or server.
2. **Direct peer-to-peer delivery** � another *connected* peer received the
   bytes over the WebRTC/BroadcastChannel swarm. Not proof of durability on
   their side; not universal. A disconnected peer cannot receive until it
   reconnects.
3. **Hosted rendezvous / courier** � the blind courier carries sealed
   envelopes and metadata (mail, gossip relay) but stores no content. It is
   never the authority for locally persisted content; it makes delivery
   *possible* between nodes, not *durable*.
4. **Multi-peer replication** � the object has been verified present on =1
   other node's durable store. Bytes are only accepted after SHA-256
   verification against the object's `content_hash` (`sha256HexBlob` in
   `utils/p2pSwarm.ts`); a peer's chunk stream or URL is never proof.

Public gossip envelopes also require author identity binding: `author_id` must
equal SHA-256 of the enclosed Ed25519 public key, both when a relay accepts an
envelope and when a host applies a pulled one. This prevents a valid key from
signing posts under an unrelated account ID; it does not prove media availability.

Experimental (protocol proposal v1): level-4 evidence now exists as signed
replication receipts. A serving peer mints a fresh challenge per served
content-addressed object (`SWARM_CHALLENGE`), and the fetching peer — after
verifying, persisting, and reading back the bytes from its durable store —
returns a SIGNED receipt bound to that challenge (`SWARM_RECEIPT`,
`createSwarmReceiptRoles` in `utils/p2pSwarm.ts`). Only a receipt matching
the seeder's outstanding challenge counts (`getDurableReplication`);
tampered, stale-challenge, unsolicited, or un-attested transfers (failed
read-back, no signing identity) never do. Accepted receipts persist to
IndexedDB (`orbit-gallery`/`swarm_receipts`, capped at 256) and are
re-validated and reloaded on boot (`hydrateDurableReplications`), so
"peer-confirmed durable" evidence survives restarts. The receipts are
historical attestations (freshness was enforced at accept time), and they are
now surfaced: `DURABLE_REPLICATION_EVENT` is emitted when a new attestation
lands, `hooks/useDurableCustody.ts` reads `durableCustodyHolders(id)` for a row
(its `content_hash`), and `utils/durableCustody.ts` turns the count into a
claim — silent at one holder (this node alone is not replication), `Stored on
N devices` from two. The post detail sheet shows it. A receipt is the ONLY way
in: a HAVE, an in-flight download or an online peer never reaches the label.

Pending swarm transfers persist (`gmatch_pending_transfers_v1`) and resume on
boot and on `PEER_ONLINE_EVENT`, so an offline seeder is retried later rather
than lost. Two-machine delivery remains **unverified** until tested on real
hardware; same-machine tests exercise the protocol, not NAT traversal.
