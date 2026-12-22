import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Images, Search, Tag } from 'lucide-react'
import { useGame } from '../../game/store'
import type { BooruPost } from '../../game/types'
import { browseQuery, dedupePosts, provenanceLabel } from '../../game/tagBrowse'
import { fetchPosts } from '../../services/booru'
import { offlineSvg } from '../../services/offlineSvg'
import { redgifsPlayable } from '../../services/redgifs'
import CachedImg from '../../ui/CachedImg'
import MediaViewerModal from '../../ui/MediaViewerModal'
import { EmptyState } from '../EmptyState'
import { MUTED } from '../../ui/styles'

const PAGE_LIMIT = 30

/** Providers the browser can pin to (the main process owns the real list). */
const SOURCE_OPTIONS: { id: string; label: string }[] = [
  { id: '', label: 'All sources' },
  { id: 'imhentai', label: 'imhentai' },
  { id: 'tbib', label: 'tbib' },
  { id: 'xbooru', label: 'xbooru' },
  { id: 'realbooru', label: 'realbooru' },
  { id: 'paheal', label: 'paheal' },
  { id: 'redgifs', label: 'redgifs' },
  { id: 'babesource', label: 'babesource' },
  { id: 'mediaq', label: 'mediaq' },
]

/**
 * Tag-picker gallery browser.
 *
 * Pick owned tags (AND-ed, never OR-ed) and browse what the live providers
 * actually have. This is a read-only surface: it buys nothing, keeps nothing
 * and fetches with `silent`, so browsing cannot consume the feed's seen-ledger
 * or poison the tag-market memo.
 *
 * Provenance is stated under the grid (`provenanceLabel`) because an empty
 * grid that might just be a dead provider is exactly the kind of silent
 * failure the spec forbids (§6): if the network is down it says so.
 */
export default function TagBrowser({ onClose }: { onClose?: () => void }) {
  const tags = useGame((s) => s.tags)
  const addCustomTag = useGame((s) => s.addCustomTag)
  const owned = useMemo(() => tags.filter((t) => t.level > 0), [tags])

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [posts, setPosts] = useState<BooruPost[]>([])
  // One honest line per state: 'No tags picked' / 'Browsing…' / provenance /
  // 'Sources offline'. No second "detail" line, no endless spinner.
  const [status, setStatus] = useState('No tags picked')
  const [loading, setLoading] = useState(false)
  const [viewerId, setViewerId] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [source, setSource] = useState('')
  const [draft, setDraft] = useState('')
  const [addError, setAddError] = useState('')
  const [searchDraft, setSearchDraft] = useState('')
  const [searchText, setSearchText] = useState('')
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  // Discards stale responses: a slow round must not overwrite a newer one.
  const requestRef = useRef(0)

  const query = [browseQuery([...selected]), searchText.trim()].filter(Boolean).join(' ')

  const toggle = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  // Reuse the SAME store action the Tags tab uses: a valid, live-probed tag
  // joins the picker at level 1, an invalid one reports the real reason.
  const submitTag = async (e: FormEvent) => {
    e.preventDefault()
    const raw = draft.trim()
    if (!raw) return
    const result = await addCustomTag(raw)
    if (result.added) {
      setDraft('')
      setAddError('')
    } else {
      setAddError(result.message)
    }
  }

  useEffect(() => {
    if (!query) {
      requestRef.current += 1
      setPosts([])
      setLoading(false)
      setStatus('No tags picked')
      return
    }
    const reqId = ++requestRef.current
    // A new query never inherits the previous query's pictures: that stale
    // grid under an offline label is the "opens but stuck" symptom.
    setPosts([])
    setPage(0)
    setHasMore(false)
    setLoading(true)
    setStatus('Browsing…')
    void fetchPosts({ tags: query, limit: PAGE_LIMIT, page: 0, silent: true, source: source || undefined })
      .then((res) => {
        if (reqId !== requestRef.current) return // a newer query won
        const clean = dedupePosts(res.posts || [])
        setPosts(clean)
        setHasMore(clean.length >= PAGE_LIMIT)
        // For silent calls fetchPosts collapses "nothing returned" and
        // "transport failed" into offline:true. One honest line covers both.
        setStatus(clean.length > 0 ? provenanceLabel(res, clean.length) : 'Sources offline')
      })
      .catch(() => {
        if (reqId === requestRef.current) setStatus('Sources offline')
      })
      .finally(() => {
        if (reqId === requestRef.current) setLoading(false)
      })
  }, [query, retry, source])

  const loadMore = async () => {
    if (!query || loadingMore || !hasMore) return
    const reqId = requestRef.current
    const nextPage = page + 1
    setLoadingMore(true)
    try {
      const res = await fetchPosts({ tags: query, limit: PAGE_LIMIT, page: nextPage, silent: true, source: source || undefined })
      if (reqId !== requestRef.current) return
      const more = dedupePosts(res.posts || [])
      setPosts((prev) => dedupePosts([...prev, ...more]))
      setPage(nextPage)
      setHasMore(more.length >= PAGE_LIMIT)
      if (more.length === 0) setStatus(provenanceLabel(res, 0))
    } catch {
      if (reqId === requestRef.current) setStatus('Sources offline')
    } finally {
      if (reqId === requestRef.current) setLoadingMore(false)
    }
  }

  const viewer = viewerId ? posts.find((p) => p.id === viewerId) || null : null

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Tag picker */}
      <div className="shrink-0 border-b border-edge p-3">
        <div className="flex items-center gap-2 pb-2 text-xs text-retro-muted">
          <Tag className="h-3.5 w-3.5" />
          <span className="font-semibold uppercase tracking-wider">Browse by tag</span>
          {selected.size > 1 && <span className="text-retro-muted/70">· AND {selected.size}</span>}
          {selected.size > 0 && (
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="ml-auto cursor-pointer underline hover:text-retro-fg px-2 py-1.5"
            >
              clear
            </button>
          )}
        </div>
        <form
          onSubmit={(e) => { e.preventDefault(); setSearchText(searchDraft.trim()) }}
          className="mb-2 flex items-center gap-1.5"
        >
          <input
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="Search tags (space = AND)"
            aria-label="Search all tags"
            className="min-w-0 flex-1 rounded-md border border-edge bg-retro-bg px-2 py-1 text-xs text-retro-fg focus:outline-none focus:border-retro-accent"
          />
          <button
            type="submit"
            aria-label="Run tag search"
            className="cursor-pointer rounded-md border border-edge bg-surface-raised px-2.5 py-1 text-xs font-semibold text-retro-fg hover:border-edge-strong"
          >
            Search
          </button>
        </form>
        <select
          value={source}
          onChange={(e) => setSource(e.target.value)}
          aria-label="Search source"
          className="mb-2 w-full cursor-pointer rounded-md border border-edge bg-retro-bg px-2 py-1 text-xs text-retro-fg focus:outline-none focus:border-retro-accent"
        >
          {SOURCE_OPTIONS.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
        {owned.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {owned.map((t) => {
              const on = selected.has(t.name)
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => toggle(t.name)}
                  aria-pressed={on}
                  className={`cursor-pointer rounded-full border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    on
                      ? 'border-retro-accent/70 bg-retro-accent/20 text-retro-fg'
                      : 'border-edge text-retro-muted hover:text-retro-body'
                  }`}
                >
                  {t.name} <span className="opacity-50">L{t.level}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Provenance describes real results only; an empty grid gets ONE honest
          state below instead of a second line of status copy. */}
      {posts.length > 0 && !loading && (
        <div className="shrink-0 px-3 py-2 text-xs text-retro-muted">{status}</div>
      )}

      {/* Results / a single honest dead-end state */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 styled-scrollbar">
        {posts.length === 0 ? (
          <EmptyState
            icon={owned.length === 0 ? Tag : selected.size ? Search : Images}
            title={owned.length === 0 ? 'No owned tags yet' : loading ? 'Browsing…' : status}
            description={addError || undefined}
            action={
              owned.length === 0 ? (
                <form onSubmit={(e) => void submitTag(e)} className="flex items-center gap-2">
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    aria-label="New tag"
                    className="min-w-0 flex-1 rounded-md border border-edge bg-surface-raised px-2 py-1 text-xs text-retro-fg focus:border-retro-accent focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Add a tag"
                    className="cursor-pointer rounded-md border border-edge bg-surface-raised px-2.5 py-1 text-xs font-semibold text-retro-fg hover:border-edge-strong"
                  >
                    Add a tag
                  </button>
                </form>
              ) : !loading && status === 'Sources offline' ? (
                <button
                  type="button"
                  onClick={() => setRetry((n) => n + 1)}
                  className="cursor-pointer rounded-md border border-edge bg-surface-raised px-2.5 py-1 text-xs font-semibold text-retro-fg hover:border-edge-strong"
                >
                  Retry
                </button>
              ) : undefined
            }
            compact
          />
        ) : (
          <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {posts.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setViewerId(p.id)}
                title={p.tags.slice(0, 6).join(' ')}
                aria-label={`View image tagged ${p.tags.slice(0, 3).join(' ') || 'booru post'}`}
                className="group relative aspect-square cursor-pointer overflow-hidden rounded-lg border border-edge bg-retro-bg"
              >
                {p.kind === 'video' ? (
                  // No autoplay: a gallery of decoders is the single largest
                  // GPU/energy cost in the app. The tile shows its POSTER and
                  // only decodes while the pointer is over it.
                  <video
                    className="block h-full w-full object-cover"
                    src={redgifsPlayable(p.url)}
                    poster={p.preview ? redgifsPlayable(p.preview) : undefined}
                    loop
                    muted
                    playsInline
                    preload="none"
                    onMouseEnter={(e) => { void e.currentTarget.play().catch(() => {}) }}
                    onMouseLeave={(e) => { e.currentTarget.pause() }}
                  />
                ) : (
                  <CachedImg
                    className="block h-full w-full object-cover transition-transform group-hover:scale-105"
                    src={p.url || offlineSvg(p.tags)}
                    fallbackSrc={offlineSvg(p.tags)}
                    alt={p.tags.slice(0, 3).join(' ') || 'booru post'}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    thumb
                  />
                )}
              </button>
            ))}
          </div>
          {hasMore && (
            <div className="flex justify-center pt-3">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="cursor-pointer rounded-md border border-edge bg-surface-raised px-3 py-1.5 text-xs font-semibold text-retro-fg hover:border-edge-strong disabled:opacity-50"
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          )}
          </>
        )}
      </div>

      {viewer && (
        <MediaViewerModal onClose={() => setViewerId(null)} label="Tag browser viewer">
          <figure className="relative flex max-h-(--max-h-panel) min-h-0 w-auto max-w-full flex-col items-center">
            {viewer.kind === 'video' ? (
              <video
                src={redgifsPlayable(viewer.url)}
                poster={viewer.preview ? redgifsPlayable(viewer.preview) : undefined}
                className="max-h-(--max-h-sheet) w-auto max-w-full rounded-lg object-contain"
                controls
                autoPlay
                // Chromium refuses to autoplay an UNMUTED video without a user
                // gesture, so the viewer sat on a black, paused first frame —
                // the clicker's video was already muted and did play. The
                // viewer now matches it exactly; `controls` lets the player
                // turn the sound on by hand.
                muted
                loop
                playsInline
                preload="auto"
              />
            ) : (
              <img
                src={viewer.url || offlineSvg(viewer.tags)}
                alt={viewer.tags.slice(0, 3).join(' ') || 'booru post'}
                className="max-h-(--max-h-sheet) w-auto max-w-full rounded-lg object-contain"
                referrerPolicy="no-referrer"
              />
            )}
            <figcaption className={`${MUTED} mt-2 max-w-full truncate text-center text-xs`}>
              {viewer.tags.slice(0, 6).join(' ') || 'booru post'}
            </figcaption>
          </figure>
        </MediaViewerModal>
      )}

      {onClose && (
        <div className="shrink-0 border-t border-edge p-2 text-center">
          <button
            type="button"
            onClick={onClose}
            className="glass-action cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold"
          >
            Close browser
          </button>
        </div>
      )}
    </div>
  )
}
