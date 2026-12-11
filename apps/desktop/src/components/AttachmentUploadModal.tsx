"use client";

/**
 * Chat attachment entry point, unified on the shared media picker.
 *
 * This modal used to be a second, parallel upload UI (its own camera/upload/
 * URL modes). Now the picker owns selection — Browse keepsakes, Upload,
 * URL (X links resolve to direct media there), Camera — and this shell owns
 * only what is chat-specific: crop an image, forge it locally (zero-media
 * P2P path), and hand the AttachmentResult to the composer. Files/links
 * pasted in the composer arrive pre-seeded and land on the same confirm
 * step, so there is still one upload path.
 */

import { useState, useCallback, useRef, useEffect } from 'react'
import { orbitFetch } from '../utils/api'
import { contentHash } from '../utils/media'
import { dataUrlToFile } from '../utils/mediaData'
import { useCropper } from '../hooks/useCropper'
import { isCropableImage } from './CropModal'
import { forgeMediaLocally } from '../services/mediaForge'
import { MediaPickerPanel } from './media/MediaPickerModal'
import { selectionToFile, urlLooksLikeVideo, type MediaSelection } from './media/picker'
import { resolveXStatusMedia, xStatusApiUrl } from '../utils/xVideoUrl'
import { mediaUrlToCachedFile } from '../utils/cacheMedia'
import { CircleNotch, X } from '@phosphor-icons/react'
import { useOverlayLayer } from '../ui/kit'

interface IdentityLike {
  orbitId: string
  publicKeyHex: string
  privateKeyHex: string
  encryptionPubHex?: string
  encryptionPrivHex?: string
}

export interface AttachmentResult {
  id: string
  url: string
  isVideo: boolean
}

interface AttachmentUploadModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: (attachment: AttachmentResult) => void
  identity: IdentityLike | null
  title?: string
  recipientId?: string
  recipients?: string[]
  /**
   * Files handed in from outside the modal (the chat composer's paste
   * handler). They skip the picker and land on the confirm step, cropped
   * and previewed exactly like a picked file.
   */
  initialFiles?: File[]
  /**
   * A pasted image LINK. Lands on the confirm step prefilled (X status
   * links resolved to their direct media first), so the player confirms
   * before anything is fetched for upload.
   */
  initialUrl?: string
}

export function AttachmentUploadModal({
  isOpen,
  onClose,
  onSuccess,
  identity,
  title = 'Attach Image or Video',
  recipientId,
  recipients,
  initialFiles,
  initialUrl,
}: AttachmentUploadModalProps) {
  const [urlInput, setUrlInput] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [hasFile, setHasFile] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<File | null>(null)
  const { crop, cropper } = useCropper()
  const { zIndex } = useOverlayLayer(isOpen, onClose, 'var(--z-lightbox)')

  useEffect(() => {
    if (!isOpen) {
      setUrlInput('')
      setPreview(null)
      fileRef.current = null
      setHasFile(false)
      setError(null)
    }
  }, [isOpen])

  const ingestFile = useCallback(async (raw: File) => {
    let file = raw
    if (isCropableImage(file)) {
      const res = await crop(file, { aspect: 'free', title: 'Crop attachment' })
      if (!res) return false
      if (res.file) file = res.file
    }
    fileRef.current = file
    setHasFile(true)
    setError(null)
    setUrlInput('')
    if (file.type.startsWith('video/')) {
      try { setPreview(URL.createObjectURL(file)) } catch { setPreview(null) }
    } else {
      const reader = new FileReader()
      reader.onload = () => setPreview(typeof reader.result === 'string' ? reader.result : null)
      reader.readAsDataURL(file)
    }
    return true
  }, [crop])

  const ingestLink = useCallback((value: string) => {
    const trimmed = value.trim()
    if (!trimmed) return
    setUrlInput(trimmed)
    setError(null)
    const dataFile = dataUrlToFile(trimmed, `attachment-${Date.now()}.jpg`)
    if (dataFile) {
      fileRef.current = dataFile
      setHasFile(true)
      setPreview(trimmed)
      return
    }
    fileRef.current = null
    setHasFile(false)
    setPreview(trimmed)
  }, [])

  // Pre-seeded paste: files skip the picker onto the confirm step; a link
  // resolves (X) and also lands there — nothing uploads before confirm.
  const initialKey = initialFiles?.length ? initialFiles.map((f) => `${f.name}:${f.size}`).join('|') : ''
  useEffect(() => {
    if (!isOpen || !initialFiles || initialFiles.length === 0) return
    void ingestFile(initialFiles[0])
  }, [isOpen, initialKey, ingestFile])

  useEffect(() => {
    if (!isOpen || !initialUrl || initialFiles?.length) return
    if (xStatusApiUrl(initialUrl)) {
      void resolveXStatusMedia(initialUrl).then((resolved) => {
        if (resolved.ok) ingestLink(resolved.url)
        else setError('That X link has no direct photo or video to add.')
      })
      return
    }
    ingestLink(initialUrl)
  }, [isOpen, initialUrl, ingestLink])

  const submit = useCallback(async () => {
    if (uploading || !identity) return
    const file = fileRef.current
    const link = urlInput.trim() || (preview && (preview.startsWith('http://') || preview.startsWith('https://')) ? preview : null)
    if (!file && !link && !preview) return

    setUploading(true)
    setError(null)
    try {
      const recipientList = recipients || (recipientId ? [recipientId] : [])
      const recipientStr = recipientList.length > 0 ? recipientList.join(',') : undefined

      // Zero-media P2P path: seed into swarm + register metadata (no 422).
      // Link-only picks fetch their bytes cache-first so the sealed body
      // carries a content address the peer can verify.
      let payloadFile: File | null = file
      if (!payloadFile && link) {
        try { payloadFile = await mediaUrlToCachedFile(link) } catch { payloadFile = null }
      }
      if (!payloadFile && preview?.startsWith('data:')) {
        payloadFile = dataUrlToFile(preview, `attachment-${Date.now()}.jpg`)
      }
      if (payloadFile) {
        const forged = await forgeMediaLocally(payloadFile, identity, {
          isPublic: false,
          isChat: true,
          recipients: recipientStr,
        })
        onSuccess({
          id: forged.id,
          url: `/api/objects/${forged.id}`,
          isVideo: payloadFile.type.startsWith('video/') || urlLooksLikeVideo(payloadFile.name),
        })
        onClose()
        return
      }

      const form = new FormData()
      if (file) {
        form.append('image', file, file.name || `attachment-${Date.now()}.jpg`)
      } else if (link) {
        form.append('url', link)
      } else {
        const f = preview ? dataUrlToFile(preview, `attachment-${Date.now()}.jpg`) : null
        if (f) form.append('image', f)
      }
      form.append('content_hash', await contentHash(file || new File([], '')))
      form.append('is_story', 'false')
      form.append('is_chat', 'true')
      if (recipientList.length > 0) {
        form.append('recipients', recipientList.join(','))
      }

      const res = await orbitFetch('/api/objects', { method: 'POST', body: form }, identity)
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`)
      if (!data?.id) throw new Error('Upload succeeded without an attachment id')
      onSuccess({
        id: data.id,
        url: `/api/objects/${data.id}`,
        isVideo: file?.type.startsWith('video/') || urlLooksLikeVideo(link || ''),
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }, [identity, onClose, onSuccess, preview, urlInput, uploading, recipientId, recipients])

  const handlePick = useCallback(async (sel: MediaSelection) => {
    if (sel.kind === 'file') {
      if (await ingestFile(sel.file)) void submit()
      return
    }
    // URL picks land as bytes (resolved + fetched by the shared converter),
    // then the same crop/forge path as a dropped file.
    const file = await selectionToFile(sel, 'attachment')
    if (file) {
      if (await ingestFile(file)) void submit()
      return
    }
    // Unfetchable as bytes (hotlink wall): keep the link confirm step so the
    // server-fetch fallback in submit still gets its chance.
    ingestLink(sel.url)
  }, [ingestFile, ingestLink, submit])

  if (!isOpen) return null

  const seeded = hasFile || !!preview
  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      style={{ zIndex }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-surface-raised border border-edge rounded-xl max-w-lg w-full overflow-hidden shadow-2xl space-y-4 p-5 max-h-[92dvh] overflow-y-auto styled-scrollbar">
        {seeded ? (
          <>
          <div className="flex items-center justify-between border-b border-edge pb-3">
            <h2 className="text-xs font-black text-retro-fg tracking-wider">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close attachment picker"
              className="min-h-11 min-w-11 p-1 rounded-md hover:bg-glass-w8 text-retro-muted hover:text-retro-fg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3">
            {urlLooksLikeVideo(preview || '') || fileRef.current?.type.startsWith('video/') ? (
              <video src={preview || undefined} controls muted playsInline className="w-full max-h-64 rounded-lg bg-retro-bg" onError={(e) => { e.currentTarget.style.display = 'none' }} />
            ) : (
              <img src={preview || undefined} alt="Attachment preview" className="w-full max-h-64 object-contain rounded-lg bg-retro-bg" onError={(e) => { e.currentTarget.style.display = 'none' }} />
            )}
            {error && (
              <p role="alert" className="text-xs font-bold text-danger-fg bg-danger border border-danger rounded-xl px-3 py-2">{error}</p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => void submit()}
                className="flex-1 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-retro-accent text-retro-accent-text font-bold text-xs py-2.5 hover:brightness-110 disabled:opacity-50 cursor-pointer"
              >
                {uploading ? <CircleNotch className="w-4 h-4 animate-spin" /> : null}
                Attach
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => { setHasFile(false); setPreview(null); setUrlInput(''); fileRef.current = null; setError(null) }}
                className="min-h-11 rounded-xl border border-edge px-3 py-2.5 text-xs font-bold text-retro-muted hover:text-retro-fg cursor-pointer"
              >
                Pick another
              </button>
            </div>
          </div>
          </>
        ) : (
          <>
            {error && (
              <p role="alert" className="text-xs font-bold text-danger-fg bg-danger border border-danger rounded-xl px-3 py-2">{error}</p>
            )}
            <MediaPickerPanel
              options={{ accept: ['image', 'video'], sources: ['browse', 'upload', 'url', 'camera'], title }}
              onPick={(sel) => void handlePick(sel)}
              onClose={onClose}
            />
          </>
        )}
      </div>
      {cropper}
    </div>
  )
}
