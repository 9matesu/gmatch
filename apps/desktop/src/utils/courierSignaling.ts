import type { OrbitIdentity } from '@orbit/crypto'
import {
  seal1to1,
  deliveryToken,
  type OpenedEnvelope,
} from '@orbit/protocol'
import { getApiBaseUrl } from './api'
import { getCentralApiUrl } from './central'
import { defaultIceConfig, sanitizeCandidate } from './ice-hygiene'
import { isRelayableNodeUrl, isPrivateNodeUrl, peerNodeFor } from './peerNodes'
import { logger } from './logger'

/**
 * Which node holds the sealed signal envelope.
 *
 * A signed presence beacon names the peer's node; when it is DIALABLE, the
 * mail PUT goes THERE — that node's watch socket/mail drain sees it at once.
 * The hosted rendezvous polls at 20s, which can outlive the 30s direct-dial
 * deadline and lose the handshake even though the peer was reachable. A beacon
 * can self-declare `127.0.0.1` (meaning ITS loopback, not ours), so loopback and
 * link-local claims are ignored: the rendezvous, then this machine's node, are
 * the honest fallbacks. Pure so the routing rule is testable without a mailbox.
 */
export function signalMailBase(
  peerBase: string | null | undefined,
  centralBase: string | null | undefined,
  ownBase: string,
): string {
  // A signed beacon may name a LAN address that only works on the PEER's
  // network. Sending offers there burns the whole 30s dial with no answer.
  // The DM lane already does this (mail-dm.ts sendBaseForPeer); signaling was
  // the last holdout. Fall through to the shared rendezvous.
  const peer = isRelayableNodeUrl(peerBase) && !isPrivateNodeUrl(peerBase) ? peerBase! : ''
  return (peer || centralBase || ownBase || '').replace(/\/+$/, '')
}

export function readTurnEnv(): Record<string, string | undefined> {
  // A packaged renderer is sandboxed (no process.env) and nothing injects
  // window.__ENV, so those two alone always yielded an empty env. Vite's
  // build-time env is the source that actually reaches the renderer; merge
  // all three so every host can configure the relay-forced posture.
  const fromBuild = (import.meta.env ?? {}) as Record<string, string | undefined>
  const fromWindow = typeof window !== 'undefined'
    ? (window as unknown as { __ENV?: Record<string, string | undefined> }).__ENV ?? {}
    : {}
  const fromProcess = typeof process !== 'undefined' && process.env ? process.env : {}
  return { ...fromBuild, ...fromWindow, ...fromProcess }
}

export type CourierSignalPayload =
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

export interface PeerMeshConnection {
  peerOrbitId: string
  pc: RTCPeerConnection
  channel: RTCDataChannel
  send: (data: string | ArrayBuffer) => void
  close: () => void
}

const activeMeshPeers = new Map<string, PeerMeshConnection>()

/**
 * Register a connection established OUTSIDE the courier (tracker discovery).
 * The swarm frames, the roster and the transport registry all read this same
 * map, so a tracker-found peer is a first-class peer.
 */
export function registerMeshConnection(conn: PeerMeshConnection): void {
  const existing = activeMeshPeers.get(conn.peerOrbitId)
  if (existing && existing.pc !== conn.pc) {
    try {
      existing.close()
    } catch {
      /* already closed */
    }
  }
  // A validated connection (tracker/inbound) supersedes any pending outbound
  // dial: that older pc's late ICE failure must not demote this path.
  clearOutboundAttempt(conn.peerOrbitId)
  activeMeshPeers.set(conn.peerOrbitId, conn)
}

/** The live connection for a peer, if any (used by the mesh to send). */
export function getMeshConnection(peerOrbitId: string): PeerMeshConnection | undefined {
  return activeMeshPeers.get(peerOrbitId)
}

/** Drop a connection (channel closed, HELLO failed). */
export function dropMeshConnection(peerOrbitId: string, pc?: RTCPeerConnection): void {
  const existing = activeMeshPeers.get(peerOrbitId)
  if (!existing) return
  if (pc && existing.pc !== pc) return
  activeMeshPeers.delete(peerOrbitId)
  // Deleting the map entry alone leaked the pc + its ICE sockets/encoders.
  try { existing.pc.close() } catch { /* already closed */ }
}

/**
 * The in-flight OUTBOUND pc per peer. `activeMeshPeers` is populated only on
 * channel.onopen, so an ICE failure BEFORE the DataChannel opens would look
 * stale and never reach the transport layer. Bounded like the other session
 * maps; a newer attempt replaces the entry, so an older pc's late failure
 * cannot demote it.
 */
const outboundAttempts = new Map<string, RTCPeerConnection>()
const MAX_OUTBOUND_ATTEMPTS = 64

function trackOutboundAttempt(peerOrbitId: string, pc: RTCPeerConnection): void {
  if (outboundAttempts.size >= MAX_OUTBOUND_ATTEMPTS && !outboundAttempts.has(peerOrbitId)) {
    const oldest = outboundAttempts.keys().next().value
    if (oldest !== undefined) {
      try { outboundAttempts.get(oldest)?.close() } catch { /* already closed */ }
      outboundAttempts.delete(oldest)
    }
  }
  outboundAttempts.set(peerOrbitId, pc)
}

/** Clear on success/cancel; with a pc, only when it is still the current one. */
function clearOutboundAttempt(peerOrbitId: string, pc?: RTCPeerConnection): void {
  if (!pc || outboundAttempts.get(peerOrbitId) === pc) outboundAttempts.delete(peerOrbitId)
}
const pendingSessions = new Map<string, {
  pc: RTCPeerConnection
  channel?: RTCDataChannel
  resolveChannel?: (ch: RTCDataChannel) => void
  rejectChannel?: (err: Error) => void
  /** Trickle ICE that arrived before the remote description (buffered until
   *  the local session can apply them — candidates are never lost to races). */
  iceQueue: RTCIceCandidateInit[]
  /** Dedupe by candidate string: relays and retries can deliver pairs twice. */
  seenCandidates: Set<string>
}>()

/** Track a set of per-connection failure cleanup callbacks (used to notify
 *  the transport-selection layer when ICE dies). */
type IceFailureHandler = (peerOrbitId: string, reason: string) => void
let onIceFailure: IceFailureHandler | null = null
/** Wire the terminal-ICE callback; returns the uninstall handle. */
export function setMeshIceFailureHandler(handler: IceFailureHandler | null): () => void {
  const prev = onIceFailure
  onIceFailure = handler
  return () => { onIceFailure = prev }
}

/** Apply one inbound trickle candidate, buffering it until the remote
 *  description exists and never applying a duplicate twice. */
async function acceptMeshIceCandidate(
  session: NonNullable<ReturnType<typeof pendingSessions.get>>,
  candidate: RTCIceCandidateInit,
  labelForLog = '',
): Promise<void> {
  const digest = candidate.candidate || ''
  if (!digest || session.seenCandidates.has(digest)) return
  session.seenCandidates.add(digest)
  if (!session.pc.remoteDescription) {
    session.iceQueue.push(candidate)
    return
  }
  try {
    await session.pc.addIceCandidate(new RTCIceCandidate(candidate))
  } catch {
    // A candidate that lost the race to a closed pc is not an error we can
    // fix here; the connection-state watchdog owns the terminal outcome.
    logger.warn(`[Mesh] ICE candidate could not be applied ${labelForLog}`)
  }
}

function drainIceQueue(session: NonNullable<ReturnType<typeof pendingSessions.get>>): void {
  if (!session.pc.remoteDescription) return
  const queued = session.iceQueue
  session.iceQueue = []
  for (const candidate of queued) {
    void acceptMeshIceCandidate(session, candidate).catch(() => { /* already logged */ })
  }
}

/** Wire the connection-state watchdog: ICE failure is terminal for the mesh
 *  pipe. The swarm keeps flowing through the relay regardless. */
function watchMeshIce(pc: RTCPeerConnection, peerOrbitId: string, sessionId?: string): void {
  pc.oniceconnectionstatechange = () => {
    const state = pc.iceConnectionState
    if (state === 'failed' || state === 'closed') {
      if (sessionId) pendingSessions.delete(sessionId)
      const existing = activeMeshPeers.get(peerOrbitId)
      // An outbound attempt is current even before its channel opens; a
      // replaced/old pc failing is not a failure of the CURRENT direct path.
      const isCurrent = existing?.pc === pc || outboundAttempts.get(peerOrbitId) === pc
      if (isCurrent) {
        activeMeshPeers.delete(peerOrbitId)
        clearOutboundAttempt(peerOrbitId, pc)
        try { pc.close() } catch { /* already closed */ }
      }
      if (state === 'failed') {
        logger.warn(`[Mesh] ICE failed for peer ${peerOrbitId}`)
        if (isCurrent) {
          try { onIceFailure?.(peerOrbitId, 'ice failed') } catch { /* handler bug must not crash transport */ }
        }
      }
    }
  }
}

export function getActiveMeshPeers(): Map<string, PeerMeshConnection> {
  return activeMeshPeers
}

export type MeshMessageHandler = (data: string, fromPeerId: string) => void
const meshMessageHandlers = new Set<MeshMessageHandler>()

export function onMeshMessage(handler: MeshMessageHandler): () => void {
  meshMessageHandlers.add(handler)
  return () => {
    meshMessageHandlers.delete(handler)
  }
}

function dispatchMeshMessage(data: string, fromPeerId: string): void {
  for (const handler of meshMessageHandlers) {
    try {
      handler(data, fromPeerId)
    } catch (err) {
      logger.warn('[Mesh] Error in mesh message handler:', err)
    }
  }
}

/**
 * Direct DataChannels have no reliable flow control for bursty swarm chunk
 * traffic, and the browser does not: `channel.send()` on a slow consumer
 * grows `bufferedAmount` without bound (the peer's queue, our memory).
 *
 * When a channel's `bufferedAmount` passes HIGH, that channel is marked
 * saturated and skipped until its buffer drains below LOW again. Skipping is
 * SAFE for the swarm protocol, not a lossy hack: chunk reassembly is by
 * INDEX (reordered/duplicate/missing frames are expected), a missing chunk
 * leaves the transfer incomplete (a failure, never corrupt bytes), the id
 * stays wanted, and the next SWARM_HAVE wave re-issues `SWARM_WANT`s that
 * re-answer only the missing indices. WANT/KEY/CHALLENGE/RECEIPT frames are
 * equally order-insensitive at their handlers. Recovery never depends on the
 * saturated channel; the node relay remains the guaranteed fallback path.
 */
export const MESH_BACKPRESSURE_HIGH_BYTES = 1 * 1024 * 1024
export const MESH_BACKPRESSURE_LOW_BYTES = 256 * 1024

const saturatedChannels = new WeakSet<RTCDataChannel>()
const lastSaturationWarn = new Map<string, number>()

export function broadcastMeshFrame(data: string): number {
  let sent = 0
  for (const conn of activeMeshPeers.values()) {
    const channel = conn.channel
    if (channel.readyState !== 'open') continue
    const buffered = typeof channel.bufferedAmount === 'number' ? channel.bufferedAmount : 0
    if (buffered > MESH_BACKPRESSURE_HIGH_BYTES) {
      // The consumer cannot take more right now: stop feeding it. The
      // low-water mark below un-saturates on a later wave.
      saturatedChannels.add(channel)
      if (Date.now() - (lastSaturationWarn.get(conn.peerOrbitId) ?? 0) > 3000) {
        if (lastSaturationWarn.size > 64) {
          const oldest = lastSaturationWarn.keys().next().value as string | undefined
          if (oldest !== undefined) lastSaturationWarn.delete(oldest)
        }
        lastSaturationWarn.set(conn.peerOrbitId, Date.now())
        logger.warn('[Mesh] Channel saturated (', buffered, 'B buffered); frame withheld for:', conn.peerOrbitId)
      }
      continue
    }
    if (saturatedChannels.has(channel) && buffered > MESH_BACKPRESSURE_LOW_BYTES) continue
    saturatedChannels.delete(channel)
    try {
      channel.send(data)
      sent += 1
    } catch (err) {
      logger.warn('[Mesh] Error sending frame to peer:', conn.peerOrbitId, err)
    }
  }
  return sent
}

/**
 * Sends a sealed WebRTC signaling envelope to a peer's delivery token on the courier.
 */
export async function sendCourierSignal(
  recipientPubKeyHex: string,
  recipientEncPubHex: string,
  payload: CourierSignalPayload,
  identity: OrbitIdentity,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  opts?: { base?: string },
): Promise<boolean> {
  const token = deliveryToken(recipientPubKeyHex)
  const env = seal1to1(
    JSON.stringify(payload),
    'signal',
    {
      privateKeyHex: identity.privateKeyHex,
      publicKeyHex: identity.publicKeyHex,
      encryptionPrivHex: identity.encryptionPrivHex || '',
      encryptionPubHex: identity.encryptionPubHex || '',
    },
    {
      publicKeyHex: recipientPubKeyHex,
      encryptionPubHex: recipientEncPubHex,
    },
    { to: token, exp: Date.now() + 60_000 },
  )

  try {
    // When the peer's signed beacon named its node, drop the envelope in THAT
    // box: the peer's mail watch answers immediately instead of waiting for a
    // 20s rendezvous poll inside our 30s dial deadline. Otherwise the hub (or
    // this machine's node) is the meeting point.
    const base = signalMailBase(opts?.base, getCentralApiUrl(), getApiBaseUrl())
    const url = `${base}/api/mail/${token}`
    const res = await fetchImpl(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ env }),
    })
    return res.ok
  } catch {
    return false
  }
}

/**
 * Handles an inbound signal envelope received through the courier mail channel.
 */
export async function handleInboundSignal(
  opened: OpenedEnvelope,
  identity: OrbitIdentity,
  onNewConnection?: (conn: PeerMeshConnection) => void,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<boolean> {
  if (opened.kind !== 'signal') return false

  let payload: CourierSignalPayload
  try {
    payload = JSON.parse(opened.body)
  } catch {
    return false
  }

  if (payload.type === 'offer') {
    // Glare: both peers dial at once. Deterministic tie-break — the peer with
    // the LOWER id keeps its outbound attempt and ignores the other's offer.
    // Without this, two DataChannels open and the older pc is closed while its
    // session bookkeeping stays behind.
    if (outboundAttempts.has(payload.fromOrbitId)
        && identity.orbitId.toLowerCase() < payload.fromOrbitId.toLowerCase()) {
      logger.log('[Mesh] Ignoring glare offer from higher id:', payload.fromOrbitId)
      return true
    }
    // Inbound connection request: respond with an SDP Answer
    const sessionId = payload.sessionId
    const pc = new RTCPeerConnection(defaultIceConfig(readTurnEnv()))

    let dataChannel: RTCDataChannel | null = null

    pc.ondatachannel = (e) => {
      dataChannel = e.channel
      dataChannel.onopen = () => {
        logger.log('[Mesh] DataChannel opened with peer:', payload.fromOrbitId)
        const conn: PeerMeshConnection = {
          peerOrbitId: payload.fromOrbitId,
          pc,
          channel: dataChannel!,
          send: (d) => dataChannel!.send(d as any),
          close: () => {
            pc.close()
            activeMeshPeers.delete(payload.fromOrbitId)
          },
        }
        activeMeshPeers.set(payload.fromOrbitId, conn)
        onNewConnection?.(conn)
      }
      dataChannel.onmessage = (event) => {
        const data = typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data)
        dispatchMeshMessage(data, payload.fromOrbitId)
      }
      dataChannel.onclose = () => {
        activeMeshPeers.delete(payload.fromOrbitId)
      }
    }

    // The sender lives on its own node: answer and ICE go there.
    const senderBase = peerNodeFor(payload.fromOrbitId)
    pc.onicecandidate = (e) => {
      if (!e.candidate) return
      const safe = sanitizeCandidate(e.candidate.toJSON())
      if (!safe) return
      void sendCourierSignal(
        payload.fromPubKeyHex,
        payload.fromEncPubHex,
        {
          type: 'ice',
          sessionId,
          fromOrbitId: identity.orbitId,
          candidate: safe,
        },
        identity,
        fetchImpl,
        { base: senderBase || undefined },
      )
    }

    const session = { pc, iceQueue: [] as RTCIceCandidateInit[], seenCandidates: new Set<string>() }
    pendingSessions.set(sessionId, session)
    watchMeshIce(pc, payload.fromOrbitId, sessionId)

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp))
      drainIceQueue(session)
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)

      await sendCourierSignal(
        payload.fromPubKeyHex,
        payload.fromEncPubHex,
        {
          type: 'answer',
          sessionId,
          fromOrbitId: identity.orbitId,
          fromPubKeyHex: identity.publicKeyHex,
          fromEncPubHex: identity.encryptionPubHex || '',
          sdp: answer,
        },
        identity,
        fetchImpl,
        { base: senderBase || undefined },
      )
      return true
    } catch {
      // A failed offer must not leave an ice-gathering pc + session entry alive.
      pendingSessions.delete(sessionId)
      try { pc.close() } catch { /* already closed */ }
      return false
    }
  }

  if (payload.type === 'answer') {
    const session = pendingSessions.get(payload.sessionId)
    if (!session) return false
    try {
      await session.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp))
      drainIceQueue(session)
      return true
    } catch (err) {
      logger.warn('[Mesh] Error setting remote description from answer:', err)
      return false
    }
  }

  if (payload.type === 'ice') {
    const session = pendingSessions.get(payload.sessionId)
    if (!session) return false
    await acceptMeshIceCandidate(session, payload.candidate)
    return true
  }

  return false
}

/**
 * Initiates a direct P2P WebRTC DataChannel connection to a peer via courier mailbox signaling.
 */
export async function connectToPeerMesh(
  peer: { id: string; public_key: string; encryption_pub_key?: string },
  identity: OrbitIdentity,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  timeoutMs = 30000,
): Promise<PeerMeshConnection> {
  const existing = activeMeshPeers.get(peer.id)
  if (existing && existing.channel.readyState === 'open') {
    return existing
  }

  if (!peer.encryption_pub_key) {
    throw new Error('Peer has no encryption public key for signaling')
  }

  const pc = new RTCPeerConnection(defaultIceConfig(readTurnEnv()))
  trackOutboundAttempt(peer.id, pc)
  const channel = pc.createDataChannel('gmatch-mesh')
  const sessionId = `${identity.orbitId.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  // A peer on another node: the signal goes to THEIR courier.
  const peerBase = peerNodeFor(peer.id)
  const session = { pc, iceQueue: [] as RTCIceCandidateInit[], seenCandidates: new Set<string>() }

  return new Promise<PeerMeshConnection>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingSessions.delete(sessionId)
      clearOutboundAttempt(peer.id, pc)
      pc.close()
      reject(new Error(`Timed out connecting to peer ${peer.id}`))
    }, timeoutMs)

    channel.onopen = () => {
      clearTimeout(timer)
      pendingSessions.delete(sessionId)
      clearOutboundAttempt(peer.id, pc)
      logger.log('[Mesh] Outbound DataChannel connected to peer:', peer.id)
      const conn: PeerMeshConnection = {
        peerOrbitId: peer.id,
        pc,
        channel,
        send: (d) => channel.send(d as any),
        close: () => {
          pc.close()
          activeMeshPeers.delete(peer.id)
        },
      }
      activeMeshPeers.set(peer.id, conn)
      resolve(conn)
    }

    channel.onmessage = (event) => {
      const data = typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data)
      dispatchMeshMessage(data, peer.id)
    }

    channel.onclose = () => {
      clearOutboundAttempt(peer.id, pc)
      activeMeshPeers.delete(peer.id)
    }

    channel.onerror = (e) => {
      logger.warn('[Mesh] Channel error with peer:', peer.id, e)
    }

    pc.onicecandidate = (e) => {
      if (!e.candidate) return
      const safe = sanitizeCandidate(e.candidate.toJSON())
      if (!safe) return
      void sendCourierSignal(
        peer.public_key,
        peer.encryption_pub_key!,
        {
          type: 'ice',
          sessionId,
          fromOrbitId: identity.orbitId,
          candidate: safe,
        },
        identity,
        fetchImpl,
        { base: peerBase || undefined },
      )
    }

    watchMeshIce(pc, peer.id, sessionId)
    pendingSessions.set(sessionId, session)

    void (async () => {
      try {
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        await sendCourierSignal(
          peer.public_key,
          peer.encryption_pub_key!,
          {
            type: 'offer',
            sessionId,
            fromOrbitId: identity.orbitId,
            fromPubKeyHex: identity.publicKeyHex,
            fromEncPubHex: identity.encryptionPubHex || '',
            sdp: offer,
          },
          identity,
          fetchImpl,
          { base: peerBase || undefined },
        )
      } catch (err) {
        clearTimeout(timer)
        pendingSessions.delete(sessionId)
        clearOutboundAttempt(peer.id, pc)
        pc.close()
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })()
  })
}
