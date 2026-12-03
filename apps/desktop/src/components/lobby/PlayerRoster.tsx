"use client"

import { useMemo } from 'react'
import { Layers } from 'lucide-react'
import { parseTags, type User } from '@orbit/shared'
import { isUserOnline } from '../../utils/presence'
import { usePresence } from '../../game/presenceStore'
import { Avatar } from '../Avatar'
import { RARITY } from '../../ui/tokens'

/** Bounded real-card preview from the lobby roster (no cards are invented). */
export interface PlayerCardPreview {
  id: string
  name: string | null
  rarity: string
  frame: string
  value: number
}

interface PlayerInfo {
  id: string
  display_name: string | null
  pfp_url: string | null
  tags: string[]
  queueStatus: 'in_match' | 'in_queue' | 'idle' | 'online'
  activeMatchId?: string
  matchRound?: number
  cards?: PlayerCardPreview[]
  card_count?: number
  crossNode?: boolean
}

type Segment =
  | { kind: 'pair'; matchId: string; players: PlayerInfo[] }
  | { kind: 'solo'; player: PlayerInfo }

export interface PlayerRosterProps {
  players: PlayerInfo[]
  selfId: string
  spectateRequesting: string | null
  users?: User[]
  profilePics?: Record<string, string>
  onOpenProfile?: (user: User) => void
  onSpectate?: (matchId: string) => void
  loading?: boolean
  state?: unknown
}

function CardStrip({ cards, cardCount }: { cards?: PlayerCardPreview[]; cardCount?: number }) {
  if (!cards || cards.length === 0) return null
  const remaining = Math.max(0, (cardCount ?? cards.length) - cards.length)
  return (
    <div
      data-testid="player-cards"
      className="flex items-center gap-1 min-w-0 mt-0.5"
      aria-label={`${cardCount ?? cards.length} cards`}
    >
      {cards.slice(0, 3).map((card) => {
        const rarity = RARITY[card.rarity as keyof typeof RARITY] || RARITY.common
        return (
          <span
            key={card.id}
            data-testid="player-card"
            title={`${card.name?.trim() || 'Card'} · ${card.rarity || 'common'}`}
            className={`inline-flex items-center gap-0.5 min-w-0 max-w-[72px] px-1 py-0.5 rounded border border-edge bg-surface-raised text-2xs ${rarity}`}
          >
            <Layers className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{card.name?.trim() || 'Card'}</span>
          </span>
        )
      })}
      {remaining > 0 && (
        <span
          data-testid="player-card-count"
          title={`${remaining} more cards`}
          className="shrink-0 font-mono text-2xs text-retro-muted"
        >
          +{remaining}
        </span>
      )}
    </div>
  )
}

function PlayerTile({
  player,
  selfId,
  users,
  profilePics,
  onOpenProfile,
}: {
  player: PlayerInfo
  selfId: string
  users?: User[]
  profilePics?: Record<string, string>
  onOpenProfile?: (user: User) => void
}) {
  const isPlaying = player.queueStatus === 'in_match'

  const base = users?.find(u => u.id === player.id)
  // One presence rule for the whole app: read the shared store, the same
  // record the profile modal and the chat list read. Each surface used to
  // re-derive this from whatever object it held, which is how the badge
  // beside the button and the modal it opens could say opposite things.
  //
  // Two fallbacks remain for players the store has never seen: the roster's
  // own sighting, and — with no roster row at all — membership of the
  // server's online_users list, which is what `queueStatus: 'online'` encodes.
  const inLiveRoster =
    player.queueStatus === 'online' || player.queueStatus === 'in_match' || player.queueStatus === 'in_queue'
  const storeKnows = usePresence((s) => s.records.has(player.id))
  const storeOnline = usePresence((s) => s.isOnline(player.id, Date.now()))
  const presentOnline = storeKnows
    ? storeOnline
    : isUserOnline(base ?? { online: inLiveRoster })
  let localSelfPfp = ''
  if (player.id === selfId && typeof window !== 'undefined') {
    try {
      localSelfPfp = localStorage.getItem('orbit_pfp_url') || ''
    } catch { }
  }
  const effectivePfp = player.pfp_url || base?.pfp_url || profilePics?.[player.id] || localSelfPfp || undefined

  const handleClick = () => {
    // The arena's roster IS a live presence source: `queueStatus` is only
    // 'online' for players the server's online_users query returned, i.e.
    // last_seen inside the 60s window. The fallback branch below used to carry
    // no presence fields at all, so opening a profile for someone outside the
    // 100-row user directory handed the modal a record that isUserOnline reads
    // as Offline — while the badge right next to the button said Online.
    const inLiveRoster = player.queueStatus === 'online' || player.queueStatus === 'in_match' || player.queueStatus === 'in_queue'
    const userObj: User = base
      ? {
          ...base,
          display_name: (player.display_name && player.display_name.trim()) ? player.display_name : base.display_name,
          pfp_url: effectivePfp || base.pfp_url,
          tags: (player.tags && player.tags.length > 0 ? player.tags : base.tags) as string[],
        }
      : ({
          id: player.id,
          display_name: player.display_name,
          pfp_url: effectivePfp,
          tags: player.tags,
          online: inLiveRoster,
        } as User)
    onOpenProfile?.(userObj)
  }

  return (
    <div
      onClick={handleClick}
      title={`View ${player.display_name || 'player'}'s profile`}
      className={`relative aspect-[5/4] overflow-hidden rounded-lg border cursor-pointer group transition bg-surface-canvas ${
        isPlaying
          ? 'border-retro-accent/60'
          : player.queueStatus === 'in_queue'
          ? 'border-retro-warning/50'
          : player.id === selfId
          ? 'border-retro-accent/30'
          : 'border-edge'
      } hover:border-retro-accent/60`}
    >
      <Avatar id={player.id} imageUrl={effectivePfp} fill />

      <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/80 via-black/30 to-transparent pointer-events-none" />

      <span
        title={player.crossNode ? 'This player is on another node. Join the same server to duel.' : undefined}
        className={`absolute top-1.5 left-1.5 z-20 text-2xs font-semibold px-1.5 py-0.5 rounded whitespace-nowrap ${
          player.crossNode
            ? 'bg-surface-raised/90 text-retro-muted'
            : isPlaying
            ? 'bg-surface-raised/90 text-retro-accent'
            : player.queueStatus === 'in_queue'
            ? 'bg-surface-raised/90 text-retro-warning'
            : player.queueStatus === 'idle'
            ? 'bg-surface-raised/90 text-retro-muted'
            : 'bg-surface-raised/90 text-retro-online'
        }`}
      >
        {player.crossNode
          ? 'Other node'
          : isPlaying
          ? `R${player.matchRound || 1}/5`
          : !presentOnline
          ? 'Offline'
          : player.queueStatus === 'in_queue'
          ? 'Queued'
          : player.queueStatus === 'idle'
          ? 'Idle'
          : 'Online'}
      </span>

      {player.id === selfId && (
        <span className="absolute top-1.5 right-1.5 z-20 text-2xs font-semibold text-retro-accent">
          You
        </span>
      )}

      <div className="absolute inset-x-0 bottom-0 z-20 p-1.5">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            handleClick()
          }}
          className="text-xs font-medium truncate text-retro-fg drop-shadow"
          title={player.display_name || player.id}
        >
          <span className="truncate">
            {player.display_name?.trim() || 'Unknown User'}
          </span>
        </button>
        <CardStrip cards={player.cards} cardCount={player.card_count} />
        <div className="flex items-center gap-1 min-w-0 mt-0.5">
          {(() => {
            const tags = parseTags(player.tags)
            return tags.length > 0 ? (
              <span className="text-2xs text-retro-muted truncate">
                {tags.slice(0, 2).map((t) => `#${t}`).join(' ')}
              </span>
            ) : null
          })()}
        </div>
      </div>
    </div>
  )
}

function DuelPair({
  matchId,
  players,
  selfId,
  spectateRequesting,
  users,
  profilePics,
  onOpenProfile,
  onSpectate,
}: {
  matchId: string
  players: PlayerInfo[]
  selfId: string
  spectateRequesting: string | null
  users?: User[]
  profilePics?: Record<string, string>
  onOpenProfile?: (user: User) => void
  onSpectate?: (matchId: string) => void
}) {
  return (
    <div className="col-span-2 sm:col-span-3 md:col-span-4 lg:col-span-5">
      <div className="flex items-center justify-between gap-3 bg-surface-raised border border-edge rounded-lg px-3 py-2 mb-1.5">
        <div className="flex items-center gap-2 min-w-0 text-xs font-medium text-retro-muted truncate">
          <span className="w-1.5 h-1.5 rounded-full bg-retro-accent flex-shrink-0" />
          {players.map((m, index) => (
            <span key={m.id} className="inline-flex min-w-0 items-center">
              {index > 0 && <span className="mx-1">vs</span>}
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  const base = users?.find((u) => u.id === m.id)
                  onOpenProfile?.(base ? { ...base, display_name: m.display_name || base.display_name, pfp_url: m.pfp_url || base.pfp_url } : {
                    id: m.id,
                    display_name: m.display_name,
                    pfp_url: m.pfp_url,
                    tags: m.tags,
                    // A live duel means the server has them in a match right
                    // now — same reasoning as the roster tile above.
                    online: true,
                  } as User)
                }}
                className="truncate text-retro-body hover:text-retro-accent hover:underline cursor-pointer"
                title={`View ${m.display_name?.trim() || 'Unknown User'}'s profile`}
              >
                {m.display_name?.trim() || 'Unknown User'}
              </button>
            </span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {players.map((p) => (
          <PlayerTile
            key={p.id}
            player={p}
            selfId={selfId}
            users={users}
            profilePics={profilePics}
            onOpenProfile={onOpenProfile}
          />
        ))}
      </div>
      <button
        type="button"
        disabled={spectateRequesting === matchId}
        onClick={() => void onSpectate?.(matchId)}
        className="mt-1.5 w-full py-2 text-xs font-medium text-retro-accent bg-surface-raised border border-retro-accent/30 hover:bg-surface-interactive rounded-lg cursor-pointer transition-colors disabled:opacity-40"
      >
        {spectateRequesting === matchId ? 'Connecting...' : 'Spectate'}
      </button>
    </div>
  )
}

export function PlayerRoster({
  players,
  selfId,
  spectateRequesting,
  users,
  profilePics,
  onOpenProfile,
  onSpectate,
  loading,
  state,
}: PlayerRosterProps) {
  const segments = useMemo<Segment[]>(() => {
    const result: Segment[] = []
    const placed = new Set<string>()
    for (const p of players) {
      if (placed.has(p.id)) continue
      if (p.queueStatus === 'in_match' && p.activeMatchId) {
        const members = players.filter((m) => m.activeMatchId === p.activeMatchId)
        for (const m of members) placed.add(m.id)
        result.push({ kind: 'pair', matchId: p.activeMatchId, players: members })
      } else {
        placed.add(p.id)
        result.push({ kind: 'solo', player: p })
      }
    }
    return result
  }, [players])

  if (loading && !state) {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="border border-edge p-3 flex flex-col items-center gap-2 rounded">
              <div className="skeleton w-8 h-8 rounded-full" />
              <div className="skeleton w-full h-3" />
              <div className="skeleton w-16 h-2.5" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (players.length === 0) {
    return (
      <div className="border border-dashed border-edge rounded-lg p-8 text-center">
        <p className="text-xs text-retro-muted">Nobody online yet.</p>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
      {segments.map((seg, segIdx) => {
        if (seg.kind === 'pair') {
          return (
            <DuelPair
              key={`pair-${seg.matchId}-${segIdx}`}
              matchId={seg.matchId}
              players={seg.players}
              selfId={selfId}
              spectateRequesting={spectateRequesting}
              users={users}
              profilePics={profilePics}
              onOpenProfile={onOpenProfile}
              onSpectate={onSpectate}
            />
          )
        }
        return (
          <PlayerTile
            key={seg.player.id}
            player={seg.player}
            selfId={selfId}
            users={users}
            profilePics={profilePics}
            onOpenProfile={onOpenProfile}
          />
        )
      })}
    </div>
  )
}

export type { PlayerInfo }
