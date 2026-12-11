/**
 * Fetch a media URL's BYTES before a card is forged from it. A card whose
 * source is a live URL breaks the moment the host rotates tokens or blocks
 * hotlinks — the rule is: what enters the gallery/cards is cached bytes.
 *
 * Electron: `cacheImage` populates main-process RAM and returns a
 * `gmcache://` URL, which is fetchable + CORS-enabled (privileged scheme).
 * Vite dev: cross-origin byte fetches die on CORS — `devFetchable` maps the
 * URL onto a same-origin proxy path (/px, /booru/*, /rg-media).
 * Anything else (same-origin /api/objects, data:, blob:) is fetched directly.
 */
import { devFetchable } from '../services/imageCache'
import { vaultHttpUrl, vaultGet } from '../services/vault'
import { resolveVideoMime, sniffFileHead } from './media'
import { resolveXStatusMedia, xStatusApiUrl } from './xVideoUrl'

interface CacheBridge { cacheImage?: (url: string) => Promise<{ local?: string } | null> }
const bridge = (): CacheBridge | null =>
  (typeof window !== 'undefined' ? (window as unknown as { gmatch?: CacheBridge }).gmatch ?? null : null)

export async function mediaUrlToCachedFile(url: string): Promise<File> {
  const original = url.trim()
  let source = original
  // An X/Twitter status page is not media bytes: resolve it to the direct
  // file first, or every downstream fetch lands on HTML and the forge fails.
  if (xStatusApiUrl(source)) {
    const resolved = await resolveXStatusMedia(source)
    if (!resolved.ok) throw new Error('That X link has no direct media to cache.')
    source = resolved.url
  }
  if (source.startsWith('vault://')) {
    try {
      const http = await vaultHttpUrl(source)
      if (http) {
        source = http
      } else {
        const stored = await vaultGet(source)
        if (stored && !stored.startsWith('vault://')) source = stored
      }
    } catch {
      /* fall through */
    }
  }
  const b = bridge()
  if (b?.cacheImage && /^https?:/i.test(source)) {
    try {
      const res = await b.cacheImage(source)
      if (res?.local) source = String(res.local)
    } catch {
      /* fall back to dev proxy / direct fetch below */
    }
  } else if (isDev() && /^https?:/i.test(source)) {
    const proxied = devFetchable(source)
    if (proxied) source = proxied
  }
  try {
    const res = await fetch(source, { referrerPolicy: 'no-referrer' })
    if (!res.ok) throw new Error(`source responded ${res.status}`)
    const blob = await res.blob()
    let mime = blob.type || ''
    if (!mime || mime === 'application/octet-stream') {
      // Extension sniff covers the common cases; magic bytes catch
      // extension-less vault keys (e.g. <hash>.img holding MP4 bytes) so
      // video is never mislabeled image/jpeg.
      const extMatch = source.match(/\.(jpe?g|png|gif|webp|avif|bmp|mp4|m4v|webm|mov|mkv|ogv|ogg)(\?|#|$)/i)
      if (extMatch) {
        const ext = extMatch[1].toLowerCase()
        mime = resolveVideoMime({ type: mime, name: `x.${ext}` })
          || (ext === 'jpg' ? 'image/jpeg' : ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`)
      } else {
        mime = resolveVideoMime({ type: mime, name: source, bytes: await sniffFileHead(blob).catch(() => null) })
          || 'image/jpeg'
      }
    }
    if (blob.size === 0 || (!mime.startsWith('image/') && !mime.startsWith('video/'))) {
      throw new Error('not cacheable media')
    }
    const ext = (mime.split('/')[1] || 'jpg').split('+')[0]
    return new File([blob], `media-${Date.now()}.${ext}`, { type: mime })
  } catch {
    // Local-only refs (vault://, gmcache://, idle-file:, loopback http) can
    // reach here when `vaultHttpUrl` yields no fetchable loopback URL for a
    // large/streamed video and `vaultGet` hands back another vault:// string.
    // The picker's Browse path resolves the SAME bytes through
    // `resolveFreshLocalUrl`; reuse it so a repost from the vault works
    // without the caller having to attach a File. Honest: if it yields
    // nothing or the fetch fails, the original error still throws.
    if (/^(vault|gmcache|idle-file):/i.test(original) || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(original)) {
      try {
        const { resolveFreshLocalUrl } = await import('../services/keepsake')
        const kind: 'video' | 'image' = /\.(mp4|m4v|webm|mov)(?:[?#]|$)/i.test(original) ? 'video' : 'image'
        const fresh = await resolveFreshLocalUrl({ url: original, kind })
        if (fresh) {
          const res = await fetch(fresh, { referrerPolicy: 'no-referrer' })
          if (res.ok) {
            const blob = await res.blob()
            let mime = blob.type || ''
            if (!mime || mime === 'application/octet-stream') {
              const extMatch = fresh.match(/\.(jpe?g|png|gif|webp|avif|bmp|mp4|m4v|webm|mov|mkv|ogv|ogg)(\?|#|$)/i)
              if (extMatch) {
                const ext = extMatch[1].toLowerCase()
                mime = resolveVideoMime({ type: mime, name: `x.${ext}` })
                  || (ext === 'jpg' ? 'image/jpeg' : ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`)
              } else {
                mime = resolveVideoMime({ type: mime, name: fresh, bytes: await sniffFileHead(blob).catch(() => null) })
                  || 'image/jpeg'
              }
            }
            if (blob.size > 0 && (mime.startsWith('image/') || mime.startsWith('video/'))) {
              const ext = (mime.split('/')[1] || 'jpg').split('+')[0]
              return new File([blob], `media-${Date.now()}.${ext}`, { type: mime })
            }
          }
        }
      } catch {
        /* fall through to the honest error below */
      }
    }
    throw new Error('Could not cache this URL — the source refused the transfer')
  }
}

function isDev(): boolean {
  try {
    return !!import.meta.env.DEV
  } catch {
    return false
  }
}
