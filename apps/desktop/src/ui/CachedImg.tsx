import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { cachedImageFor, devFetchable, firstValidImage, probeImage, resolveImage } from '../services/imageCache'
import { resolveMediaUrl } from '../utils/media'
import { thumbUrl } from '../utils/thumb'
import { isThumbEligible } from '../utils/mediaThumb'
import { useMediaThumb } from '../hooks/useMediaThumb'

/**
 * Ceiling for the picture race. `resolveImage` normally settles in one IPC
 * round-trip, but a host with no timeout can hang; the race must never leave a
 * tile painting nothing (or spinning) forever.
 */
const REMOTE_RESOLVE_CAP_MS = 8_000

interface CachedImgProps extends ImgHTMLAttributes<HTMLImageElement> {
  src: string
  /** Shown when the (cached or remote) source fails to load. */
  fallbackSrc?: string
  /** Fired true when the img starts loading, false once it has loaded/failed. */
  onLoadingChange?: (loading: boolean) => void
  /**
   * Render a SMALL copy instead of the full-size original. Two owners, one
   * decision: `gmcache://` pictures use the main-process thumbnailer
   * (`gmcache://thumb/<key>`); `blob:` / `vault://` / loopback media get a
   * bounded renderer thumbnail (`utils/mediaThumb.ts`). Dense grids (cache
   * viewer, tag browser, gallery) should ask for this: a full-size booru is
   * several MB of decoded bitmap per tile.
   */
  thumb?: boolean
}

/**
 * <img> that races the encrypted main-process cache against a direct remote
 * load and paints whichever VALID image arrives first. Viewport-gated via
 * native IntersectionObserver so a long feed never decodes 50+ pictures at
 * once. A descriptor (`magnet:` / `urn:`) is never mounted as a bare <img>:
 * the signed object ladder owns those rows.
 */
export default function CachedImg({ src: rawSrc, fallbackSrc, onError, onLoadingChange, onLoad, thumb, ...rest }: CachedImgProps) {
  // Normalize first: relative paths and bare object ids against the API base
  // (a raw uuid would fire a file:// request -> ERR_FILE_NOT_FOUND).
  const src = resolveMediaUrl(rawSrc)
  const isLocal = /^(gmcache|idle-file|vault|blob|data):/i.test(src)
  const raw = rawSrc.trim()
  // A descriptor is NOT a renderable <img> source. resolveMediaUrl maps a urn
  // to /api/objects/<id>; mounting that unauthenticated path fires a doomed
  // request and a visible broken resource. ObjectImage resolves these rows
  // through the signed / content-addressed ladder instead.
  const isDescriptor = /^(magnet:|urn:)/i.test(raw)
  // The session map answers BEFORE the first paint: a picture whose bytes are
  // already cached mounts straight on gmcache:// instead of flashing the
  // remote URL and swapping a frame later (the "instant image" path).
  const warm = isLocal ? src : cachedImageFor(src)
  const [display, setDisplay] = useState<string>(isDescriptor ? '' : (warm ?? (isLocal ? src : '')))
  const [inView, setInView] = useState<boolean>(!!warm || isLocal || rest.loading === 'eager')
  // Our own node's /api/objects/<id> is served by THIS machine, not a hotlink:
  // main does not re-fetch it, so racing it against a cache lookup would only
  // blank a warm avatar. Only external provider URLs need the byte race.
  const isNodeObject = /\/api\/objects\//i.test(raw) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(raw)
  // The media vault serves verified local bytes over a loopback HTTP URL; it
  // is local storage, not a provider hotlink, so it must paint immediately.
  const isLoopback = /^https?:\/\/(127\.|localhost|\[::1\])/i.test(src)
  const remoteEligible = !isLocal && !isDescriptor && /^https?:/i.test(src) && !isNodeObject && !isLoopback
  const imgRef = useRef<HTMLImageElement | null>(null)

  // Thumbnail ladder. `display` stays the RAW winning source; the small copy
  // is derived at render time so the two owners never disagree about which
  // url is shown. Generation is viewport-gated too: an offscreen tile must
  // not spend a decode on a thumbnail nobody is looking at.
  const cacheThumb = thumb ? thumbUrl(display) : undefined
  const cacheThumbed = Boolean(cacheThumb && cacheThumb !== display)
  const generated = useMediaThumb(display || null, Boolean(thumb) && inView)
  const paintSrc = !thumb
    ? display
    : cacheThumbed
      ? (cacheThumb as string)
      : generated.url ?? display
  // An eligible thumbnail still owed: paint nothing rather than decode the
  // full-size original and swap a frame later.
  const thumbPending = Boolean(
    thumb && inView && display && !cacheThumbed && isThumbEligible(display) && generated.pending,
  )
  const [thumbFailed, setThumbFailed] = useState(false)
  // One terminal owner for both the race and the visible <img>: a source that
  // already failed is never retried, and onError fires exactly once.
  const failedSources = useRef<Set<string>>(new Set())
  const terminal = useRef(false)
  const fallbackRef = useRef(false)
  const [hidden, setHidden] = useState(false)
  const [fallbackActive, setFallbackActive] = useState(false)
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  const fallbackSrcRef = useRef(fallbackSrc)
  fallbackSrcRef.current = fallbackSrc

  const fail = (bad?: string) => {
    if (terminal.current) return
    if (bad && !fallbackRef.current) {
      if (failedSources.current.has(bad)) return
      failedSources.current.add(bad)
    }
    const fb = fallbackSrcRef.current
    if (fb && !fallbackRef.current && !failedSources.current.has(fb)) {
      failedSources.current.add(fb)
      fallbackRef.current = true
      setFallbackActive(true)
      return
    }
    terminal.current = true
    setHidden(true)
    onErrorRef.current?.(undefined as never)
  }
  const failRef = useRef(fail)
  failRef.current = fail

  useEffect(() => {
    // Reset on a different SOURCE, never on the painted url: resetting when
    // the race winner lands would re-arm the failed thumbnail and loop.
    terminal.current = false
    fallbackRef.current = false
    failedSources.current.clear()
    setThumbFailed(false)
    setHidden(false)
    setFallbackActive(false)
  }, [src])

  const chosen = thumbFailed ? display : paintSrc
  const shownSrc = fallbackActive && fallbackSrc ? fallbackSrc : chosen
  // Nothing is painted while the race is unresolved, or after a total miss.
  const finalSrc = hidden || !shownSrc ? undefined : shownSrc

  // Consumers (the story ring avatars) need to know "still decoding" vs
  // "painted" — without this a caller literally cannot tell an empty box from
  // a loaded picture.
  const notifyRef = useRef(onLoadingChange)
  notifyRef.current = onLoadingChange
  useEffect(() => {
    if (!display) return
    notifyRef.current?.(true)
  }, [display])

  // Viewport gate: a long feed mounts 50+ of these, and decoding them all up
  // front is the exact CPU/RAM spike the cache exists to avoid. Only resolve
  // once the element is near the viewport (or the caller asked for eager).
  useEffect(() => {
    if (inView) return
    const el = imgRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true)
          obs.disconnect()
        }
      },
      { rootMargin: '400px 0px' }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [inView])

  useEffect(() => {
    if (!inView) return
    let live = true
    if (isDescriptor) {
      // No node path, no hotlink: the honest no-image state, no spinner.
      failRef.current()
      return
    }
    if (isLocal) {
      setDisplay(src)
      return
    }
    const justWarmed = cachedImageFor(src)
    if (justWarmed) {
      setDisplay(justWarmed)
      return
    }
    if (!remoteEligible) {
      // This node's own object stream paints immediately (see above).
      setDisplay(src)
      return
    }
    setDisplay('')
    const localBytes = async (): Promise<string | null> => {
      try {
        const cached = await resolveImage(src)
        // resolveImage falls through to the remote url on a cache miss; that
        // is NOT local bytes, so the remote lane owns it.
        return cached && cached !== src ? cached : null
      } catch {
        return null
      }
    }
    const remoteBytes = () => probeImage(devFetchable(src) ?? src)
    void firstValidImage([localBytes, remoteBytes], { capMs: REMOTE_RESOLVE_CAP_MS })
      .then((winner) => {
        if (!live) return
        if (winner) {
          setDisplay(winner)
          return
        }
        // Both lanes failed — no broken <img>, no infinite spinner. The
        // caller's onError removes the row / paints its offline slot.
        failRef.current()
      })
    return () => { live = false }
  }, [src, inView, isDescriptor, isLocal, remoteEligible])

  return (
    <img
      ref={imgRef}
      src={thumbPending ? undefined : finalSrc || undefined}
      decoding="async"
      {...rest}
      onLoad={(e) => {
        notifyRef.current?.(false)
        onLoad?.(e)
      }}
      onError={(e) => {
        // A failed THUMBNAIL is not a failed picture: drop to the full original.
        if (thumb && !thumbFailed && paintSrc && paintSrc !== display) {
          setThumbFailed(true)
          return
        }
        fail(finalSrc)
      }}
    />
  )
}
