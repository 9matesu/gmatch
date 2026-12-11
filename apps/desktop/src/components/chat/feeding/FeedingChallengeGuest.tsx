"use client";

import { useEffect, useState } from 'react'
import type { OrbitIdentity } from '@orbit/crypto'
import { Check } from '@phosphor-icons/react'
import type { FeedingMatch } from '../../../game/feedingChallenge'
import type { FeedingChallengeApi } from '../../../hooks/useFeedingChallenge'
import { getLocalObject } from '../../../utils/p2pSwarm'
import { Button, Input } from '../../../ui/kit'
import { CHROME, COLOR, GAP, ICON, MONO, TYPE, WEIGHT, classes } from '../../../ui/styles'
import { ObjectImage } from '../../ObjectImage'
import { FeedingStage as Stage } from './FeedingStage'
import { useFeedingMedia, type FeedingMediaStatus } from './feedingMedia'

export interface FeedingChallengeGuestProps {
  api: FeedingChallengeApi
  match: FeedingMatch
  identity: OrbitIdentity | null
}

/** Small rung: the first rejection reveals the full picture as a few large
 *  blocks. The downscale/upscale happens HERE — no pixelated variant is ever
 *  sent over the wire or stored on a node. */
async function makePixelated(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob)
  const iw = bitmap.width
  const ih = bitmap.height
  if (!iw || !ih) throw new Error('empty image')
  const w = Math.min(6, iw)
  const h = Math.max(1, Math.round((ih / iw) * w))
  const small = document.createElement('canvas')
  small.width = w
  small.height = h
  const sctx = small.getContext('2d')
  if (!sctx) throw new Error('canvas unavailable')
  sctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  const out = document.createElement('canvas')
  out.width = Math.min(640, iw)
  out.height = Math.max(1, Math.round((ih / iw) * out.width))
  const octx = out.getContext('2d')
  if (!octx) throw new Error('canvas unavailable')
  octx.imageSmoothingEnabled = false
  octx.drawImage(small, 0, 0, out.width, out.height)
  return out.toDataURL('image/jpeg', 0.8)
}

function PixelatedFull({ hash }: { hash?: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    setSrc(null)
    setFailed(false)
    if (!hash) { setFailed(true); return }
    void (async () => {
      try {
        const blob = await getLocalObject(hash)
        if (!blob) throw new Error('no bytes')
        const dataUrl = await makePixelated(blob)
        if (live) setSrc(dataUrl)
      } catch {
        if (live) setFailed(true)
      }
    })()
    return () => { live = false }
  }, [hash])

  if (!src) {
    return (
      <div className={classes(MONO, TYPE.caption, COLOR.muted, 'p-3')}>
        {failed ? 'No preview' : 'Loading media…'}
      </div>
    )
  }
  return (
    <img
      src={src}
      alt="Pixelized picture"
      className="h-full w-full object-contain"
      style={{ imageRendering: 'pixelated' }}
      draggable={false}
    />
  )
}

/** One honest status per stage: only verified local bytes render a picture. */
function MediaStage({ status, children }: { status: FeedingMediaStatus; children: React.ReactNode }) {
  return (
    <Stage>
      {status === 'loading' ? (
        <div className={classes(MONO, TYPE.caption, COLOR.muted, 'p-3')}>Loading media…</div>
      ) : status === 'failed' ? (
        <div className={classes(MONO, TYPE.caption, COLOR.muted, 'p-3')}>No preview</div>
      ) : children}
    </Stage>
  )
}

/**
 * Guest side of the challenge. Only the question, the hashes and the guest's
 * OWN typed answer are ever read here: `match.answer` is host-only and is never
 * rendered, even after a reveal — the revealed PICTURE is the payoff.
 */
export function FeedingChallengeGuest({ api, match, identity }: FeedingChallengeGuestProps) {
  const [draft, setDraft] = useState('')
  const media = useFeedingMedia(match)
  const retry = match.attempts === 1 && match.lastVerdict === 'wrong'
  const message = api.error

  const answerForm = (
    <div className="shrink-0 space-y-2">
      <div className={classes('flex items-center justify-between', GAP[2])}>
        <span className={TYPE.sub}>Answer</span>
        <span className={classes(MONO, TYPE.caption, COLOR.muted)}>{2 - match.attempts} left</span>
      </div>
      <Input
        aria-label="Your answer"
        value={draft}
        maxLength={200}
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button
        variant="primary"
        className="min-h-11"
        loading={api.busy}
        disabled={!draft.trim()}
        onClick={() => {
          const text = draft.trim()
          if (!text) return
          setDraft('')
          void api.answer(match.id, text)
        }}
      >
        {retry ? 'Try again' : 'Send answer'}
      </Button>
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className={classes(CHROME.rowTile, 'flex shrink-0 items-center justify-between')}>
        <span className={CHROME.headerTitle}>{match.question}</span>
        <span className={classes(MONO, TYPE.caption, COLOR.muted)}>R{match.round}</span>
      </div>

      {match.phase === 'invited' && (
        <Button variant="primary" className="min-h-11" loading={api.busy} onClick={() => void api.accept(match.id)}>
          Accept challenge
        </Button>
      )}

      {match.phase === 'awaiting_crop' && (
        <div className={classes(MONO, TYPE.caption, COLOR.muted, 'p-3')}>Waiting for picture</div>
      )}

      {(match.phase === 'awaiting_answer' || match.phase === 'awaiting_review') && (
        <>
          {retry ? (
            <div
              key={`retry-${match.id}-${match.round}`}
              className="flex min-h-0 flex-col animate-[gg-gacha-reveal_200ms_ease-out_both] motion-reduce:animate-none"
            >
              <MediaStage status={media.full}><PixelatedFull hash={match.fullHash} /></MediaStage>
            </div>
          ) : match.cropHash ? (
            <MediaStage status={media.crop}>
              <ObjectImage objectId={match.cropHash} identity={identity} alt="Crop" className="h-full w-full object-contain" />
            </MediaStage>
          ) : (
            <Stage>
              <div className={classes(MONO, TYPE.caption, COLOR.muted, 'p-3')}>No preview</div>
            </Stage>
          )}
          {match.phase === 'awaiting_review' ? (
            <div className={classes(MONO, TYPE.caption, COLOR.muted)}>Waiting for verdict</div>
          ) : answerForm}
        </>
      )}

      {match.phase === 'revealed' && (
        <div
          key={`${match.id}-${match.round}`}
          className={classes('relative flex min-h-0 flex-col gap-2', 'animate-[gg-gacha-reveal_240ms_ease-out_both] motion-reduce:animate-none')}
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 animate-[gg-white-flash-a_420ms_ease-out_both] bg-white/60 motion-reduce:hidden" />
          <MediaStage status={media.full}>
            {match.fullHash ? (
              <ObjectImage objectId={match.fullHash} identity={identity} alt="Full picture" className="h-full w-full object-contain" />
            ) : null}
          </MediaStage>
          <span className={classes(TYPE.sub, WEIGHT.bold, 'text-success-fg')}>
            <Check className={classes(ICON.sm, 'mr-1 inline')} /> Correct
          </span>
        </div>
      )}

      {match.phase === 'round_over' && (
        <div className={classes(CHROME.warningPill, 'flex items-center justify-between')}>
          <span>Round lost</span>
          <span className={MONO}>W{match.wins} L{match.losses}</span>
        </div>
      )}

      {match.phase === 'finished' && (
        <div className={classes(CHROME.rowTile, 'flex items-center justify-between')}>
          <span className={classes(TYPE.sub, WEIGHT.bold)}>{match.wins > match.losses ? 'Match won' : 'Match lost'}</span>
          <span className={MONO}>W{match.wins} L{match.losses}</span>
        </div>
      )}

      {message && <div role="alert" className={CHROME.warningPill}>{message}</div>}
    </div>
  )
}
