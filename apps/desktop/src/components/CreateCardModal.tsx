"use client";

import { useEffect, useState } from 'react';
import { ImagePlus, Loader2, Plus, Sparkles, Tag, X } from 'lucide-react';
import type { OrbitIdentity } from '@orbit/crypto';
import { DropZone, DND_KEEPSAKE } from './DropZone';
import { CardArtwork } from './cards/CardArtwork';
import { useMediaPicker } from './media/MediaPickerModal';
import { selectionToFile, urlLooksLikeVideo, type MediaSelection } from './media/picker';
import { mediaUrlToCachedFile } from '../utils/cacheMedia';
import { resolveXStatusMedia, xStatusApiUrl } from '../utils/xVideoUrl';
import { dataUrlToFile } from '../utils/mediaData';
import { forgeMediaLocally } from '../services/mediaForge';
import {
  CLICKER_CARD_TAG, createCardFromMedia, isClickerKeepsakeUrl,
  type CanonicalCard, type CardCreationMetadata,
} from '../utils/cardCollection';
import { useCropper } from '../hooks/useCropper';
import { isCropableImage } from './CropModal';
import { playPress } from '../utils/sounds';
import { Button, Input, Textarea } from '../ui/kit';
import {
  classes, CHROME, COLOR, GAP, ICON, MONO, PADDING, PADDING_X, PADDING_Y,
  RADIUS, RECIPE, STATUS, TRACKING, TYPE, WEIGHT,
} from '../ui/tokens';

const MAX_TAGS = 8;

interface CreateCardModalProps {
  identity: OrbitIdentity | null;
  onClose: () => void;
  onCreated?: (card: CanonicalCard) => void;
  cardsNeeded?: number;
  /** Prefill from an existing image (e.g. idle gallery keepsake). */
  initialMedia?: { url: string; tags?: string[]; name?: string; clicker?: boolean } | null;
  /** Prefill from a File dropped on the window (drag an image onto the app). */
  initialFile?: File | null;
}

export function CreateCardModal({ identity, onClose, onCreated, cardsNeeded = 0, initialMedia = null, initialFile = null }: CreateCardModalProps) {
  const [file, setFile] = useState<File | null>(initialFile);
  const [url, setUrl] = useState('');
  const [name, setName] = useState(initialFile ? initialFile.name.replace(/\.[^.]+$/, '').slice(0, 80) : '');
  const [description, setDescription] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState('');
  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const { crop, cropper } = useCropper();
  const clickerOrigin = Boolean(initialMedia && (initialMedia.clicker === true || isClickerKeepsakeUrl(initialMedia.url)));

  // One-shot prefill (fresh mount per open): name/tags go straight in;
  // local-scheme media (idle-file://, blob:, data:) is fetched to a File
  // because the server can't fetch those URLs itself.
  useEffect(() => {
    if (!initialMedia) return;
    if (initialMedia.name) setName(initialMedia.name.slice(0, 80));
    const prefilled = initialMedia.tags?.length
      ? initialMedia.tags.map((t) => t.trim().toLowerCase().replace(/^#/, '').slice(0, 24)).filter(Boolean).slice(0, 8)
      : [];
    // A clicker keepsake stamps its origin onto the card as a tag, so the
    // "clicker!" badge travels with the card instead of living in this modal.
    if (clickerOrigin) prefilled.push(CLICKER_CARD_TAG);
    if (prefilled.length) setTags([...new Set(prefilled)].slice(0, 8));
    const mediaUrl = initialMedia.url;
    if (!/^(idle-file|blob|data):/.test(mediaUrl)) {
      setUrl(mediaUrl);
      return;
    }
    let cancelled = false;
    fetch(mediaUrl)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('fetch failed'))))
      .then((blob) => {
        if (cancelled || !blob.size) return;
        const ext = (blob.type.split('/')[1] || 'jpg').split('+')[0];
        setFile(new File([blob], `keepsake-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' }));
      })
      .catch(() => {
        if (!cancelled) setUrl(mediaUrl);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(url.trim() || null);
      setPreviewMime('');
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    setPreviewMime(file.type);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, url]);

  const isVideo = previewMime.startsWith('video/') || (!file && urlLooksLikeVideo(url));
  const canCreate = Boolean((file || url.trim()) && name.trim() && !creating);
  const metadata: CardCreationMetadata = { tags, description };

  // Commit one or many tags from a comma/space separated entry.
  const commitTags = (raw: string) => {
    const parts = raw.split(/[\s,]+/).map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean);
    if (parts.length === 0) return;
    setTags((current) => {
      const next = [...current];
      for (const t of parts) {
        if (next.length >= MAX_TAGS) break;
        const clean = t.slice(0, 24);
        if (clean && !next.includes(clean)) next.push(clean);
      }
      return next;
    });
    setTagInput('');
  };

  const addTag = () => commitTags(tagInput);

  const handleFiles = async (files: FileList | File[]) => {
    const next = Array.from(files)[0]
    if (!next) return
    if (isCropableImage(next)) {
      const res = await crop(next, { aspect: 'free', title: 'Crop card image' })
      if (!res) return
      setFile(res.file || next)
    } else {
      setFile(next)
    }
    setUrl('')
    setError(null)
  };

  // B7: shared picker entry alongside drag-drop. Same routing as the keepsake
  // drop: local/loopback bytes become a File (the server can't fetch them),
  // public URLs stay live links.
  const { open: openMediaPicker, picker: mediaPickerEl } = useMediaPicker({
    accept: ['image', 'video'],
    sources: ['browse', 'upload', 'url'],
    title: 'Pick card media',
  });
  const takePickerSelection = async (sel: MediaSelection) => {
    setError(null);
    if (sel.kind === 'file') {
      await handleFiles([sel.file]);
      return;
    }
    if (/^https?:/i.test(sel.url) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(sel.url)) {
      handlePasteUrl(sel.url);
      return;
    }
    const file = await selectionToFile(sel, 'keepsake');
    if (file) await handleFiles([file]);
    else setError('That media could not be read from this device. Paste a public link instead.');
  };

  // Drag a keepsake from the idle Gallery panel straight into the forge.
  const handlePayloadDrop = (type: string, payload: Record<string, unknown>) => {
    if (type !== DND_KEEPSAKE) return
    const mediaUrl = typeof payload.url === 'string' ? payload.url : ''
    if (!mediaUrl) return
    const tagList = Array.isArray(payload.tags) ? (payload.tags as string[]) : []
    const nameVal = typeof payload.name === 'string' ? payload.name : ''
    if (nameVal && !name) setName(nameVal.slice(0, 80))
    if (tagList.length) commitTags(tagList.join(','))
    if (/^(idle-file|blob|data):/.test(mediaUrl)) {
      void fetch(mediaUrl).then((r) => r.ok ? r.blob() : Promise.reject()).then((blob) => {
        const ext = (blob.type.split('/')[1] || 'jpg').split('+')[0]
        setFile(new File([blob], `keepsake-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' }))
        setUrl('')
      }).catch(() => setUrl(mediaUrl))
    } else {
      setUrl(mediaUrl)
      setFile(null)
    }
    playPress(820)
  };

  const handlePasteUrl = (value: string) => {
    const trimmed = value.trim()
    const dataFile = dataUrlToFile(trimmed, `card-${Date.now()}.jpg`)
    if (dataFile) {
      setFile(dataFile)
      setUrl('')
      setError(null)
      return
    }
    // X/Twitter status links resolve to the direct file so the preview (and
    // the forge's byte fetch) never point at an HTML page.
    if (xStatusApiUrl(trimmed)) {
      void resolveXStatusMedia(trimmed).then((resolved) => {
        if (resolved.ok) {
          setUrl(resolved.url)
          setFile(null)
          setError(null)
        } else {
          setError('That X link has no direct photo or video to add.')
        }
      })
      return
    }
    setUrl(trimmed)
    setFile(null)
    setError(null)
  };

  const handleCreate = async () => {
    if (!canCreate) return;
    if (!identity) {
      setError('You must be logged in to create a card');
      return;
    }
    setCreating(true);
    setError(null);
    setProgress(0);
    try {
      let payloadFile = file
      if (!payloadFile) {
        // Cache-first: forge a card ONLY from bytes we fetched ourselves. A
        // live-URL card dies when the host blocks hotlinks (user rule: gallery
        // and cards are cache, never a live URL).
        payloadFile = await mediaUrlToCachedFile(url.trim());
      }
      setProgress(30);
      // Cards are private media (isPublic false): the canonical card route
      // rejects posts/stories/chat/avatars as card sources.
      const forged = await forgeMediaLocally(payloadFile, identity, {
        caption: name,
        isPublic: false,
      });

      setProgress(80);
      const card = await createCardFromMedia(identity, forged.id, name, metadata);
      if (!card) throw new Error('Card creation failed');
      setProgress(100);
      onCreated?.(card);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create card');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className={classes(RECIPE.modalOverlay, 'p-3 sm:p-6')}>
      <div className={classes(CHROME.overlayPanel, 'w-full max-w-5xl max-h-[92dvh] overflow-y-auto', PADDING[4], 'sm:p-6', COLOR.fg)}>
        <div className={classes('flex items-start justify-between', GAP[4], 'mb-5')}>
          <div>
            <div className={classes('flex items-center', GAP[2], COLOR.accent, TYPE.caption, WEIGHT.heading, 'uppercase', TRACKING.wider)}>
              <Sparkles className={ICON.md} /> Card Forge
            </div>
            <h2 className={classes(TYPE.display, 'sm:text-2xl', WEIGHT.heading, 'mt-1')}>Create a unique card</h2>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} className="p-2" aria-label="Close card creator">
            <X className={ICON.md} />
          </Button>
        </div>

        {cardsNeeded > 0 && (
          <div className={classes(RADIUS.panel, STATUS.warningEdgeSoft, STATUS.warningBg, PADDING_X[3], PADDING_Y[2], TYPE.body, STATUS.warning, 'mb-4')}>
            Quick Play needs {cardsNeeded} more card{cardsNeeded === 1 ? '' : 's'}.
          </div>
        )}

        <div className="grid lg:grid-cols-[minmax(220px,0.7fr)_minmax(0,1.3fr)] gap-5">
          <div className={classes('flex flex-col items-center', GAP[3])}>
            <div className={classes('w-full max-w-[270px] aspect-[3/4.2]', RADIUS.panel, 'overflow-hidden')}>
              <CardArtwork
                objectId={null}
                src={previewUrl}
                identity={identity}
                width={210}
                height={294}
                isVideo={isVideo}
              >
                <span className={classes('absolute top-2 left-2 z-20', CHROME.cardChip)}>Chrome edition</span>
                {clickerOrigin && (
                  <span className={classes('absolute top-2 right-2 z-20', CHROME.cardChip)} title="Found in the clicker game">clicker!</span>
                )}
                <div className={classes('absolute inset-x-0 bottom-0 z-10', CHROME.cardFooter, COLOR.canvasVeil)}>
                  <div className={classes(CHROME.cardFooterTitle, 'mt-1')}>{name.trim() || 'Your Card Name'}</div>
                  <div className={classes('flex flex-wrap mt-1', GAP[1])}>
                    {(tags.length ? tags : ['your-tags']).map((tag) => (
                      <span key={tag} className={classes(TYPE.caption, RADIUS.chip, 'border', PADDING_X[1.5], 'py-0.5', COLOR.muted)}>#{tag}</span>
                    ))}
                  </div>
                  <div className={classes('mt-1 flex items-end justify-between', GAP[2])}>
                    <span className={classes(TYPE.caption, COLOR.muted, 'line-clamp-2')}>{description.trim() || 'Polished silver edge'}</span>
                    <span className={classes(TYPE.caption, MONO, WEIGHT.bold, COLOR.accent)}>VALUE TBD</span>
                  </div>
                </div>
              </CardArtwork>
            </div>
            <span className={classes(TYPE.caption, COLOR.muted)}>Live preview</span>
          </div>

          <div className="space-y-4">
            <DropZone onFiles={handleFiles} onPasteUrl={handlePasteUrl} onPayloadDrop={handlePayloadDrop} compact={false} accept="image/jpeg, image/png, image/webp, image/avif, image/gif, video/mp4, video/webm, video/quicktime, video/ogg, video/*" multiple={false}>
              <div className={classes('space-y-2 py-2')}>
                <ImagePlus className={classes('w-7 h-7 mx-auto', COLOR.accent)} />
                <p className={classes(TYPE.sub, COLOR.body)}>Drop an image or video, browse, or paste a URL</p>
                <p className={classes(TYPE.caption, COLOR.muted)}>Or drag a keepsake in from the Gallery panel. The original media stays private until you share or play it.</p>
              </div>
            </DropZone>

            <Button
              type="button"
              variant="secondary"
              onClick={() => void openMediaPicker().then((sel) => { if (sel) void takePickerSelection(sel); })}
              className={classes('w-full', COLOR.hoverAccent)}
            >
              <Plus className={ICON.sm} />
              Pick from your media, this device, or a link
            </Button>

            <div className={classes('grid sm:grid-cols-2', GAP[3])}>
              <label className={classes('space-y-1.5 sm:col-span-2')}>
                <span className={classes(TYPE.caption, WEIGHT.bold, 'uppercase', TRACKING.wider, COLOR.muted)}>Card name *</span>
                <Input value={name} onChange={(event) => setName(event.target.value.slice(0, 80))} placeholder="Give a unique name to this nice card" className="py-2.5" autoFocus />
              </label>
              <label className={classes('space-y-1.5 sm:col-span-2')}>
                <span className={classes(TYPE.caption, WEIGHT.bold, 'uppercase', TRACKING.wider, COLOR.muted)}>Description</span>
                <Textarea value={description} onChange={(event) => setDescription(event.target.value.slice(0, 240))} placeholder="What's all that about? Describe your gooning material if you feel like so." rows={3} className="py-2.5" />
              </label>
              <div className={classes('sm:col-span-2 space-y-1.5')}>
                <span className={classes(TYPE.caption, WEIGHT.bold, 'uppercase', TRACKING.wider, COLOR.muted)}>Tags <span className="normal-case font-normal">({tags.length}/{MAX_TAGS}). Comma or space separated</span></span>
                <div className={classes('flex', GAP[2])}>
                  <div className="relative flex-1"><Tag className={classes('absolute left-3 top-3', ICON.md, COLOR.muted)} /><Input value={tagInput} maxLength={MAX_TAGS * 25} onChange={(event) => setTagInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); addTag(); } }} onBlur={() => { if (tagInput.trim()) addTag(); }} placeholder="futa, bbc, BWNO, hentai" className="pl-9 py-2.5" /></div>
                  <Button type="button" variant="secondary" onClick={addTag} disabled={tags.length >= MAX_TAGS || !tagInput.trim()} aria-label="Add tag"><Plus className={ICON.md} /></Button>
                </div>
                <div className={classes('flex flex-wrap min-h-6', GAP[1.5])}>{tags.map((tag) => <Button type="button" key={tag} variant="ghost" size="sm" onClick={() => setTags((current) => current.filter((item) => item !== tag))} className={classes(RADIUS.pill, TYPE.caption, COLOR.body)}>#{tag} x</Button>)}</div>
              </div>
            </div>

            {creating && <div className={classes('space-y-1', TYPE.caption, COLOR.muted)}><div className="flex justify-between"><span>Forging card...</span><span>{progress}%</span></div><div className={classes('h-1.5', RECIPE.hpBar)}><div className="h-full bg-retro-accent transition" style={{ width: `${progress}%` }} /></div></div>}
            {error && <div className={classes(RADIUS.panel, STATUS.dangerEdge, STATUS.dangerBg, PADDING_X[3], PADDING_Y[2], TYPE.body, STATUS.danger)}>{error}</div>}
            <div className={classes('flex justify-end', GAP[2], 'pt-1')}>
              <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
              <Button type="button" variant="primary" onClick={handleCreate} disabled={!canCreate} className={classes('flex items-center', GAP[2], WEIGHT.heading)}>{creating ? <Loader2 className={classes(ICON.md, 'animate-spin')} /> : <Sparkles className={ICON.md} />} {creating ? 'Creating...' : 'Create Card'}</Button>
            </div>
          </div>
        </div>
      </div>
      {cropper}
      {mediaPickerEl}
    </div>
  );
}
