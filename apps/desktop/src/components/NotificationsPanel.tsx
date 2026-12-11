"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Trophy,
  Gamepad2,
  Flame,
  MessageSquare,
  Bell,
  Check,
  LogIn,
  Heart,
  UserPlus,
  Sparkles,
  ShoppingBag,
  X,
  AtSign,
  Users,
} from "lucide-react";
import { groupNotifications, groupTitle, groupItemIds, groupTarget, type NotifItem } from "../utils/groupNotifications";
import type { AppNotification, NotificationTarget } from "../utils/notifications";
import { playPress } from "../utils/sounds";
import { resolveMediaUrl } from "../utils/media";
import { formatAbsoluteTime } from "../utils/timeAgo";
import { generateFallbackName } from "@orbit/shared";
import { FeedbackState } from "../ui/kit";
import { classes, COLOR, FEEDBACK } from "../ui/tokens";

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body?: string | null;
  data?: any;
  read?: boolean;
  created_at: string;
}

export interface MatchInviteItem {
  id: string;
  inviter_id: string;
  status: string;
  inviter_name?: string | null;
  inviter_pfp_url?: string | null;
  created_at: string;
  expires_at: string;
}

export interface NotificationsPanelProps {
  notifications?: NotificationItem[];
  unreadCount?: number;
  /** Unread split per type, for per-row badges. */
  unreadByType?: Record<string, number>;
  invites?: MatchInviteItem[];
  onMarkAllRead: () => void;
  /** Mark just these notification ids read (per-group / per-row tap). */
  onMarkRead?: (ids: string[]) => void;
  /** Navigate to whatever the row names: post (+comment), profile, conversation,
   *  room, invite. Missing/inaccessible targets are handled by the caller. */
  onOpenTarget?: (target: NotificationTarget) => void;
  /** Courier-derived rows (DMs, sealed rooms) merged into the same list. */
  localItems?: AppNotification[];
  /** Peer-lane rows (reports/interactions about my content). */
  peerItems?: AppNotification[];
  onOpenLocalTarget?: (item: AppNotification) => void;
  onMarkLocalRead?: (keys: string[]) => void;
  onRespondInvite?: (inviteId: string, accept: boolean) => void;
  onRespondBabecock?: (inviteId: string, accept: boolean) => void;
  onOpenBabecock?: () => void;
  embedded?: boolean;
  onClose?: () => void;
}

const TYPE_ICONS: Record<string, React.ReactNode> = {
  match_invite: <Gamepad2 className="w-4 h-4 text-success-fg" />,
  match_result: <Trophy className="w-4 h-4 text-warning-fg" />,
  pm: <MessageSquare className="w-4 h-4 text-info-fg" />,
  babecock_invite: <Flame className="w-4 h-4 text-danger-fg" />,
  babecock_start: <Flame className="w-4 h-4 text-danger-fg" />,
  like: <Heart className="w-4 h-4 text-danger-fg fill-danger" />,
  comment: <MessageSquare className="w-4 h-4 text-info-fg" />,
  follow: <UserPlus className="w-4 h-4 text-chrome-lav" />,
  card_received: <Sparkles className="w-4 h-4 text-warning-fg" />,
  // Was missing: the group fold still folded these, but the row fell back to a
  // generic bell, so "bought your card" had no icon.
  card_purchase: <ShoppingBag className="w-4 h-4 text-success-fg" />,
  reply: <MessageSquare className="w-4 h-4 text-info-fg" />,
  comment_like: <Heart className="w-4 h-4 text-danger-fg" />,
  mention: <AtSign className="w-4 h-4 text-warning-fg" />,
  dm: <MessageSquare className="w-4 h-4 text-info-fg" />,
  room: <Users className="w-4 h-4 text-chrome-lav" />,
  system: <Bell className="w-4 h-4 text-retro-muted" />,
};

export function NotificationsPanel({
  notifications = [],
  unreadCount = 0,
  unreadByType = {},
  invites = [],
  onMarkAllRead,
  onMarkRead,
  onOpenTarget,
  localItems = [],
  peerItems = [],
  onOpenLocalTarget,
  onMarkLocalRead,
  onRespondInvite,
  onRespondBabecock,
  onOpenBabecock,
  embedded = false,
  onClose,
}: NotificationsPanelProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, []);

  const items = useMemo(
    () =>
      [...notifications]
        .filter((n) => n.id)
        .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || "")),
    [notifications]
  );
  // Instagram-style fold: "Rafael and 3 others liked your post" — pure view
  // logic over the server list (already capped at 50, no memo needed).
  const groups = useMemo(() => groupNotifications(items as unknown as NotifItem[]), [items]);


  const openInvites = invites.filter((invite) => new Date(invite.expires_at).getTime() > now);

  // Per-type summary line, so "likes" and "follows" are legible instead of one
  // anonymous total. Only rendered when the split actually says something.
  const unreadBreakdown = useMemo(() => {
    const entries = Object.entries(unreadByType).filter(([, n]) => n > 0)
    if (entries.length < 2) return ''
    const LABELS: Record<string, string> = {
      like: 'likes', comment: 'comments', reply: 'replies', comment_like: 'comment likes',
      mention: 'mentions', follow: 'follows',
      card_purchase: 'purchases', card_received: 'cards', pm: 'messages',
      dm: 'messages', room: 'room messages',
    }
    return entries
      .sort((a, b) => b[1] - a[1])
      .map(([type, n]) => `${n} ${LABELS[type] || type}`)
      .join(' · ')
  }, [unreadByType]);

  return (
    <div className={`flex flex-col h-full min-h-0 overflow-hidden ${embedded ? 'bg-transparent' : 'solid-panel'}`}>
      <div className="px-3 py-2 border-b border-edge flex items-center justify-between shrink-0 bg-glass-w5">
        {/* Embedded in the sidebar, the sidebar header already says
            "Notifications" — repeating it here was two titles stacked. */}
        {!embedded ? (
          <span className="flex items-center gap-1.5 text-xs font-medium text-retro-fg">
            <Bell className="w-3.5 h-3.5" />
            Notifications
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-2xs font-bold leading-none bg-retro-accent text-retro-accent-text tabular-nums">
                {unreadCount}
              </span>
            )}
          </span>
        ) : unreadCount > 0 ? (
          <span className="px-1.5 py-0.5 rounded-full text-2xs font-bold leading-none bg-retro-accent text-retro-accent-text tabular-nums">
            {unreadCount}
          </span>
        ) : <span />}
        <div className="flex items-center gap-1">
          {items.length > 0 || peerItems.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                playPress(700);
                onMarkAllRead();
                // Peer-lane rows are ALERTS, not unread messages, so "mark all
                // read" clears them too. The courier lane (DMs/rooms) is
                // deliberately left alone: a DM is a real unread message,
                // cleared by opening the conversation, never dismissed.
                if (peerItems.length > 0) onMarkLocalRead?.(peerItems.map((i) => i.key));
              }}
              className="glass-action px-2 py-0.5 rounded text-2xs cursor-pointer text-retro-muted hover:text-retro-fg"
            >
              Mark all read
            </button>
          ) : null}
          {onClose && (
            <button
              type="button"
              onClick={() => {
                playPress(700);
                onClose();
              }}
              aria-label="Close notifications"
              className="p-1 rounded-md hover:bg-glass-w8 text-retro-muted hover:text-retro-fg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
      {unreadBreakdown && (
        <div className={classes(FEEDBACK.strip, FEEDBACK.stripStart, 'border-b', COLOR.edge, 'shrink-0')}>
          {unreadBreakdown}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar p-2 space-y-1">
        {/* Courier lanes: DMs + sealed rooms. Derived from the durable message
            stores, so reading one here is the same stamp the chat badge uses. */}
        {localItems.length > 0 && (
          <div className="mb-2 space-y-1">
            <div className="px-3 py-1.5 text-xs font-medium text-retro-muted">Messages</div>
            {localItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  playPress(700);
                  onMarkLocalRead?.([item.key]);
                  onOpenLocalTarget?.(item);
                }}
                className="glass-inset w-full p-3 rounded-lg flex items-start gap-3 text-left cursor-pointer hover:bg-glass-w8 transition-colors"
              >
                <div className="w-8 h-8 rounded-full glass-inset flex items-center justify-center shrink-0">
                  {TYPE_ICONS[item.type] || <Bell className="w-4 h-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-retro-fg truncate">{item.title}</p>
                    <span className="w-1.5 h-1.5 rounded-full bg-retro-accent shrink-0" />
                  </div>
                  {item.body && (
                    <p className="text-xs text-retro-muted mt-0.5 truncate">{item.body}</p>
                  )}
                  {typeof item.mentions === 'number' && item.mentions > 0 && (
                    <span className="mt-1 inline-flex items-center gap-1 text-2xs font-bold text-warning-fg">
                      <AtSign className="w-3 h-3" />
                      {item.mentions === 1 ? '1 mention' : `${item.mentions} mentions`}
                    </span>
                  )}
                  <time className="mt-1 block text-2xs text-retro-muted" dateTime={item.createdAt}>
                    {formatAbsoluteTime(item.createdAt, { dateStyle: "short", timeStyle: "short" })}
                  </time>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Peer lane: signed operations about MY content (reports, soon
            follows/likes/comments). These have no node row, so they were
            counted by the badge but never rendered — the badge could not
            clear. Tapping opens the post/comment and marks the row read
            durably (the same handler the courier rows use). */}
        {peerItems.length > 0 && (
          <div className="mb-2 space-y-1">
            <div className="px-3 py-1.5 text-xs font-medium text-retro-muted">From your peers</div>
            {peerItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  playPress(700);
                  onMarkLocalRead?.([item.key]);
                  onOpenTarget?.(item.target);
                }}
                className="glass-inset w-full p-3 rounded-lg flex items-start gap-3 text-left cursor-pointer hover:bg-glass-w8 transition-colors"
              >
                <div className="w-8 h-8 rounded-full glass-inset flex items-center justify-center shrink-0">
                  {TYPE_ICONS[item.type] || <Bell className="w-4 h-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-retro-fg truncate">{item.title}</p>
                    {!item.read && <span className="w-1.5 h-1.5 rounded-full bg-retro-accent shrink-0" />}
                  </div>
                  {item.body && (
                    <p className="text-xs text-retro-muted mt-0.5 truncate">{item.body}</p>
                  )}
                  <time className="mt-1 block text-2xs text-retro-muted" dateTime={item.createdAt}>
                    {formatAbsoluteTime(item.createdAt, { dateStyle: "short", timeStyle: "short" })}
                  </time>
                </div>
              </button>
            ))}
          </div>
        )}

        {openInvites.length > 0 && (
          <div className="mb-2 space-y-1">
            <div className="px-3 py-1.5 text-xs font-medium text-retro-muted">
              Invites
            </div>
            {openInvites.map((inv) => {
              const secondsLeft = Math.max(0, Math.ceil((new Date(inv.expires_at).getTime() - now) / 1000));
              return (
                <div
                  key={inv.id}
                  className="glass-inset p-3 rounded-xl flex items-center gap-3"
                >
                  <div className="w-9 h-9 rounded-full overflow-hidden glass-field flex items-center justify-center text-xs font-medium shrink-0">
                    {inv.inviter_pfp_url ? (
                      <img
                        src={resolveMediaUrl(inv.inviter_pfp_url)}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      (inv.inviter_name || "U").charAt(0).toUpperCase()
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-retro-fg truncate">
                      {inv.inviter_name?.trim() || generateFallbackName(inv.inviter_id)}
                    </p>
                    <p className="text-xs text-retro-muted">
                      Challenged you to a duel · expires in {secondsLeft}s
                    </p>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => { onRespondInvite?.(inv.id, true); }}
                      className="glass-action glass-action-primary flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
                    >
                      <Check className="w-3 h-3" /> Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => { onRespondInvite?.(inv.id, false); }}
                      className="glass-action px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {items.length === 0 && openInvites.length === 0 && localItems.length === 0 && peerItems.length === 0 ? (
          <FeedbackState
            compact
            icon={<Bell className={FEEDBACK.icon} />}
            title="No notifications"
            description="Likes, comments, replies, mentions, follows, duels and invites will appear here."
          />
        ) : (
          groups.map((g) => {
            const n = g.items[0];
            const isBabecockInvite = n.type === "babecock_invite";
            const inviteId = typeof n.data === 'string' ? (() => { try { return JSON.parse(n.data)?.invite_id; } catch { return undefined; } })() : (n.data as { invite_id?: string })?.invite_id;
            const title = g.items.length > 1 ? groupTitle(g.type, g.actors) : n.title;
            // Tapping a group marks exactly its rows read and jumps to whatever
            // it folds around (the post, else the actor). Rows used to be inert.
            const actionable = Boolean(onOpenTarget) && !isBabecockInvite;
            return (
              <div
                key={g.key}
                role={actionable ? 'button' : undefined}
                tabIndex={actionable ? 0 : undefined}
                aria-label={actionable ? `Open: ${title}` : undefined}
                onClick={actionable ? () => {
                  playPress(700);
                  if (g.unread > 0) onMarkRead?.(groupItemIds(g));
                  onOpenTarget?.(groupTarget(g));
                } : undefined}
                onKeyDown={actionable ? (e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  if (g.unread > 0) onMarkRead?.(groupItemIds(g));
                  onOpenTarget?.(groupTarget(g));
                } : undefined}
                className={`p-3 rounded-lg flex items-start gap-3 border ${
                  g.unread === 0
                    ? "border-edge bg-glass-w5"
                    : "glass-inset border-edge"
                }${actionable ? ' cursor-pointer hover:bg-glass-w8 transition-colors' : ''}`}
              >
                <div className="w-8 h-8 rounded-full glass-inset flex items-center justify-center shrink-0">
                  {TYPE_ICONS[n.type] || <Bell className="w-4 h-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-retro-fg truncate">
                      {title}
                      {g.items.length > 1 && (
                        <span className="text-retro-muted"> · {g.items.length}</span>
                      )}
                    </p>
                    {g.unread > 0 && (
                      <span className="w-1.5 h-1.5 rounded-full bg-retro-accent shrink-0" />
                    )}
                  </div>
                  {n.body && (
                    <p className="text-xs text-retro-muted mt-0.5">
                      {n.body}
                    </p>
                  )}
                  {isBabecockInvite && inviteId && (
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          playPress(800);
                          onRespondBabecock?.(inviteId, true);
                          onOpenBabecock?.();
                        }}
                        className="glass-action glass-action-primary inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
                      >
                        <LogIn className="w-3 h-3" /> Accept &amp; join
                      </button>
                      <button
                        type="button"
                        onClick={() => { onRespondBabecock?.(inviteId, false); }}
                        className="px-2.5 py-1.5 rounded bg-surface-interactive border border-edge text-retro-body text-xs font-medium cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                  <time
                    className="mt-1 block text-2xs text-retro-muted"
                    dateTime={n.created_at}
                  >
                    {formatAbsoluteTime(n.created_at, {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </time>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
