import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OrbitIdentity } from '@orbit/crypto'
import { MailClient, type MailSocket } from '../utils/mail-client'
import { DmManager, DmStore, scopedKey, type DmMessage, type DmEmoteRef } from '../utils/mail-dm'
import type { CardShare } from '../utils/cardChat'
import { seal1to1, open1to1 } from '@orbit/protocol'
import { encodeDuelBody, type DuelDmBody } from '../utils/mail-dm'
import { sendSwarmFrame, setSwarmDmHandler } from '../utils/p2pSwarm'
import { DominationMeshManager } from '../utils/dominationMeshManager'
import { deliveryToken } from '@orbit/protocol'
import { rotateEpoch, peerAddressToken, type EpochState } from '../utils/handleRotation'
import { getSecureItem, setSecureItem } from '../utils/secure-storage'
import { RoomManager, type Room, type RoomMessage } from '../utils/rooms'
import { detectMailMode, staticMailMode, cachedMailMode, type MailMode } from '../utils/mail-mode'
import { getApiBaseUrl } from '../utils/api'
import { getCentralApiUrl } from '../utils/central'
import { logger } from '../utils/logger'
import { handleInboundSignal } from '../utils/courierSignaling'
import { noteInboundDirect } from './useP2P'
import { ownDisplayName } from '../utils/displayName'
import { activeTypists, pruneTypingState } from '../utils/dmTyping'
import { resolveNodeAddress } from '../utils/serverAddress'
import { emitFeedingInbound, setFeedingSender } from '../utils/feedingChallengeTransport'
import type { FeedingDmBody } from '../utils/mail-dm'

/**
 * Where sealed mail is relayed. The node this client is connected to is the
 * relay: two peers on the SAME node share one mailbox, and a peer on another
 * node is reached through the node its beacon names. A shared hub is opt-in
 * (`gmatch.central.url`) for bridging two networks that cannot reach each
 * other; without one, the client's own node is the relay.
 */
function mailBase(): string {
  return (getCentralApiUrl() || getApiBaseUrl()).replace(/\/+$/, '')
}

/**
 * Mailboxes besides the primary this client must drain: the node we are
 * CONNECTED to, when the primary is an opt-in hub. A peer who learned our
 * node from a signed beacon drops envelopes into THAT node's mailbox
 * (ARCHITECTURE-P2P §10d) — a receiver that drains only the hub never sees
 * mail addressed to its own node's box.
 */
function extraMailBases(): string[] {
  const node = getApiBaseUrl().replace(/\/+$/, '')
  const primary = mailBase()
  if (!node || node === primary) return []
  return [node]
}

/**
 * True when the node this client talks to is NOT among the drained boxes.
 *
 * A browser build rides the dev proxy: the API base is RELATIVE, so the node
 * behind it never shows up as a mailbox base. The node's own dialable
 * address has to be added instead — otherwise a peer that learned our node
 * from the signed beacon drops envelopes into a box nobody reads.
 */
function nodeBoxMissing(): boolean {
  return !getApiBaseUrl().replace(/\/+$/, '')
}

export interface CourierDeps {
  webSocketFactory?: (url: string) => MailSocket
  fetchImpl?: typeof fetch
  /** Inbound DM/room arrived (opened + stored): surface sound/toast. */
  onNotify?: (msg: DmMessage) => void
  /** Inbound room message arrived. */
  onRoomMessage?: (msg: RoomMessage, room: Room) => void
  /** Inbound distributed duel frame arrived (sealed, signature-verified). */
  onDuel?: (peerId: string, body: DuelDmBody) => void
  /** Receiver local consent lookup for mesh domination actions. Closed by
   *  default: without this, every inbound action is declined. */
  dominationConsent?: (action: string) => boolean
  /** A consented mesh domination action arrived — render the effect. */
  onDomEffect?: (action: string, fromOrbitId: string, senderName?: string) => void
  /** A mesh receipt arrived for our outbox (landed | declined | completed | failed | expired). */
  onDomReceipt?: (requestId: string, status: 'landed' | 'declined' | 'completed' | 'failed' | 'expired') => void
  /** The captured frame for one of our camera requests arrived, sealed. */
  onIncomingPhoto?: (requestId: string, fromOrbitId: string, dataUrl: string, senderName?: string) => void
  /** A sealed feeding-challenge transition arrived (no chat row is made). */
  onFeeding?: (peerId: string, body: FeedingDmBody) => void
}

/**
 * Courier DM runtime (plan P3.3 wiring). Active ONLY in courier mode
 * (official SITE: GET /api/pm 404s). In legacy mode this hook is inert and
 * the server-inbox path in App.tsx stays authoritative — self-host/dev keep
 * working untouched.
 *
 * deps is a caller-inline options object: kept in a ref, NEVER in a
 * dependency array (a fresh literal each render would loop the effects).
 */
export function useCourierDms(identity: OrbitIdentity | null, deps: CourierDeps = {}) {
  const [mode, setMode] = useState<MailMode>(() => {
    // The loopback sidecar runs current code: start in courier mode right
    // away so no legacy fetch fires before the probe resolves. A bare/relative
    // base still waits for the wire probe.
    const base = mailBase()
    if (staticMailMode(base)) return 'courier'
    return cachedMailMode(base) || 'legacy'
  })
  const [threads, setThreads] = useState<Record<string, DmMessage[]>>({})
  const [rooms, setRoomsState] = useState<Room[]>([])
  /** peer -> last typing ping (transient; swept, never persisted). */
  const [typingAt, setTypingAt] = useState<Record<string, number>>({})
  const clientRef = useRef<MailClient | null>(null)
  const facadeRef = useRef<MailClient | null>(null)
  const managerRef = useRef<DmManager | null>(null)
  const domMgrRef = useRef<DominationMeshManager | null>(null)
  const roomsRef = useRef<RoomManager | null>(null)
  const storeRef = useRef<DmStore | null>(null)
  const depsRef = useRef(deps)
  depsRef.current = deps

  useEffect(() => {
    let cancelled = false
    void detectMailMode(mailBase(), depsRef.current.fetchImpl).then((m) => {
      if (!cancelled) setMode(m)
    })
    return () => { cancelled = true }
  }, [])

  // One client+manager per (identity, courier-mode). Mutual dependency is
  // broken with a lazy facade: the manager seals through whatever client
  // exists at call time (assigned right after construction).
  useEffect(() => {
    if (!identity || mode !== 'courier') {
      managerRef.current?.dispose()
      setFeedingSender(null)
      setSwarmDmHandler(null)
      facadeRef.current = null
      storeRef.current = null
      managerRef.current = null
      domMgrRef.current = null
      roomsRef.current = null
      clientRef.current = null
      setThreads({})
      setRoomsState([])
      setTypingAt({})
      return
    }
    const store = new DmStore(identity)
    // Captured non-null for the closures below (a parameter is not narrowed
    // inside a nested closure).
    const ownIdentity = identity
    const refresh = (peerId: string) => {
      setThreads((prev) => ({ ...prev, [peerId]: store.thread(peerId) }))
    }
    const refreshRooms = () => setRoomsState(roomMgr.rooms())
    const facade: Pick<MailClient, 'send' | 'epoch'> = {
      send: (body, kind, recipient, opts) => {
        const client = clientRef.current
        if (!client) return Promise.reject(new Error('mail client not ready'))
        // Mesh copy FIRST: the SAME sealed envelope the mailbox carries, sent
        // over the swarm (direct DataChannel, or the node's SWARM_FRAME relay
        // when direct ICE fails). This is the only path two NAT'd peers with NO
        // reachable mailbox have. Idempotent: the receiver dedupes by message
        // id, and the mailbox PUT below stays the durable fallback.
        //
        // The mesh result COUNTS: if at least one pipe accepted the frame, the
        // message is handed to the network even when the mailbox PUT then
        // fails — reporting 'failed' (and retrying until the peer is spammed
        // with re-sends of a delivered message) would be the UI lying. A real
        // dm_ack is still the only proof of DELIVERY; 'sent' was always just
        // "left this device".
        let meshEnv: ReturnType<typeof seal1to1> | undefined
        let meshAccepted = false
        try {
          meshEnv = seal1to1(body, kind, ownIdentity, recipient, opts)
          meshAccepted = sendSwarmFrame({ type: 'SWARM_DM', envelope: meshEnv })
        } catch { /* sealing failed: the mailbox path still tries (and fails) */ }
        // One envelope id for both copies: the mailbox copy reuses the mesh
        // envelope's id instead of minting a second one for the same send.
        const sendOpts = meshEnv ? { ...opts, id: meshEnv.id } : opts
        return client.send(body, kind, recipient, sendOpts).catch(async (err) => {
          // A peer-named base can be a dead hint (stale beacon, an address
          // family nothing listens on): retry once through the primary
          // mailbox (central/apiBase) before giving up. Same envelope id,
          // so a first PUT that secretly landed still dedupes on receipt.
          if (sendOpts?.base) {
            try {
              return await client.send(body, kind, recipient, { ...sendOpts, base: undefined })
            } catch { /* fall through to the mesh verdict below */ }
          }
          if (meshAccepted && meshEnv) return meshEnv
          throw err
        })
      },
      get epoch() {
        return clientRef.current?.epoch ?? { cur: '', prev: '' }
      },
    }
    const mailAsClient = facade as unknown as MailClient
    facadeRef.current = mailAsClient
    const roomMgr = new RoomManager({
      identity,
      mail: mailAsClient,
      peers: store,
      onChanged: refreshRooms,
      onIncoming: (m, r) => depsRef.current.onRoomMessage?.(m, r),
    })
    const manager = new DmManager({
      mail: mailAsClient,
      store,
      identity,
      onThreadChanged: refresh,
      onTyping: (peerId, at) => setTypingAt((prev) => ({ ...prev, [peerId]: at })),
      onFeeding: (peerId, body) => {
        emitFeedingInbound(peerId, body)
        depsRef.current.onFeeding?.(peerId, body)
      },
      onDuel: (peerId, body) => depsRef.current.onDuel?.(peerId, body),
      onIncoming: (m) => {
        // A delivered message ends the "typing" state: whatever they were
        // typing has arrived. Without this the bubble lingers for its TTL.
        setTypingAt((prev) => {
          if (!(m.peerId in prev)) return prev
          const next = { ...prev }
          delete next[m.peerId]
          return next
        })
        depsRef.current.onNotify?.(m)
      },
    })
    // Mesh domination (Fase 5/6): same sealed transport as DMs, receiver's
    // local consent is authoritative. Events are the stable contract for the
    // UI (DominationEffects + outbox listeners); explicit dep callbacks exist
    // for tests and direct wiring.
    const domMgr = new DominationMeshManager({
      mail: {
        // Route domination through the SAME facade as DMs, not the raw client.
        // The facade fires a SWARM_DM copy first (direct DataChannel or the
        // node/worker SWARM_FRAME relay) before the mailbox PUT. A consented
        // peer with no reachable mailbox is then reachable over the mesh — the
        // exact cross-node path DMs already use. Sending through the raw client
        // here left domination with NO mesh path at all: two NAT'd peers could
        // DM each other but never run a domination effect.
        send: (body, keys) => facade.send(body, 'mail', keys, {
          to: peerAddressToken(keys, deliveryToken),
        }),
      },
      getPeerKeys: (peerId) => {
        const k = store.peerKeys(peerId);
        return k?.publicKeyHex && k?.encryptionPubHex
          ? { publicKeyHex: k.publicKeyHex, encryptionPubHex: k.encryptionPubHex }
          : null;
      },
      addressPeer: (keys) => peerAddressToken(keys, deliveryToken),
      isConsented: (action) => depsRef.current.dominationConsent?.(action) === true,
      onOutboxStatus: (id, status) => {
        depsRef.current.onDomReceipt?.(id, status);
        window.dispatchEvent(new CustomEvent('gmatch:domination-receipt', { detail: { id, status } }));
      },
      onIncomingPhoto: (requestId, from, dataUrl, senderName) => {
        depsRef.current.onIncomingPhoto?.(requestId, from, dataUrl, senderName);
        window.dispatchEvent(new CustomEvent('gmatch:domination-photo', {
          detail: { id: requestId, from, dataUrl, senderName },
        }));
      },
      onIncomingEffect: (action, from, extra) => {
        const detail = {
          action,
          from,
          senderName: extra?.senderName,
          payload: extra?.payload,
          meshId: extra?.id,
        };
        depsRef.current.onDomEffect?.(action, from, extra?.senderName);
        window.dispatchEvent(new CustomEvent('gmatch:domination-mesh-effect', { detail }));
      },
    })
    const client = new MailClient({
      apiBase: mailBase(),
      extraBases: extraMailBases(),
      identity,
      webSocketFactory: depsRef.current.webSocketFactory,
      fetchImpl: depsRef.current.fetchImpl,
      // DM first; if the opened body is not a DM/ack, try domination mesh,
      // then the room layer, then signal routing.
      onMail: (opened, env) => {
        if (!manager.handleOpened(opened, env)) {
          if (!domMgr.handleOpened(opened, env)) {
            if (!roomMgr.handleOpened(opened)) {
              if (opened.kind === 'signal') {
                // An inbound offer that opens a DataChannel is a VALIDATED
                // direct path. Tell useP2P so the registry leaves "relay" and
                // the tick stops re-dialing a channel that is already open.
                void handleInboundSignal(opened, identity, (conn) => noteInboundDirect(conn.peerOrbitId, conn), depsRef.current.fetchImpl)
              }
            }
          }
        }
      },
      log: (m) => logger.log(m),
    })
    // Wave 2 (C2): rotate the session handle once per boot; prev is kept one
    // cycle so mail addressed to yesterday's token still drains. (Dev
    // StrictMode double-mount rotates twice — worst case one overlap cycle
    // is skipped in dev only.)
    const epochKey = scopedKey('orbit_mail_epoch_v1', identity.orbitId)
    let stored: EpochState | null = null
    try { stored = getSecureItem(epochKey) ? JSON.parse(getSecureItem(epochKey) as string) : null } catch { /* fresh */ }
    const rotated = rotateEpoch(stored)
    setSecureItem(epochKey, JSON.stringify(rotated))
    client.epoch = rotated
    storeRef.current = store
    managerRef.current = manager
    // The feeding hook sends through THIS manager, so the envelope takes the
    // identical mesh-copy + mailbox-PUT path as an ordinary DM.
    setFeedingSender((peerId, body) => manager.sendFeedingBody(peerId, body))
    domMgrRef.current = domMgr
    roomsRef.current = roomMgr
    clientRef.current = client
    // Inbound mesh DM: a sealed envelope arrived over the swarm (direct
    // DataChannel or the node's SWARM_FRAME relay). Opening it verifies the
    // sender's Ed25519 signature over kind|id|to|body — the SAME authorization
    // the swarm-op path uses — so a forged envelope throws and is dropped. The
    // opened body is then handled exactly as the courier path handles it.
    setSwarmDmHandler((envelope) => {
      try {
        const opened = open1to1(envelope, ownIdentity.encryptionPrivHex)
        manager.handleOpened(opened, envelope)
      } catch { /* not ours / bad signature: drop */ }
    })
    client.start()
    setThreads(store.threads())
    setRoomsState(roomMgr.rooms())
    void client.pull() // drain whatever arrived while closed
    return () => {
      manager.dispose()
      client.stop()
      setSwarmDmHandler(null)
      setFeedingSender(null)
      facadeRef.current = null
      clientRef.current = null
      managerRef.current = null
      domMgrRef.current = null
      roomsRef.current = null
      storeRef.current = null
    }
  }, [identity, mode])

  // The node's own box, when the dev proxy hid it. The address is the SAME
  // one our signed presence beacon names, so a peer on another node drops
  // envelopes exactly where we now read them.
  useEffect(() => {
    if (!identity || mode !== 'courier' || !nodeBoxMissing()) return
    let cancelled = false
    void resolveNodeAddress(identity, depsRef.current.fetchImpl).then((addr) => {
      if (cancelled || !addr) return
      clientRef.current?.addBases([addr])
    })
    return () => { cancelled = true }
  }, [identity, mode])

  // The sender is always the local user, so the name is read from the shared
  // storage key rather than threaded through every call site — a caller that
  // forgot to pass it is exactly how names went missing.
  const send = useCallback(async (
    peerId: string,
    text: string,
    attachmentId?: string,
    opts?: { replyToId?: string; card?: CardShare },
  ): Promise<DmMessage | null> => {
    if (!managerRef.current) return null
    return managerRef.current.send(peerId, text, attachmentId, ownDisplayName() || undefined, opts)
  }, [])

  /** Send a sealed distributed-duel frame (mesh copy + mailbox). */
  const sendDuel = useCallback(async (peerId: string, body: DuelDmBody): Promise<boolean> => {
    const client = facadeRef.current
    const peer = storeRef.current?.peerKeys(peerId)
    if (!client || !peer?.publicKeyHex || !peer?.encryptionPubHex || !identity) return false
    const recipient = { publicKeyHex: peer.publicKeyHex, encryptionPubHex: peer.encryptionPubHex }
    const opts = { to: peerAddressToken(recipient, deliveryToken) }
    try { await client.send(encodeDuelBody(body), 'mail', recipient, opts); return true } catch { return false }
  }, [identity])

  const pull = useCallback(async () => {
    await clientRef.current?.pull()
    if (storeRef.current) setThreads(storeRef.current.threads())
  }, [])

  const threadFor = useCallback((peerId: string): DmMessage[] | null => {
    if (!storeRef.current) return null
    return storeRef.current.thread(peerId)
  }, [])

  /** Sealed message events. All return false when the peer cannot be reached,
   *  so the UI reports a failure instead of pretending the change landed. */
  const edit = useCallback((peerId: string, id: string, text: string): Promise<boolean> => {
    return managerRef.current?.edit(peerId, id, text) ?? Promise.resolve(false)
  }, [])

  const remove = useCallback(
    (peerId: string, id: string, opts?: { forEveryone?: boolean }): Promise<boolean> => {
      return managerRef.current?.remove(peerId, id, opts) ?? Promise.resolve(false)
    },
    [],
  )

  const react = useCallback(
    (peerId: string, id: string, emoji: string, on: boolean, em?: DmEmoteRef): Promise<boolean> => {
      return managerRef.current?.react(peerId, id, emoji, on, em) ?? Promise.resolve(false)
    },
    [],
  )

  const type = useCallback((peerId: string) => {
    managerRef.current?.type(peerId)
  }, [])

  const markRead = useCallback((peerId: string, upTo: number) => {
    managerRef.current?.markRead(peerId, upTo)
  }, [])

  /** True when the peer has a typing ping inside its TTL. */
  const isTyping = useCallback(
    (peerId: string) => activeTypists(typingAt, Date.now()).includes(peerId),
    [typingAt],
  )

  // Typing has no history, so nothing else will ever clear it: sweep the map
  // on a timer. `pruneTypingState` returns the same object when nothing
  // expired, so an idle chat does not re-render every 2s.
  useEffect(() => {
    if (!identity) return
    const timer = setInterval(() => {
      setTypingAt((prev) => pruneTypingState(prev, Date.now()))
    }, 2_000)
    return () => clearInterval(timer)
  }, [identity])

  const registerPeerKeys = useCallback((orbitId: string, publicKeyHex: string, encryptionPubHex: string) => {
    storeRef.current?.rememberPeer(orbitId, { publicKeyHex, encryptionPubHex })
  }, [])

  /**
   * Replay messages this device authored that never left it.
   *
   * The store is the outbox, so this is the only "retry" that exists: a failed
   * row stays failed until something runs this. Wired to connectivity returning
   * (`online`) and to the initial drain, so a courier that was down when the
   * player hit Enter delivers the message on the next breath instead of never.
   */
  const resendFailed = useCallback(async (peerId?: string): Promise<number> => {
    if (!managerRef.current) return 0
    return managerRef.current.resendFailed(peerId)
  }, [])

  useEffect(() => {
    if (!identity || mode !== 'courier') return
    // After the first drain: whatever failed while we were closed is replayed.
    const kick = window.setTimeout(() => { void resendFailed() }, 1_500)
    const onOnline = () => { void resendFailed() }
    // A specific peer becoming reachable is the precise moment a held message
    // can land: the sender addressed a box that was not being read, and now it
    // is. Presence carries the orbitId; the replay is per peer, so a roster of
    // 50 does not cost 50 full outbox sweeps.
    const onPeerOnline = (e: Event) => {
      const peerId = (e as CustomEvent<{ peerId?: string }>).detail?.peerId
      if (peerId) void resendFailed(peerId)
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('orbit-peer-online', onPeerOnline)
    return () => {
      window.clearTimeout(kick)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('orbit-peer-online', onPeerOnline)
    }
  }, [identity, mode, resendFailed])

  /** Mesh domination send (Fase 5/6): sealed dom_request, free, no server.
   *  Null when the peer has no known keys — the caller falls back to the
   *  server route; the mesh never fires blind. */
  const meshSend = useCallback(
    async (targetOrbitId: string, action: string, payload: unknown, senderName?: string, id?: string) => {
      if (!domMgrRef.current) return { ok: false as const, reason: 'not-ready' as const };
      return domMgrRef.current.sendEffect(targetOrbitId, action, payload, senderName, id);
    },
    [],
  )

  /** Whether a sealed message can be addressed to this peer at all (both keys
   *  known from the roster/TOFU). One probe for every sealed lane — direct
   *  messages and the domination mesh address a peer the same way. */
  const peerAddressable = useCallback((orbitId: string): boolean => {
    const k = storeRef.current?.peerKeys(orbitId);
    return Boolean(k?.publicKeyHex && k?.encryptionPubHex);
  }, [])

  // Mesh camera verdicts (Fase 5/6): the receiver approved/denied a pending
  // request in DominationEffects. Denial seals a declined receipt; approval
  // only hands the turn to the capture — the receipt fires when the frame is
  // actually delivered (completeWithPhoto) or fails (reportExecution), so the
  // sender's outbox never shows success for an approved-but-undelivered photo.
  useEffect(() => {
    const onCameraDecision = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; approved?: boolean }>).detail;
      if (!d?.id || !domMgrRef.current) return;
      if (d.approved) void domMgrRef.current.land(d.id);
      else void domMgrRef.current.decline(d.id);
    };
    // Execution truth (hardening wave): the renderer reports what actually
    // happened to a consented effect; the manager seals completed/failed back.
    const onExecuted = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; ok?: boolean }>).detail;
      if (!d?.id || !domMgrRef.current) return;
      void domMgrRef.current.reportExecution(d.id, d.ok === true);
    };
    // The captured frame: seal it to the requester, then report completed.
    const onPhotoCaptured = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; dataUrl?: string }>).detail;
      if (!d?.id || !d.dataUrl || !domMgrRef.current) return;
      void domMgrRef.current.completeWithPhoto(d.id, d.dataUrl, ownDisplayName() || undefined);
    };
    window.addEventListener('gmatch:domination-camera-decision', onCameraDecision);
    window.addEventListener('gmatch:domination-executed', onExecuted);
    window.addEventListener('gmatch:domination-photo-captured', onPhotoCaptured);
    return () => {
      window.removeEventListener('gmatch:domination-camera-decision', onCameraDecision);
      window.removeEventListener('gmatch:domination-executed', onExecuted);
      window.removeEventListener('gmatch:domination-photo-captured', onPhotoCaptured);
    };
  }, [])

  const createRoom = useCallback((name: string): Room | null => roomsRef.current?.createRoom(name) ?? null, [])
  /** A room with a caller-chosen id: a node group maps to a deterministic room
   *  id, so every member derives the same room without a lookup. */
  const createRoomWithId = useCallback((name: string, id: string): Room | null =>
    roomsRef.current?.createRoom(name, id) ?? null, [])
  const inviteToRoom = useCallback((roomId: string, peerId: string) => {
    const r = roomsRef.current
    return r ? r.invite(roomId, peerId) : Promise.resolve(false)
  }, [])
  const sayInRoom = useCallback((roomId: string, text: string) => {
    const r = roomsRef.current
    return r ? r.say(roomId, text, ownDisplayName() || undefined) : Promise.resolve(null)
  }, [])
  const leaveRoom = useCallback((roomId: string) => roomsRef.current?.leave(roomId), [])
  const roomMessages = useCallback((roomId: string) => roomsRef.current?.messages(roomId) ?? [], [])

  const courierActive = useMemo(() => mode === 'courier' && !!identity, [mode, identity])

  return { mode, courierActive, send, sendDuel, pull, threadFor, registerPeerKeys, meshSend, peerAddressable, threads, rooms, createRoom, createRoomWithId, inviteToRoom, sayInRoom, leaveRoom, roomMessages, edit, remove, react, type, markRead, isTyping, resendFailed }
}
