"use client";

import { useEffect, useRef, useState } from 'react'
import type { OrbitIdentity } from '@orbit/crypto'
import { Check, Image as ImageIcon, X } from '@phosphor-icons/react'
import type { FeedingMatch } from '../../../game/feedingChallenge'
import type { FeedingChallengeApi } from '../../../hooks/useFeedingChallenge'
import { announceHeldObjects, registerLocalObject, sha256HexBlob } from '../../../utils/p2pSwarm'
import { Button, Input, Textarea } from '../../../ui/kit'
import { CHROME, COLOR, GAP, ICON, MONO, TYPE, WEIGHT, classes } from '../../../ui/styles'
import { CropModal, isCropableImage, type CropResult } from '../../CropModal'
import { DropZone } from '../../DropZone'
import { ObjectImage } from '../../ObjectImage'
import { FeedingStage as Stage } from './FeedingStage'

export interface FeedingChallengeHostProps {
  api: FeedingChallengeApi
  /** `null` opens the invite form; a host record resumes its own flow. */
  match: FeedingMatch | null
  /** Peer to challenge. Empty renders a peer field in the invite form. */
  peerId: string
  identity: OrbitIdentity | null
  onStarted?: (matchId: string) => void
  /** The shell stands its Escape down while the crop dialog is up. */
  onCropOpenChange?: (open: boolean) => void
}

/**
 * Host side of the challenge. The hidden answer is typed here, stored on THIS
 * replica by the core reducer and never placed in a wire body: the guest record
 * has no `answer` field at all. Bytes are content-addressed locally before the
 * invite lands, so the guest can resolve the crop without any server upload.
 */
export function FeedingChallengeHost({
  api, match, peerId, identity, onStarted, onCropOpenChange,
}: FeedingChallengeHostProps) {
  const [peer, setPeer] = useState(peerId)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [fullFile, setFullFile] = useState<File | null>(null)
  const [cropFile, setCropFile] = useState<File | null>(null)
  const [cropPreview, setCropPreview] = useState<string | null>(null)
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  const [cropOpen, setCropOpen] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const urlRef = useRef<string | null>(null)
  const cropChangeRef = useRef(onCropOpenChange)
  cropChangeRef.current = onCropOpenChange

  useEffect(() => { if (peerId) setPeer(peerId) }, [peerId])
  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    cropChangeRef.current?.(false)
  }, [])

  const openCrop = (open: boolean) => {
    setCropOpen(open)
    cropChangeRef.current?.(open)
  }

  const acceptFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    const url = URL.createObjectURL(file)
    urlRef.current = url
    setFullFile(file)
    setCropFile(null)
    setCropPreview(null)
    setCropSrc(url)
    openCrop(isCropableImage(file))
  }

  const onCropDone = async (result: CropResult) => {
    const file = result.file ?? await (async () => {
      try {
        const blob = await (await fetch(result.dataUrl)).blob()
        return new File([blob], 'crop.jpg', { type: blob.type || 'image/jpeg' })
      } catch {
        return null
      }
    })()
    if (file) {
      setCropFile(file)
      setCropPreview(result.dataUrl)
    }
    openCrop(false)
  }

  const submit = async () => {
    const to = match?.peerId || peer.trim()
    setLocalError(null)
    if (!to) { setLocalError('Choose a peer'); return }
    if (!fullFile || !cropFile || !question.trim()) { setLocalError('Question and picture are required'); return }
    const fullHash = await sha256HexBlob(fullFile)
    const cropHash = await sha256HexBlob(cropFile)
    registerLocalObject(fullHash, fullFile)
    registerLocalObject(cropHash, cropFile)
    // The guest has no node row to read: advertise the content we just seeded
    // so its verified WANT is answered without waiting for a roster wave.
    announceHeldObjects()
    if (match) {
      // The crop is sent ONLY after the guest accepts: the invite lands first,
      // then this button becomes the host's "send picture" step.
      await api.crop(match.id, cropHash, fullHash)
      return
    }
    const id = await api.invite(to, question.trim(), answer.trim())
    if (id) onStarted?.(id)
  }

  const message = api.error ?? localError
  const phase = match?.phase
  const preview = cropPreview || cropSrc

  if (phase === 'awaiting_answer' || phase === 'awaiting_review' || phase === 'revealed' || phase === 'round_over' || phase === 'finished') {
    const reveal = phase === 'revealed' || phase === 'round_over' || phase === 'finished'
    const fullId = match?.fullHash || match?.cropHash
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className={classes(CHROME.rowTile, 'flex shrink-0 items-center justify-between')}>
          <span className={CHROME.headerTitle}>{match?.question}</span>
          <span className={classes(MONO, TYPE.caption, COLOR.muted)}>R{match?.round}</span>
        </div>
        {reveal ? (
          <div
            key={`${match?.id}-${match?.round}`}
            className={classes('relative flex min-h-0 flex-col gap-2', 'animate-[gg-gacha-reveal_240ms_ease-out_both] motion-reduce:animate-none')}
          >
            {phase === 'revealed' && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 animate-[gg-white-flash-a_420ms_ease-out_both] bg-white/60 motion-reduce:hidden" />
            )}
            <Stage>
              {fullId ? (
                <ObjectImage objectId={fullId} identity={identity} alt="Full picture" className="h-full w-full object-contain" />
              ) : null}
            </Stage>
            <div className={classes('flex items-center justify-between', GAP[2])}>
              <span className={classes(TYPE.sub, WEIGHT.bold, phase === 'revealed' ? 'text-success-fg' : 'text-danger-fg')}>
                {phase === 'finished'
                  ? (match?.wins ?? 0) > (match?.losses ?? 0) ? 'Match won' : 'Match lost'
                  : phase === 'revealed' ? 'Correct' : 'Round lost'}
              </span>
              {(phase === 'revealed' || phase === 'round_over') && (
                <Button variant="primary" size="sm" className="min-h-11" loading={api.busy} onClick={() => match && api.advance(match.id)}>
                  Next round
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            <Stage>
              {match?.cropHash ? (
                <ObjectImage objectId={match.cropHash} identity={identity} alt="Crop" className="h-full w-full object-contain" />
              ) : null}
            </Stage>
            {phase === 'awaiting_review' ? (
              <div className="space-y-2">
                <div className={classes(MONO, TYPE.caption, COLOR.muted)}>Answer</div>
                <div className={classes(TYPE.base, WEIGHT.semibold, COLOR.fg)}>{match?.lastAnswer}</div>
                <div className={classes('flex', GAP[2])}>
                  <Button variant="primary" className="min-h-11" loading={api.busy} onClick={() => match && api.verdict(match.id, true)}>
                    <Check className={ICON.sm} /> Approve
                  </Button>
                  <Button variant="danger" className="min-h-11" disabled={api.busy} onClick={() => match && api.verdict(match.id, false)}>
                    <X className={ICON.sm} /> Reject
                  </Button>
                </div>
              </div>
            ) : (
              <div className={classes(MONO, TYPE.caption, COLOR.muted)}>Waiting for answer</div>
            )}
          </>
        )}
        {message && <div role="alert" className={CHROME.warningPill}>{message}</div>}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <DropZone
        compact
        onFiles={(files) => acceptFile(Array.from(files)[0])}
        onPasteUrl={(url) => {
          void (async () => {
            try {
              const blob = await (await fetch(url)).blob()
              acceptFile(new File([blob], 'pasted', { type: blob.type || 'image/png' }))
            } catch {
              setLocalError('Could not read the pasted link')
            }
          })()
        }}
      >
        <div className={classes('flex items-center justify-center', GAP[2])}>
          <ImageIcon className={ICON.md} aria-hidden="true" />
          <span className={TYPE.sub}>Picture</span>
        </div>
      </DropZone>
      {preview && (
        <Stage>
          <img src={preview} alt="Selected picture" className="h-full w-full object-contain" onError={(e) => { e.currentTarget.style.display = 'none' }} />
        </Stage>
      )}
      {!match && (
        <label className="block space-y-1">
          <span className={TYPE.sub}>Peer</span>
          <Input aria-label="Peer" value={peer} onChange={(e) => setPeer(e.target.value)} />
        </label>
      )}
      <label className="block space-y-1">
        <span className={TYPE.sub}>Question</span>
        <Input aria-label="Question" value={question} maxLength={500} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className={classes('flex items-center justify-between', GAP[2])}>
          <span className={TYPE.sub}>Hidden answer</span>
          <span className={CHROME.badge}>Host only</span>
        </span>
        <Textarea aria-label="Hidden answer" rows={2} value={answer} maxLength={200} onChange={(e) => setAnswer(e.target.value)} />
      </label>
      <Button
        variant="primary"
        className="min-h-11"
        loading={api.busy}
        disabled={match?.phase === 'invited'}
        onClick={() => void submit()}
      >
        {match ? (match.phase === 'awaiting_crop' ? 'Send picture' : 'Waiting for guest') : 'Send challenge'}
      </Button>
      {message && <div role="alert" className={CHROME.warningPill}>{message}</div>}
      {cropOpen && cropSrc && (
        <CropModal src={cropSrc} onCancel={() => openCrop(false)} onDone={(result) => void onCropDone(result)} />
      )}
    </div>
  )
}
