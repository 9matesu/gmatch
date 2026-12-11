"use client";

// Dock preview (the "miniatura" the user asked for): the Chat dock no longer
// hosts a second full chat — it lists every room/channel with its last line
// and unread cue, and a row opens the unified Rooms chat (GMatchDMs) full
// size. One system, one surface; the dock is just a door.

import { Globe, GameController, Lock, Users, ChatCircle, ArrowRight } from '@phosphor-icons/react';
import { nameFor } from '../../game/nameDirectory';
import { UNKNOWN_NAME } from '../../utils/displayName';
import { playPress } from '../../utils/sounds';
import type { ThreadItem } from './GMatchDMs';
import { FeedbackState } from '../../ui/kit';

export interface PreviewRow {
  id: string;
  kind: 'lobby' | 'queue' | 'room' | 'group' | 'dm';
  name: string;
  last?: string;
  unread?: boolean;
}

export interface RoomsPreviewProps {
  rows: PreviewRow[];
  onOpenRow: (row: PreviewRow) => void;
  onOpenAll: () => void;
  toast?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
}

const ICONS = {
  lobby: Globe,
  queue: GameController,
  room: Lock,
  group: Users,
  dm: ChatCircle,
} as const;

export function RoomsPreview({ rows, onOpenRow, onOpenAll }: RoomsPreviewProps) {
  return (
    <div className="h-full min-h-0 flex flex-col rounded-xl overflow-hidden solid-panel">
      <div className="flex items-center justify-between px-3 py-2 border-b border-edge shrink-0 bg-glass-w5">
        <span className="text-xs font-medium text-retro-fg flex items-center gap-1.5">
          <ChatCircle className="w-3.5 h-3.5" />
          Chat
        </span>
        <button
          type="button"
          onClick={() => { playPress(720); onOpenAll(); }}
          className="inline-flex min-h-11 items-center gap-1 px-2 text-2xs text-retro-muted hover:text-retro-fg transition-colors cursor-pointer"
        >
          Open rooms
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar p-1.5 space-y-0.5">
        {rows.length === 0 && (
          <FeedbackState
            compact
            title="No rooms yet"
          />
        )}
        {rows.map((r) => {
          const Icon = ICONS[r.kind];
          return (
            <button
              key={`${r.kind}:${r.id}`}
              type="button"
              onClick={() => { playPress(760); onOpenRow(r); }}
              className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-left hover:bg-glass-w8 transition-colors cursor-pointer"
            >
              <span className="w-7 h-7 rounded-full bg-surface-raised border border-edge text-retro-muted shrink-0 flex items-center justify-center">
                <Icon className="w-3.5 h-3.5" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-xs font-medium text-retro-body truncate">{r.name}</span>
                <span className="block text-2xs text-retro-muted truncate">{r.last || 'No messages yet'}</span>
              </span>
              {r.unread && <span className="w-1.5 h-1.5 rounded-full bg-retro-accent shrink-0" aria-label="Unread" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Build preview rows from the same state the unified chat renders. Pure so
 * App wiring stays one memo and the shape is testable. */
export function buildPreviewRows(opts: {
  rooms: Array<{ id: string; name: string }>;
  roomLast: (roomId: string) => string | undefined;
  roomUnread: (roomId: string) => boolean;
  groups: Array<{ id: string; name: string }>;
  groupLast: (groupId: string) => string | undefined;
  threads: ThreadItem[];
  myOrbitId?: string;
  readIds?: Set<string>;
  lobbyLast?: string;
  queueLast?: string;
}): PreviewRow[] {
  const rows: PreviewRow[] = [
    { id: 'global_lobby', kind: 'lobby', name: 'Lobby Lounge', last: opts.lobbyLast },
    { id: 'card_queue', kind: 'queue', name: 'Card Queue', last: opts.queueLast },
  ];
  for (const r of opts.rooms) {
    rows.push({ id: r.id, kind: 'room', name: r.name, last: opts.roomLast(r.id), unread: opts.roomUnread(r.id) });
  }
  for (const g of opts.groups) {
    rows.push({ id: g.id, kind: 'group', name: g.name, last: opts.groupLast(g.id) });
  }
  for (const t of opts.threads) {
    if (!t.peer_id || t.peer_id === opts.myOrbitId) continue;
    const unread = Boolean(t.last_sender_id && t.last_sender_id !== opts.myOrbitId && !(opts.readIds?.has(t.peer_id)));
    rows.push({
      id: t.peer_id,
      kind: 'dm',
      // Not `|| 'User'`. In courier mode the thread row deliberately carries a
      // null peer_name (the hub resolves it from the directory), so every DM
      // row in the dock was hard-labelled "User" for everyone. The directory
      // is the same source the message stream uses, so the dock and the
      // conversation now agree.
      name: t.peer_name || nameFor(t.peer_id) || UNKNOWN_NAME,
      last: t.last_body,
      unread,
    });
  }
  return rows;
}
