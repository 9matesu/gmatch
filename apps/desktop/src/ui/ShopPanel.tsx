import { useState } from 'react'
import { useGame } from '../game/store'
import { MAX_TAG_LEVEL, tagCost } from '../game/tags'
import { ALL_CAP_IDS, CAPS, capEffectLabel, capPrice, capStackMultiplier, capStacks } from '../game/caps'
import { capsulePrice } from '../game/mint'
import { CAPSULE_ODDS_LABEL } from '../game/cardDrop'
import {
  PRESTIGE_MIN_TIER,
  canBrainmelt,
  shardsFromEarned,
  tierForXp,
} from '../game/prestige'
import { ACHIEVEMENTS } from '../game/achievements'
import { formatNum } from './format'
import { Skeleton } from '../components/Skeleton'
import { MONO, PLATE } from './styles'
import {
  Tag as TagIcon,
  Lightning,
  Fire,
  Plus,
  ArrowClockwise,
  X,
  Trophy,
  Sparkle,
  CheckCircle,
  WarningCircle,
} from '@phosphor-icons/react'
import { playPress } from '../utils/sounds'

const TAB_KEY = 'gmatch.shop.tab.v2'
type ShopTab = 'tags' | 'caps' | 'prestige'

function loadSavedTab(): ShopTab {
  try {
    const saved = localStorage.getItem(TAB_KEY)
    if (saved === 'tags' || saved === 'caps' || saved === 'prestige') return saved
  } catch { /* session-only */ }
  return 'tags'
}

/** Tag search / filter input — one compact field, opaque fill. */
const TAG_INPUT =
  'min-w-0 flex-1 rounded-lg border border-edge bg-surface-canvas px-3 py-1.5 text-xs text-retro-fg outline-none placeholder:text-retro-muted focus:border-retro-accent transition-colors font-mono'

/** Exported so the clicker's green region renders the ONE real tag UI. */
export function TagsTab() {
  const tags = useGame((s) => s.tags)
  const points = useGame((s) => s.points)
  const fetching = useGame((s) => s.fetching)
  const buyTag = useGame((s) => s.buyTag)
  const toggleTag = useGame((s) => s.toggleTag)
  const soloTag = useGame((s) => s.soloTag)
  const deleteTag = useGame((s) => s.deleteTag)
  const mergeTags = useGame((s) => s.mergeTags)
  const refreshTagMarket = useGame((s) => s.refreshTagMarket)
  const addCustomTag = useGame((s) => s.addCustomTag)
  const allowReal = useGame((s) => s.allowReal)
  const allowHentai = useGame((s) => s.allowHentai)
  const toggleFeedCategory = useGame((s) => s.toggleFeedCategory)
  const owned = tags.filter((t) => t.level > 0).length

  const [custom, setCustom] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [mergeSel, setMergeSel] = useState<string | null>(null)

  const submitCustom = () => {
    const q = custom.trim()
    if (!q) return
    setNote(null)
    void addCustomTag(q).then((r) => {
      setNote(r.message)
      if (r.added) setCustom('')
    })
  }

  const ownedTags = tags.filter((t) => t.level > 0)
  const marketTags = tags.filter((t) => t.level <= 0)

  const renderTagPill = (t: (typeof tags)[number]) => {
    const isOwned = t.level > 0
    const on = isOwned && t.selected !== false
    const maxed = t.level >= MAX_TAG_LEVEL
    const cost = tagCost(t.base, t.level)
    const afford = !maxed && points >= cost

    return (
      // The pill is a plain container, NOT a button: it holds two real buttons
      // (the tag action and its delete). A <button> inside a <button> is
      // invalid HTML and React logs a hydration error for it.
      <span key={t.name} className="relative inline-flex max-w-full group">
        <div
          className={`inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition duration-150 ${
            on
              ? 'border-retro-accent/50 bg-retro-accent/15 text-retro-fg'
              : isOwned
                ? 'border-edge bg-surface-canvas text-retro-muted hover:text-retro-fg hover:border-edge-strong'
                : 'border-dashed border-edge-strong bg-surface-canvas text-retro-muted hover:border-retro-accent hover:text-retro-fg'
          } ${!isOwned && !afford ? 'opacity-40' : ''} ${mergeSel === t.name ? 'ring-1 ring-retro-accent' : ''}`}
        >
          <button
            type="button"
            onClick={() => {
              playPress(740)
              if (mergeSel && isOwned) {
                if (mergeSel === t.name) setMergeSel(null)
                else { mergeTags(mergeSel, t.name); setMergeSel(null) }
              } else if (!mergeSel) {
                if (isOwned) toggleTag(t.name)
                else buyTag(t.name)
              }
            }}
            onDoubleClick={() => {
              if (isOwned) { setMergeSel(mergeSel === t.name ? null : t.name) }
            }}
            onContextMenu={(e) => {
              if (isOwned) { e.preventDefault(); soloTag(t.name) }
            }}
            title={
              isOwned
                ? `${t.name} · Lv${t.level} · Lv${t.level} owned · click ${on ? 'OFF' : 'ON'} · right-click = solo · double-click = pick for merge`
                : `${t.name} · buy for ${formatNum(cost)} pts`
            }
            className="inline-flex min-w-0 cursor-pointer items-center gap-1.5"
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors ${
                on
                  ? 'bg-success'
                  : isOwned
                    ? 'bg-surface-interactive'
                    : afford
                      ? 'bg-retro-accent'
                      : 'bg-surface-interactive'
              }`}
              aria-hidden="true"
            />
            <span className="truncate font-medium">{t.name}</span>
          </button>
          {isOwned && (
            <button
              type="button"
              aria-label={`Delete ${t.name}`}
              onClick={() => deleteTag(t.name)}
              className="-mr-1 hidden shrink-0 cursor-pointer rounded p-0.5 text-retro-muted hover:text-danger-fg group-hover:inline-flex"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </span>
    )
  }

  return (
    <div className="space-y-3">
      {/* Category separation tags: REAL / HENTAI */}
      <div className="flex items-center justify-between gap-2 pb-1 border-b border-edge">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => { playPress(760); toggleFeedCategory('real'); }}
            className={`px-3 py-1 rounded-full text-xs font-mono font-bold tracking-wider transition duration-150 cursor-pointer border ${
              allowReal
                ? 'border-retro-accent bg-retro-accent/20 text-retro-fg'
                : 'border-edge bg-surface-canvas text-retro-muted hover:text-retro-fg hover:border-edge-strong'
            }`}
            title={allowReal ? 'Real sources active (click to toggle)' : 'Real sources disabled (click to enable)'}
          >
            REAL
          </button>
          <button
            type="button"
            onClick={() => { playPress(760); toggleFeedCategory('hentai'); }}
            className={`px-3 py-1 rounded-full text-xs font-mono font-bold tracking-wider transition duration-150 cursor-pointer border ${
              allowHentai
                ? 'border-retro-accent bg-retro-accent/20 text-retro-fg'
                : 'border-edge bg-surface-canvas text-retro-muted hover:text-retro-fg hover:border-edge-strong'
            }`}
            title={allowHentai ? 'Hentai sources active (click to toggle)' : 'Hentai sources disabled (click to enable)'}
          >
            HENTAI
          </button>
        </div>
        <span className="text-2xs font-mono uppercase tracking-wider text-retro-muted">
          Feed Pool
        </span>
      </div>

      {/* Top action bar: count & toggle search drawer */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-retro-muted">
          Active Tags ({owned})
        </span>
        <button
          type="button"
          onClick={() => { playPress(720); setSearchOpen((v) => !v); }}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-edge bg-surface-canvas hover:bg-surface-raised text-xs font-medium text-retro-muted hover:text-retro-fg transition-colors cursor-pointer"
        >
          {searchOpen ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
          <span>{searchOpen ? 'Close' : 'Add Tag'}</span>
        </button>
      </div>

      {/* Market refresh skeleton */}
      {fetching && (
        <div className="flex gap-1.5" role="status" aria-label="Refreshing tag market">
          <Skeleton className="h-6 w-20 rounded-full" />
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
      )}

      {/* Owned Tags Pills */}
      {ownedTags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto styled-scrollbar pr-0.5">
          {ownedTags.map(renderTagPill)}
        </div>
      ) : (
        <div className={`${MONO} text-2xs py-2 ${'text-retro-muted'}`} title="Add a custom tag to start a feed">
          No tags
        </div>
      )}

      {/* Market Offers — one more layer, opened only when asked for. */}
      {marketTags.length > 0 && (
        <details data-testid="tag-market-discoveries" className="pt-2 border-t border-edge">
          <summary className={`${MONO} cursor-pointer text-2xs font-bold uppercase tracking-wider text-retro-muted`}>
            Market Discoveries ({marketTags.length})
          </summary>
          <div className="mt-1.5 flex flex-wrap gap-1.5 max-h-40 overflow-y-auto styled-scrollbar pr-0.5">
            {marketTags.map(renderTagPill)}
          </div>
        </details>
      )}

      {/* Custom Tag Search Input — the LAST step: selector, active, market,
          then the input. Logic is unchanged; only its placement moved. */}
      {searchOpen && (
        <div className="space-y-2 rounded-lg border border-edge bg-surface-canvas p-2.5">
          <div className="flex items-center gap-1.5">
            <input
              className={TAG_INPUT}
              value={custom}
              disabled={fetching}
              placeholder="Tag name (e.g. milf, cyberpunk)…"
              aria-label="Search a custom tag"
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  submitCustom()
                }
              }}
            />
            <button
              type="button"
              disabled={fetching || !custom.trim()}
              onClick={submitCustom}
              className="px-3 py-1.5 rounded-lg border border-retro-accent bg-retro-accent/20 hover:bg-retro-accent/30 text-retro-fg text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer"
            >
              Add
            </button>
            <button
              type="button"
              disabled={fetching}
              onClick={() => { playPress(700); void refreshTagMarket(); }}
              className="p-1.5 rounded-lg border border-edge bg-surface-canvas hover:bg-surface-raised text-retro-muted hover:text-retro-fg transition-colors cursor-pointer disabled:opacity-40"
              title="Refresh market offers"
            >
              <ArrowClockwise className="w-3.5 h-3.5" />
            </button>
          </div>
          {note && <div className="text-xs text-retro-muted px-1">{note}</div>}
        </div>
      )}
    </div>
  )
}

/**
 * The FEED section's ONE rating-filter line: the source pools and the active
 * count. The tag market and the custom-tag field stay in the full `TagsTab`
 * behind the clicker's Tags modal; the Add control rides in FEED (`TagsAdd`).
 */
export function TagsMini() {
  const tags = useGame((s) => s.tags)
  const allowReal = useGame((s) => s.allowReal)
  const allowHentai = useGame((s) => s.allowHentai)
  const toggleFeedCategory = useGame((s) => s.toggleFeedCategory)
  const owned = tags.filter((t) => t.level > 0).length

  const chip = (active: boolean) =>
    `shrink-0 cursor-pointer rounded-full border px-2 py-1 text-xs font-mono font-bold tracking-wider transition-colors ${
      active
        ? 'border-retro-accent bg-retro-accent/20 text-retro-fg'
        : 'border-edge-strong bg-surface-canvas text-retro-body hover:text-retro-fg hover:border-edge-strong'
    }`

  return (
    <div data-testid="tags-mini" className="flex min-w-0 items-center justify-between gap-2">
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => { playPress(760); toggleFeedCategory('real') }}
          className={chip(allowReal)}
          title={allowReal ? 'Real sources active (click to toggle)' : 'Real sources disabled (click to enable)'}
        >
          REAL
        </button>
        <button
          type="button"
          onClick={() => { playPress(760); toggleFeedCategory('hentai') }}
          className={chip(allowHentai)}
          title={allowHentai ? 'Hentai sources active (click to toggle)' : 'Hentai sources disabled (click to enable)'}
        >
          HENTAI
        </button>
      </div>
      <span data-testid="active-tags-count" className="min-w-0 truncate text-xs font-mono uppercase text-retro-muted">
        Active Tags ({owned})
      </span>
    </div>
  )
}

/** The FEED section's ONE Add Tag control — opens the full Tags panel. */
export function TagsAdd({ onAdd }: { onAdd: () => void }) {
  return (
    <button
      type="button"
      data-testid="tags-add"
      onClick={() => { playPress(720); onAdd() }}
      title="Open the Tags panel to manage the tag market and custom tags"
      className="flex min-h-9 w-full cursor-pointer items-center justify-center rounded-lg border border-edge-strong bg-surface-canvas px-2 text-xs font-semibold text-retro-body transition-colors hover:border-edge-strong hover:text-retro-fg"
    >
      Add Tag
    </button>
  )
}

function CapsTab() {
  const points = useGame((s) => s.points)
  const caps = useGame((s) => s.caps)
  const capsulesOpened = useGame((s) => s.capsulesOpened)
  const popCap = useGame((s) => s.popCap)
  const buyCapsule = useGame((s) => s.buyCapsule)
  const now = Date.now()
  const capsuleCost = capsulePrice(capsulesOpened)
  const capsuleNextPrice = capsulePrice(capsulesOpened + 1)
  const capsuleAfford = points >= capsuleCost

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider text-retro-muted">
          Permanent Overclocks
        </span>
      </div>

      <div className="flex flex-col gap-2">
        {ALL_CAP_IDS.map((id, idx) => {
          const def = CAPS[id]
          const st = capStacks(caps, id, now)
          const cost = capPrice(id, st.count)
          const next = capStackMultiplier(id, st.count + 1)
          const afford = points >= cost

          return (
            <div
              key={id}
              className={`flex items-center justify-between gap-3 rounded-xl border p-2.5 transition duration-150 ${
                st.count > 0
                  ? 'border-chrome-pink/30 bg-chrome-pink/[0.04]'
                  : 'border-edge bg-glass-w5 hover:border-edge-strong'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-6 h-6 rounded-lg bg-black/50 border border-edge flex items-center justify-center font-mono text-xs font-bold text-retro-muted shrink-0">
                  {idx + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-retro-fg truncate">
                      {def.name}
                    </span>
                    {st.count > 0 && (
                      <span className={`${MONO} text-2xs font-black text-chrome-pink bg-chrome-pink/15 px-1.5 py-0.2 rounded-full`}>
                        x{st.count}
                      </span>
                    )}
                  </div>
                  <p className="text-2xs text-retro-muted truncate mt-0.5 font-mono">
                    {capEffectLabel(id, st.count)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                title={`x${next} click after this pop · Costs ${formatNum(cost)} pts`}
                className={`relative px-3 py-1.5 rounded-lg border text-xs font-mono font-bold transition cursor-pointer shrink-0 after:absolute after:-inset-[6px] after:content-[""] ${
                  afford
                    ? 'border-retro-accent/50 bg-retro-accent/20 text-retro-fg hover:bg-retro-accent/30'
                    : 'border-edge bg-glass-w5 text-retro-muted opacity-40 cursor-not-allowed'
                }`}
                disabled={!afford}
                onClick={() => { playPress(800); popCap(id); }}
              >
                {formatNum(cost)}
              </button>
            </div>
          )
        })}

        {/* Optional pts capsule: guaranteed ticket from a random feed foe.
            Price and odds are printed on the control; the ticket is queued
            in the store and drained into the clicker tray. */}
        <div
          data-testid="capsule-row"
          className={`flex items-center justify-between gap-3 rounded-xl border p-2.5 transition duration-150 ${
            capsulesOpened > 0
              ? 'border-chrome-pink/30 bg-chrome-pink/[0.04]'
              : 'border-edge bg-glass-w5 hover:border-edge-strong'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-6 h-6 rounded-lg bg-black/50 border border-edge flex items-center justify-center font-mono text-xs font-bold text-retro-muted shrink-0">
              {ALL_CAP_IDS.length + 1}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-retro-fg truncate">Capsule</span>
                {capsulesOpened > 0 && (
                  <span className={`${MONO} text-2xs font-black text-chrome-pink bg-chrome-pink/15 px-1.5 py-0.2 rounded-full`}>
                    x{capsulesOpened}
                  </span>
                )}
              </div>
              <p className="text-2xs text-retro-muted truncate mt-0.5 font-mono">
                {CAPSULE_ODDS_LABEL} · guaranteed ticket
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="capsule-buy"
            title={`Guaranteed mint ticket · ${CAPSULE_ODDS_LABEL} · Next price ${formatNum(capsuleNextPrice)} pts`}
            aria-label={`Buy a capsule for ${formatNum(capsuleCost)} pts — guaranteed mint ticket. ${CAPSULE_ODDS_LABEL}. Next price ${formatNum(capsuleNextPrice)} pts`}
            className={`relative px-3 py-1.5 rounded-lg border text-xs font-mono font-bold transition cursor-pointer shrink-0 after:absolute after:-inset-[6px] after:content-[""] ${
              capsuleAfford
                ? 'border-retro-accent/50 bg-retro-accent/20 text-retro-fg hover:bg-retro-accent/30'
                : 'border-edge bg-glass-w5 text-retro-muted opacity-40 cursor-not-allowed'
            }`}
            disabled={!capsuleAfford}
            onClick={() => { playPress(800); buyCapsule(); }}
          >
            {formatNum(capsuleCost)}
          </button>
        </div>
      </div>
    </div>
  )
}

function PrestigeTab() {
  const xp = useGame((s) => s.xp)
  const totalEarned = useGame((s) => s.totalEarned)
  const shards = useGame((s) => s.shards)
  const achievements = useGame((s) => s.achievements)
  const brainmelt = useGame((s) => s.brainmelt)
  const tier = tierForXp(xp)
  const ready = canBrainmelt(tier)
  const preview = shardsFromEarned(totalEarned)

  return (
    <div className="space-y-3">
      {/* Brainmelt Terminal Card */}
      <div className="rounded-lg border border-edge bg-glass-w5 p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-chrome-lav font-bold text-xs">
            <Sparkle className="w-4 h-4 text-chrome-lav" weight="fill" />
            <span>Corruption Shards</span>
          </div>
          <span className={`${MONO} text-xs font-bold text-chrome-lav bg-chrome-lav/20 px-2 py-0.5 rounded-full border border-chrome-lav/30`}>
            Held: {shards}
          </span>
        </div>

        <p className="text-xs text-retro-muted leading-relaxed">
          Brainmelt burns your current run to forge permanent Corruption Shards. Each granting <b className="text-retro-fg">+10% passive multiplier</b> across all future runs.
        </p>

        {/* Reset vs Keep Rules */}
        <div className="grid grid-cols-2 gap-2 text-2xs bg-black/40 rounded-xl p-2 border border-edge">
          <div className="space-y-1">
            <div
              className="font-bold text-danger-fg flex items-center gap-1"
              title="Points, XP, tags and caps reset"
            >
              <WarningCircle className="w-3 h-3" /> Resets
            </div>
          </div>
          <div className="space-y-1">
            <div
              className="font-bold text-success-fg flex items-center gap-1"
              title="Keepsakes, shards and trophies stay"
            >
              <CheckCircle className="w-3 h-3" /> Keeps
            </div>
          </div>
        </div>

        <div className={`${MONO} text-center text-xs font-bold text-warning-fg bg-warning/10 py-1 rounded-lg border border-warning/20`}>
          +{preview} shards on melt
        </div>

        <button
          type="button"
          className={`w-full py-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold tracking-wider uppercase transition cursor-pointer ${
            ready
              ? 'bg-danger hover:bg-danger text-retro-fg'
              : 'border border-edge bg-glass-w5 text-retro-muted opacity-40 cursor-not-allowed'
          }`}
          disabled={!ready}
          onClick={() => { playPress(900); brainmelt(); }}
        >
          <Fire className="w-4 h-4" weight="fill" />
          <span>{ready ? 'Trigger Brainmelt' : `Unlocks at Tier ${PRESTIGE_MIN_TIER} (You: ${tier})`}</span>
        </button>
      </div>

      {/* Achievements Showcase */}
      <div className="space-y-1.5 pt-1">
        <span className="text-2xs font-bold uppercase tracking-wider text-retro-muted flex items-center justify-between">
          <span>Achievements ({achievements.length}/{ACHIEVEMENTS.length})</span>
        </span>
        <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto styled-scrollbar pr-0.5">
          {ACHIEVEMENTS.map((a) => {
            const got = achievements.includes(a.id)
            return (
              <div
                key={a.id}
                className={`flex items-center gap-2 rounded-xl border p-2 text-xs transition-colors ${
                  got
                    ? 'border-warning/30 bg-warning/[0.05] text-warning-fg'
                    : 'border-edge bg-glass-w5 text-retro-muted opacity-50'
                }`}
                title={got ? 'Unlocked Trophy' : 'Locked Trophy'}
              >
                <Trophy className={`w-3.5 h-3.5 shrink-0 ${got ? 'text-warning-fg' : 'text-retro-muted'}`} weight={got ? 'fill' : 'regular'} />
                <span className="truncate text-xs font-medium">{a.name}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export default function ShopPanel() {
  const [tab, setTab] = useState<ShopTab>(loadSavedTab)
  const tags = useGame((s) => s.tags)
  const caps = useGame((s) => s.caps)
  const xp = useGame((s) => s.xp)
  const now = Date.now()

  const handleTab = (nextTab: ShopTab) => {
    playPress(700)
    setTab(nextTab)
    try {
      localStorage.setItem(TAB_KEY, nextTab)
    } catch { /* session-only */ }
  }

  const ownedTagsCount = tags.filter((t) => t.level > 0).length
  const totalCapsStacks = ALL_CAP_IDS.reduce((acc, id) => acc + capStacks(caps, id, now).count, 0)
  const currentTier = tierForXp(xp)

  return (
    <aside className={`${PLATE} flex min-h-0 flex-1 flex-col p-3.5 space-y-3`}>
      {/* 3-Tab Segmented Switcher */}
      <div className="flex items-center p-1 rounded-xl bg-black/50 border border-edge" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tags'}
          onClick={() => handleTab('tags')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
            tab === 'tags'
              ? 'bg-glass-w10 text-retro-fg shadow-sm'
              : 'text-retro-muted hover:text-retro-fg'
          }`}
        >
          <TagIcon className="w-3.5 h-3.5" />
          <span>Tags</span>
          {ownedTagsCount > 0 && (
            <span className="font-mono text-2xs px-1 rounded-full bg-glass-w10 text-retro-fg">
              {ownedTagsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={tab === 'caps'}
          onClick={() => handleTab('caps')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
            tab === 'caps'
              ? 'bg-glass-w10 text-retro-fg shadow-sm'
              : 'text-retro-muted hover:text-retro-fg'
          }`}
        >
          <Lightning className="w-3.5 h-3.5" />
          <span>Caps</span>
          {totalCapsStacks > 0 && (
            <span className="font-mono text-2xs px-1 rounded-full bg-chrome-pink/20 text-chrome-pink font-bold">
              {totalCapsStacks}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={tab === 'prestige'}
          onClick={() => handleTab('prestige')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
            tab === 'prestige'
              ? 'bg-glass-w10 text-retro-fg shadow-sm'
              : 'text-retro-muted hover:text-retro-fg'
          }`}
        >
          <Fire className="w-3.5 h-3.5" />
          <span>Prestige</span>
          <span className="font-mono text-2xs px-1 rounded-full bg-chrome-lav/20 text-chrome-lav font-bold">
            T{currentTier}
          </span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="min-h-0 flex-1 overflow-y-auto styled-scrollbar pr-0.5">
        {tab === 'tags' && <TagsTab />}
        {tab === 'caps' && <CapsTab />}
        {tab === 'prestige' && <PrestigeTab />}
      </div>
    </aside>
  )
}
