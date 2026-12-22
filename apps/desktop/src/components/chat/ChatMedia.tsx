"use client";

import { useEffect, useState } from 'react'
import type { OrbitIdentity } from '@orbit/crypto'
import { ObjectImage } from '../ObjectImage'
import { GameCard } from '../cards/GameCard'
import { useObjectImage, MEDIA_RETRY_EVENT } from '../../hooks/useObjectImage'
import { PEER_ONLINE_EVENT } from '../../utils/p2pSwarm'
import { contentHashFromRef } from '../../utils/contentAddressedMedia'
import { isClickerCard } from '../../utils/cardCollection'
import { CHROME, classes } from '../../ui/tokens'
import type { CardShare } from '../../utils/cardChat'

/**
 * A seeder that never answers must not leave a chat bubble spinning forever.
 * The ladder has its own bounded ask; this is the surface-level ceiling so a
 * missed callback can still never read as "waiting" for the life of a thread.
 */
export const CHAT_MEDIA_WAIT_MS = 8_000

type MediaState = 'pending' | 'ready' | 'unavailable'

/** One retry signal for both chat media surfaces, never a polling timer. */
function useMediaRetry(): number {
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const retry = () => setNonce((n) => n + 1)
    window.addEventListener(PEER_ONLINE_EVENT, retry)
    window.addEventListener(MEDIA_RETRY_EVENT, retry)
    return () => {
      window.removeEventListener(PEER_ONLINE_EVENT, retry)
      window.removeEventListener(MEDIA_RETRY_EVENT, retry)
    }
  }, [])
  return nonce
}

/** Verified bytes win; everything else is pending for a bounded time, then explicit. */
function useBoundedMedia(ready: boolean, failed: boolean, key: string): { state: MediaState; retry: number } {
  const retry = useMediaRetry()
  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    setTimedOut(false)
    if (ready || failed) return
    const timer = setTimeout(() => setTimedOut(true), CHAT_MEDIA_WAIT_MS)
    return () => clearTimeout(timer)
  }, [key, ready, failed, retry])
  if (ready) return { state: 'ready', retry }
  return { state: failed || timedOut ? 'unavailable' : 'pending', retry }
}

export interface ChatAttachmentProps {
  url: string
  objectId?: string
  mimeType?: string
  contentHash?: string | null
  identity: OrbitIdentity | null
}

/**
 * A DM attachment paints NOTHING for missing bytes. `hideUnavailable` keeps the
 * element mounted at zero height so a verified byte arrival still promotes it —
 * no strip, no label, no spinner, not even on a terminal miss.
 */
export function ChatAttachment({ url, objectId, mimeType, contentHash, identity }: ChatAttachmentProps) {
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const key = `${objectId || ''}|${url}`
  useEffect(() => {
    setReady(false)
    setFailed(false)
  }, [key])
  const { retry } = useBoundedMedia(ready, failed, key)
  useEffect(() => {
    setFailed(false)
  }, [retry])

  return (
    <>
      <ObjectImage
        contentUrl={url}
        objectId={objectId}
        contentHash={contentHash ?? contentHashFromRef(url)}
        mimeType={mimeType}
        identity={identity}
        alt="Attached image"
        className="block h-auto w-auto max-w-[min(72vw,280px)] max-h-[360px] rounded-lg object-contain hover:opacity-90 transition-opacity"
        videoClassName="block h-auto w-auto max-w-[min(72vw,280px)] max-h-[360px] rounded-lg object-contain hover:opacity-90 transition-opacity"
        hideUnavailable
        onLoad={() => setReady(true)}
        onMediaUnavailable={() => setFailed(true)}
      />
    </>
  )
}

/**
 * A shared card is DISPLAY-ONLY. Its art is the same GameCard the Cards tab
 * uses, and only verified bytes may take it there. With no bytes only the
 * printed facts show — no state label, never the bare diamond card back
 * masquerading as a card that loaded.
 */
export function ChatCardShare({ share, identity }: { share: CardShare; identity: OrbitIdentity | null }) {
  const mediaId = share.mediaId || null
  const img = useObjectImage(mediaId, identity)
  const { state } = useBoundedMedia(Boolean(img.url), img.failed || !mediaId, `${share.id}|${mediaId || ''}`)

  if (state === 'ready') {
    return (
      <div className="w-32 sm:w-40 mb-1.5" onClick={(e) => e.stopPropagation()}>
        <GameCard
          objectId={mediaId}
          identity={identity}
          width={160}
          height={220}
          name={share.name}
          value={share.value}
          interactive={false}
          clicker={isClickerCard({ tags: share.tags })}
          footerExtra={
            <span className="text-2xs leading-tight">
              {share.tags.length > 0 && <span className="block truncate">{share.tags.join(' · ')}</span>}
              {share.description && <span className="block truncate">{share.description}</span>}
            </span>
          }
        />
      </div>
    )
  }

  return (
    <div
      className="w-32 sm:w-40 mb-1.5 rounded-lg border border-edge bg-surface-raised p-2"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="truncate text-xs font-semibold text-retro-fg" title={share.name}>{share.name}</div>
      {isClickerCard({ tags: share.tags }) && (
        <span className={classes('block text-2xs', CHROME.cardChip)} title="Found in the clicker game">clicker!</span>
      )}
      {share.tags.length > 0 && (
        <div className="truncate text-2xs text-retro-muted">{share.tags.join(' · ')}</div>
      )}
      {share.description && (
        <div className="truncate text-2xs text-retro-muted">{share.description}</div>
      )}
      <div className="text-2xs tabular-nums text-retro-muted">{share.value}</div>
    </div>
  )
}
