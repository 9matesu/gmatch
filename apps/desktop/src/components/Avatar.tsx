"use client";

const COLORS = [
  '#27272a', '#3f3f46', '#52525b', '#71717a',
  '#a1a1aa', '#d4d4d8', '#e4e4e7', '#18181b',
];

function hashToInt(hex: string, index: number, max: number): number {
  const val = parseInt(hex.substring(index * 2, index * 2 + 4), 16)
  return isNaN(val) ? 0 : val % max
}

import { useState, useEffect } from 'react'
import { resolveMediaUrl } from '../utils/media'
import { resolveImage, devFetchable } from '../services/imageCache'
import { useIdentity } from '../hooks/useIdentity'
import { useObjectImage, MEDIA_RETRY_EVENT } from '../hooks/useObjectImage'
import { PEER_ONLINE_EVENT } from '../utils/p2pSwarm'
import { contentHashFromRef } from '../utils/contentAddressedMedia'

/**
 * An avatar that names its bytes by content (`urn:sha256:<hex>`, a 64-hex id,
 * a magnet btih) is resolved through the SAME verified ladder as a peer post:
 * local bytes, then the swarm asking for that hash — never our node's pfp
 * route and never a provider hotlink. A peer with no seeder gets the geometric
 * fallback, not a fabricated picture.
 */
function avatarContentRef(imageUrl: string | null | undefined): string | null {
  // The signed pfp hash from presence rides as `urn:sha256:`. One helper also
  // accepts the legacy 40-hex btih and a `/api/objects/<hex>` alias, so a peer
  // whose hash is advertised in any of those shapes reaches the same ladder.
  return contentHashFromRef(imageUrl)
}

export function Avatar({ id, size = 40, imageUrl, fill = false }: { id: string; size?: number; imageUrl?: string | null; fill?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [cachedUrl, setCachedUrl] = useState<string | null>(null)
  const [, setRetry] = useState(0)
  const { identity } = useIdentity()
  const contentRef = avatarContentRef(imageUrl)
  const verified = useObjectImage(contentRef, identity ?? null, contentRef ? { contentHash: contentRef } : undefined)

  // A peer coming online (or a resumed node relay) is the only honest reason to
  // believe missing avatar bytes now exist. The ladder re-resolves its own
  // terminal miss; a re-render here lets the result land, and a legacy direct
  // URL gets its one attempt back instead of staying on the geometric fallback.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const retry = () => {
      setFailedUrl(null)
      setRetry((n) => n + 1)
    }
    window.addEventListener(PEER_ONLINE_EVENT, retry)
    window.addEventListener(MEDIA_RETRY_EVENT, retry)
    return () => {
      window.removeEventListener(PEER_ONLINE_EVENT, retry)
      window.removeEventListener(MEDIA_RETRY_EVENT, retry)
    }
  }, [])

  // Track the URL that failed to load. When the profile pic changes (e.g. just
  const failed = imageUrl ? failedUrl === imageUrl : false

  useEffect(() => {
    if (!imageUrl || contentRef) {
      setCachedUrl(null)
      return
    }
    // ponytail: fallback legacy P2P metadata object refs to user /pfp binary endpoint
    const target = (imageUrl.includes('/api/objects/') && id) ? `/api/users/${id}/pfp` : imageUrl
    const resolved = resolveMediaUrl(target)
    if (/^(gmcache|idle-file|vault|blob|data):/i.test(resolved)) {
      setCachedUrl(resolved)
      return
    }
    const proxied = devFetchable(resolved)
    if (proxied) {
      setCachedUrl(proxied)
      return
    }
    let live = true
    resolveImage(resolved).then((local) => {
      if (live && local && local !== resolved) setCachedUrl(local)
    }).catch(() => {})
    return () => { live = false }
  }, [imageUrl, contentRef])

  // Hash-addressed avatar: only the verified bytes may render. No url yet (a
  // seeder is offline) means the geometric fallback below — never a hotlink or
  // this node's pfp route, which does not own a cross-node peer's picture.
  if (contentRef && verified.url && !verified.failed) {
    if (fill) {
      return <img src={verified.url} alt="" className="w-full h-full object-cover" data-no-wallpaper />
    }
    return (
      <img
        src={verified.url}
        alt=""
        width={size}
        height={size}
        className="flex-shrink-0 object-cover rounded-full"
        style={{ width: size, height: size }}
        data-no-wallpaper
      />
    )
  }

  if (imageUrl && !failed && !contentRef) {
    const target = (imageUrl.includes('/api/objects/') && id) ? `/api/users/${id}/pfp` : imageUrl
    const resolvedUrl = cachedUrl || resolveMediaUrl(target)

    if (fill) {
      return (
        <img
          src={resolvedUrl}
          alt=""
          className="w-full h-full object-cover"
          data-no-wallpaper
          onError={() => imageUrl && setFailedUrl(imageUrl)}
        />
      )
    }

    return (
      <img
        src={resolvedUrl}
        alt=""
        width={size}
        height={size}
        className="flex-shrink-0 object-cover rounded-full"
        style={{ width: size, height: size }}
        data-no-wallpaper
        onError={() => imageUrl && setFailedUrl(imageUrl)}
      />
    )
  }

  const colorIndex = hashToInt(id, 0, COLORS.length)
  const bgColor = COLORS[colorIndex]
  const fgColor = COLORS[(colorIndex + 4) % COLORS.length]

  const cx = size / 2
  const cy = size / 2
  const r = size * 0.35

  const shape = hashToInt(id, 1, 4)

  if (fill) {
    return (
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${size} ${size}`}
        preserveAspectRatio="xMidYMid slice"
        className="w-full h-full"
        aria-hidden="true"
      >
        <rect width="100%" height="100%" fill={bgColor} />
        {shape === 0 && (
          <circle cx={cx} cy={cy} r={r} fill={fgColor} opacity={0.6} />
        )}
        {shape === 1 && (
          <rect
            x={cx - r * 0.7}
            y={cy - r * 0.7}
            width={r * 1.4}
            height={r * 1.4}
            rx={3}
            fill={fgColor}
            opacity={0.6}
          />
        )}
        {shape === 2 && (
          <polygon
            points={`${cx},${cy - r} ${cx + r},${cy + r * 0.5} ${cx - r},${cy + r * 0.5}`}
            fill={fgColor}
            opacity={0.6}
          />
        )}
        {shape === 3 && (
          <>
            <circle cx={cx - r * 0.35} cy={cy - r * 0.35} r={r * 0.4} fill={fgColor} opacity={0.6} />
            <circle cx={cx + r * 0.35} cy={cy + r * 0.35} r={r * 0.4} fill={fgColor} opacity={0.6} />
          </>
        )}
      </svg>
    )
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="flex-shrink-0"
      aria-hidden="true"
    >
      <rect width={size} height={size} rx={size / 2} fill={bgColor} />
      {shape === 0 && (
        <circle cx={cx} cy={cy} r={r} fill={fgColor} opacity={0.6} />
      )}
      {shape === 1 && (
        <rect
          x={cx - r * 0.7}
          y={cy - r * 0.7}
          width={r * 1.4}
          height={r * 1.4}
          rx={3}
          fill={fgColor}
          opacity={0.6}
        />
      )}
      {shape === 2 && (
        <polygon
          points={`${cx},${cy - r} ${cx + r},${cy + r * 0.5} ${cx - r},${cy + r * 0.5}`}
          fill={fgColor}
          opacity={0.6}
        />
      )}
      {shape === 3 && (
        <>
          <circle cx={cx - r * 0.35} cy={cy - r * 0.35} r={r * 0.4} fill={fgColor} opacity={0.6} />
          <circle cx={cx + r * 0.35} cy={cy + r * 0.35} r={r * 0.4} fill={fgColor} opacity={0.6} />
        </>
      )}
    </svg>
  )
}
