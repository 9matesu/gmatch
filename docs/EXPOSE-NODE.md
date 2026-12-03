# Expose the official node as a single public access point

The app is not a LAN app. For a partner in another country to duel, chat and
share media with you, your install must be reachable from the public internet.
This is the one-time "path" — not necessarily your home IP.

## One command

```
node scripts/expose-node.mjs
```

It picks the best free path:

1. **Tailscale Funnel (stable, no domain).** If `tailscale` is installed and
   logged in (`tailscale up`), it runs `tailscale funnel 8790` and prints a
   permanent `https://<host>.<tailnet>.ts.net` URL. This is the recommended
   permanent address.
2. **Cloudflare quick tunnel (no account).** Otherwise it downloads the single
   `cloudflared` binary and prints a `https://<random>.trycloudflare.com` URL.
   Ephemeral: it changes each run, good for a session.

## Use the printed URL

Paste it into **Settings → Servers → "Advanced address override"** (or set
`gmatch.public.node.url` in localStorage). The node signs it into its presence
beacon and directory row, so peers dial THAT address instead of a LAN IP.

The packaged client on the other side joins via **Servers → "+ Add server" →
"Join with code"** using the node code built from that address.

## Why not just the LAN IP

A LAN address (`192.168.x.x`) only works on the same network. A public tunnel
or global IPv6 is what makes the node reachable from another country. The relay
(Worker `/api/swarm/ws`) is the fallback when a direct path cannot form, but the
node itself must still be dialable for games, invites and account state.

## Honest limits

- Symmetric NAT with no public address and no TURN cannot be traversed by a
  direct WebRTC path; the relay is the fallback, at higher latency.
- The quick tunnel URL is ephemeral; use Tailscale Funnel for a permanent one.
- No world data is hosted: the tunnel only forwards to your machine's node.