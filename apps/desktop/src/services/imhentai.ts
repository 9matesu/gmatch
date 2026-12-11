import type { BooruPost } from '../game/types'

/**
 * imhentai adapter (hentai galleries: captions, hardcore doujins).
 * No JSON API exists — scrape HTML like gallery-dl does:
 *   search/tag page → gallery IDs (href="/gallery/<id>")
 *   gallery page   → cover image (data-src base + $.parseJSON ext map)
 * Every parser is pure and never throws.
 */

export const IMHENTAI_ROOT = 'https://imhentai.xxx'

/** `key=` takes plain words (`/search/?key=...`, gallery-dl shape). */
export function imhentaiSearchUrl(query: string): string {
  const key = query.replace(/_/g, ' ').trim().replace(/\s+/g, ' ')
  return `${IMHENTAI_ROOT}/search/?key=${encodeURIComponent(key)}`
}

export function imhentaiGalleryUrl(id: string): string {
  return `${IMHENTAI_ROOT}/gallery/${encodeURIComponent(id)}/`
}

/** Gallery IDs from a search/tag page, deduped, capped. Never throws. */
export function parseImhentaiSearch(html: unknown, limit = 5): string[] {
  try {
    if (typeof html !== 'string') return []
    const out: string[] = []
    const re = /href="\/gallery\/(\d+)\/?"/g
    let m: RegExpExecArray | null
    while ((m = re.exec(html))) {
      if (!out.includes(m[1])) out.push(m[1])
      if (out.length >= Math.max(1, limit)) break
    }
    return out
  } catch {
    return []
  }
}

export interface ImhentaiSearchResult {
  id: string
  coverUrl: string
}

/**
 * Direct search result parsing: extracts both gallery ID and cover thumbnail
 * directly from search results HTML in one pass. Avoids secondary /gallery/<id>
 * requests that trigger Cloudflare WAF challenges.
 */
export function parseImhentaiSearchResults(html: unknown, limit = 5): ImhentaiSearchResult[] {
  try {
    if (typeof html !== 'string') return []
    const out: ImhentaiSearchResult[] = []
    const seen = new Set<string>()
    const thumbRe = /<div class="thumb"[\s\S]*?href="\/gallery\/(\d+)\/?"[\s\S]*?<img[^>]+data-src="([^"]+)"/g
    let m: RegExpExecArray | null
    while ((m = thumbRe.exec(html))) {
      const [, id, coverUrl] = m
      if (!seen.has(id)) {
        seen.add(id)
        out.push({ id, coverUrl })
        if (out.length >= Math.max(1, limit)) break
      }
    }
    if (out.length === 0) {
      const linkRe = /href="\/gallery\/(\d+)\/?"[^>]*>[\s\S]*?<img[^>]+(?:data-src|src)="([^"]+)"/g
      while ((m = linkRe.exec(html))) {
        const [, id, coverUrl] = m
        if (!seen.has(id)) {
          seen.add(id)
          out.push({ id, coverUrl })
          if (out.length >= Math.max(1, limit)) break
        }
      }
    }
    return out
  } catch {
    return []
  }
}

export interface ImhentaiCover {
  url: string
  width: number
  height: number
}

const IMH_EXTS: Record<string, string> = { j: 'jpg', p: 'png', g: 'gif', w: 'webp', a: 'avif' }

/**
 * Cover (page 1) image from a gallery page. Prefers the $.parseJSON
 * dimension map; falls back to the raw data-src URL when the map is
 * missing (gallery-dl's alternate strategy). Null when no image found.
 */
export function parseImhentaiCover(html: unknown): ImhentaiCover | null {
  const pages = parseImhentaiGalleryPages(html, 1)
  return pages.length > 0 ? pages[0] : null
}

/**
 * EVERY page image from a gallery page, not just the cover. The $.parseJSON
 * ext map carries all pages ('1'..'N'); one gallery fetch yields the whole
 * book with zero extra requests. Falls back to the single raw data-src URL
 * when the map is missing. Never throws.
 */
export function parseImhentaiGalleryPages(html: unknown, limit = 20): ImhentaiCover[] {
  try {
    if (typeof html !== 'string') return []
    // Page-root derivation: the FIRST data-src on a gallery page can be the
    // cover THUMB (…/t/1.jpg); rooting every page there 404s pages 2+ and
    // the round degrades to cover thumbs only. Prefer the first data-src
    // that looks like a full page file; strip a thumb segment otherwise.
    let src = ''
    let root = ''
    {
      const re = /data-src="([^"]+)"/g
      let m: RegExpExecArray | null
      let first = ''
      while ((m = re.exec(html))) {
        const u = m[1]
        if (!first) first = u
        if (/\/(?:t|thumb|thumbs)\//i.test(u) || /(?:^|\/)(?:thumb|t)\.[a-z0-9]+(?:[?#]|$)/i.test(u)) continue
        if (/\d+\.(?:jpg|jpeg|png|webp|gif|avif)(?:[?#]|$)/i.test(u)) {
          src = u
          root = u.slice(0, u.lastIndexOf('/') + 1)
          break
        }
      }
      if (!src && first) {
        src = first
        root = first.slice(0, first.lastIndexOf('/') + 1).replace(/\/(?:t|thumb|thumbs)\/$/i, '/')
      }
    }
    if (!src) return []
    // $.parseJSON('...') ext map — string-scan, no regex escapes needed.
    const marker = 'parseJSON('
    const mStart = html.indexOf(marker)
    if (mStart !== -1) {
      const q1 = html.indexOf("'", mStart + marker.length)
      const q2 = q1 === -1 ? -1 : html.indexOf("'", q1 + 1)
      if (q1 !== -1 && q2 !== -1) {
        try {
          // Pages embed the map in a JS string — drop stray backslashes first.
          const raw = html.slice(q1 + 1, q2).split(String.fromCharCode(92)).join('')
          const data = JSON.parse(raw) as Record<string, string>
          const pages = Object.keys(data)
            .map(Number)
            .filter((n) => Number.isInteger(n) && n >= 1)
            .sort((a, b) => a - b)
          const covers: ImhentaiCover[] = []
          for (const n of pages) {
            if (covers.length >= Math.max(1, limit)) break
            const entry = data[String(n)]
            if (typeof entry !== 'string') continue
            const parts = entry.split(',')
            const suffix = IMH_EXTS[parts[0]]
            if (!suffix) continue
            covers.push({
              url: root + n + '.' + suffix,
              width: Number(parts[1]) || 0,
              height: Number(parts[2]) || 0,
            })
          }
          if (covers.length > 0) return covers
        } catch {
          /* fall through to raw data-src */
        }
      }
    }
    return [{ url: src, width: 0, height: 0 }]
  } catch {
    return []
  }
}

/** Feed post for a gallery cover. Converts thumbnail URLs to full-resolution page 1 URLs. */
export function toImhentaiPost(galleryId: string, cover: ImhentaiCover, query: string): BooruPost {
  const fullUrl = cover.url.replace(/\/(?:thumb|t)\.([a-z0-9]+)(?:[?#]|$)/i, '/1.$1')
  return {
    id: `imh-${galleryId}`,
    url: fullUrl,
    preview: cover.url,
    tags: query
      .replace(/_/g, ' ')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2),
    rating: 'e',
    kind: 'image',
  }
}

/** Feed posts for EVERY page of a gallery (one fetch yields the whole book).
 *  Page posts are id `imh-<id>-p<n>` with the gallery cover as preview. */
export function toImhentaiPagePosts(
  galleryId: string,
  covers: ImhentaiCover[],
  query: string,
  limit = 20,
): BooruPost[] {
  const tags = query
    .replace(/_/g, ' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)
  const thumb = covers.length > 0 ? covers[0].url : ''
  return covers.slice(0, Math.max(1, limit)).map((cover, i) => ({
    id: `imh-${galleryId}-p${i + 1}`,
    url: cover.url,
    preview: thumb,
    tags,
    rating: 'e',
    kind: 'image' as const,
  }))
}
