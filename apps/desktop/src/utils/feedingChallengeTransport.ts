/**
 * Bridge between the sealed DM lane and the feeding-challenge hook.
 *
 * `useCourierDms` owns the one DmManager/MailClient per identity; the hook must
 * reach that exact manager without building a second courier. Module-scoped
 * registration is the smallest seam: one sender, one inbound fan-out. Both
 * directions carry only already-encoded sealed bodies.
 */

import type { FeedingDmBody } from './mail-dm'

type FeedingSender = (peerId: string, body: string) => Promise<unknown>
type FeedingInbound = (peerId: string, body: FeedingDmBody) => void

/** Chat UI is route-scoped: a verdict can land while the guest is elsewhere.
 *  Keep a bounded, transition-id-deduped replay window so a later mount drains
 *  it; the store's idempotency makes a re-delivery harmless. */
export const FEEDING_INBOUND_BUFFER_LIMIT = 64
type BufferedFrame = { peerId: string; body: FeedingDmBody }

let sender: FeedingSender | null = null
const inbound = new Set<FeedingInbound>()
const buffered: BufferedFrame[] = []

/** Called by useCourierDms with its live manager's sealed-body sender. */
export function setFeedingSender(fn: FeedingSender | null): void {
  sender = fn
}

/** False means no courier is live (or the peer has no known keys) — the caller
 *  keeps its locally committed state and reports the failure honestly. */
export async function sendFeedingBody(peerId: string, body: string): Promise<boolean> {
  if (!sender) return false
  try {
    await sender(peerId, body)
    return true
  } catch {
    return false
  }
}

/** Called by useCourierDms on every opened fc_* envelope. */
export function emitFeedingInbound(peerId: string, body: FeedingDmBody): void {
  if (!buffered.some((frame) => frame.body.t === body.t)) {
    buffered.push({ peerId, body })
    if (buffered.length > FEEDING_INBOUND_BUFFER_LIMIT) buffered.shift()
  }
  for (const listener of inbound) {
    try { listener(peerId, body) } catch { /* a UI subscriber must not fail a send */ }
  }
}

export function subscribeFeedingInbound(listener: FeedingInbound): () => void {
  inbound.add(listener)
  // Drain only to the NEW subscriber: live listeners already saw these frames.
  for (const frame of buffered) {
    try { listener(frame.peerId, frame.body) } catch { /* a UI subscriber must not fail a commit */ }
  }
  return () => { inbound.delete(listener) }
}
