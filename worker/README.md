# gmatch rendezvous (free, blind)

A single Cloudflare Worker plus ONE SQLite-backed Durable Object (`RENDEZVOUS_DO`,
`idFromName('global')` — no KV). Deploy with `npx wrangler deploy` from this
directory (or `npx wrangler deploy --config worker/wrangler.toml` from the repo
root). Free plan only. KV was removed: a 60 s presence heartbeat exhausts the
free KV write budget.

## What it holds

- **Only** sealed envelope ciphertext (`Envelope` v2), bounded self-declared
  server metadata (name, description, `endpoint_hint`, counts, tags) and relayed
  swarm frames. It never sees message bodies, media bytes, profiles, identity
  headers or signatures. Tokens are public routing labels (`blake3(pubkey)`);
  directory rows carry `owner_id: ''`.
- Mail is persisted in the DO (TTL ≈120 s). Directory rows TTL 24 h. The
  `SWARM_FRAME` relay's open-socket set is in-memory only, rebuilt from
  `ctx.getWebSockets()` on every wake so hibernation cannot silently disconnect
  the fallback.

## Wire

| Route | What |
|---|---|
| `PUT /api/mail/:token` | `{env}` — shape-validated, stored verbatim, TTL ≤120 s |
| `GET /api/mail/:token` | `{envelopes: [...]}` — unexpired ciphertext only |
| `POST /api/mail/:token/ack` | `{ids}` — drain; `pubkey`/`sig`/`epoch` ignored |
| `DELETE /api/mail/:token` | `{ids?}` — drain ids or the whole box |
| `GET /api/servers` | `{servers: [...]}` — rows heartbeated in the last 24 h |
| `POST /api/servers` | upsert a self-declared row, TTL 24 h |
| `GET /api/swarm/ws` | WebSocket upgrade: blind `SWARM_FRAME` relay, fanned to every OTHER socket |
| `/api/mail/ws` | 501 — mail uses HTTP polling (the socket above is the swarm relay) |
| `OPTIONS *` | CORS preflight |

Tokens 32–64 hex; envelope ids 8–64 `[A-Za-z0-9_-]`; `sealed` ≤64 KiB;
swarm frames ≤16 KiB; 256 sockets max. Bad shapes get 400; unknown routes 404.

## Honest boundaries

- **Relay, not authority.** The Worker moves ciphertext it cannot open. It has
  no identity model, so it ignores signatures and cannot prove who sent a
  frame. Frame contents are authorized by the receiving client.
- **Reachability, not NAT traversal.** The relay and mailbox let two peers meet
  and exchange sealed frames when no peer's node is dialable. It does NOT make
  a symmetric-NAT pair direct; a dialable node (port forward / tunnel with WS
  upgrade) or an explicitly configured TURN is still required for a guaranteed
  direct path. The relay is the guaranteed fallback, at higher latency.
- **Best effort.** A mailbox is a ~2-minute window, not a durable log or a read
  receipt. The free DO has request/duration limits; idle sockets may be closed
  by the platform and the client reconnects.
- **No world data.** Profiles, posts, likes and match state never touch this
  Worker. They live only on each install's node.
