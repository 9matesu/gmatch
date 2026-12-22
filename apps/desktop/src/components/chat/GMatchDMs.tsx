"use client";

import { useState, useEffect, useRef, useMemo, useCallback, Fragment } from 'react';
import { playPress } from '../../utils/sounds';
import { useObjectImage } from '../../hooks/useObjectImage';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { isDmRetrying, subscribeDmRetryChanges } from '../../utils/mail-dm';
import { GroupMembersPopover, type GroupMember } from './GroupMembersPopover';
import {
  PaperPlaneRight,
  MagnifyingGlass,
  CaretLeft,
  ChatCircle,
  Users,
  GameController,
  Globe,
  Plus,
  X,
  Copy,
  ArrowBendUpLeft,
  Trash,
  Flag,
  Clock,
  Images,
  PencilSimple,
  Checks,
  Check,
  Lock,
  SignOut,
  ForkKnife,
  Coins,
} from '@phosphor-icons/react';
import type { OrbitIdentity } from '@orbit/crypto';
import type { User } from '@orbit/shared';
import type { ChatMessage } from '../../hooks/useP2P';
import { orbitFetch } from '../../utils/api';
import { formatDate, formatTime } from '../../utils/formatDate';
import { Avatar } from '../Avatar';
import { ChatAttachment, ChatCardShare } from './ChatMedia';
import { DropZone, readClipboard } from '../DropZone';
import { ChatPlayerList } from './ChatPlayerList';
import type { PeerRoster } from '../../utils/peerRoster';
import { Linkify } from '../Linkify';
import { chatDisplayName } from './chatDisplayName';
import { nameFor, nameRoster as nameRosterFromDirectory, rememberName } from '../../game/nameDirectory';
import { groupMessagesByDay } from '../../utils/chatDays';
import { searchThread } from '../../utils/dmSearch';
import { UNKNOWN_NAME } from '../../utils/displayName';
import { Button, Checkbox, FeedbackState, Input, Textarea } from '../../ui/kit';
import { BUTTON_FEEDBACK, CHAT, CHROME, classes, COLOR, FEEDBACK, FIELD, ICON, STATUS } from '../../ui/tokens';

import { logger } from '../../utils/logger'
import { SendCardModal } from '../cards/SendCardModal';
import { useMediaPicker } from '../media/MediaPickerModal';
import { selectionToFile } from '../media/picker';
import { registerLocalObject } from '../../utils/p2pSwarm';
import { EmojiReaction } from '../ui/EmojiReaction';
import {
  cardShareFromCanonical, encodeCardToken, parseCardText, type CardShare,
} from '../../utils/cardChat';
import { type CanonicalCard } from '../../utils/cardCollection';
import {
  EMOTE_MAX_BYTES, emoteCode, hashEmoteBytes, loadEmotes, normaliseEmoteKey,
  saveEmote, validateEmoteBlob, type CustomEmote,
} from '../../utils/customEmotes';
import {
  challengerOf, commit, encodeCommitToken, encodeRevealToken, matchIdFor,
  parseDuelToken, randomSeed, verify, winner,
} from '../../utils/duelSeed';
import type { DmEmoteRef } from '../../utils/mail-dm';
import { useFeedingChallenge } from '../../hooks/useFeedingChallenge';
import { FeedingChallengeOverlay } from './feeding';

/**
 * A wager lives only in this session's DM surface — no node, no reward ledger.
 * shortcut: session-only, no replay after reload; upgrade only if a real
 * local pts/shards chat action is added by the game store owner.
 */
interface Wager {
  matchId: string
  seed: string
  commitment: string
  share: CardShare
  peerId: string
  /** A = the lexicographically smaller orbit id, shared by both sides. */
  role: 'A' | 'B'
  peerCommitment?: string
  peerSeed?: string
}

/** One reaction glyph: bytes from the local object store, or the short code. */
function EmoteGlyph({ code, hash, identity }: { code: string; hash?: string; identity: OrbitIdentity | null }) {
  const img = useObjectImage(hash || null, identity);
  if (hash && img.url) {
    return <img src={img.url} alt={code} title={code} className="w-5 h-5 rounded object-cover border border-edge" />;
  }
  return <span className="text-2xs font-semibold">{code}</span>;
}

export interface PeerInfo {
  orbitId: string;
  name?: string;
  pfp?: string;
  is_online?: boolean;
  last_seen?: string;
}

export interface ThreadItem {
  peer_id: string;
  peer_name?: string | null;
  last_id?: string;
  last_body?: string;
  last_sender_id?: string;
  last_created_at?: string;
}

export interface GroupInfo {
  id: string;
  name: string;
  owner_id: string;
  member_count: number;
  is_member: number;
  /** Where the conversation travels: a sealed room (the node cannot read it)
   *  or the node's own group route. Absent means "not measured yet". */
  transport?: 'sealed' | 'node';
}

// GROUP_WINDOW_MS now lives with the block grouping it belongs to, in
// utils/chatDays.ts, alongside the day separators computed in the same pass.

type OpenTarget = 'group' | 'lobby' | 'queue' | 'peer' | 'room' | null;

// Stable empty defaults. A literal `= []` in the destructuring mints a NEW
// array on every render, which silently defeats every memo that depends on
// it (the search memo never hit because of exactly this).
const NO_MESSAGES: ChatMessage[] = [];
const NO_PEERS: PeerInfo[] = [];
const NO_THREADS: ThreadItem[] = [];
const NO_GROUPS: GroupInfo[] = [];
const NO_ROOMS: RoomInfo[] = [];
const NO_USERS: User[] = [];
const NO_PROFILE_PICS: Record<string, string> = {};
const NO_GROUP_MESSAGES: Record<string, ChatMessage[]> = {};

export interface RoomInfo {
  id: string;
  name: string;
  ownerId: string;
  members: string[];
  epoch: number;
  /** ms stamp of the last time the user opened this room (unread cue). */
  seenAt?: number;
}

export function GMatchDMs({
  identity,
  chatMessages = NO_MESSAGES,
  pmMessages = NO_MESSAGES,
  activePmPeer,
  peers = NO_PEERS,
  threads = NO_THREADS,
  profilePics = NO_PROFILE_PICS,
  myDisplayName = 'You',
  groups = NO_GROUPS,
  groupMessages = NO_GROUP_MESSAGES,
  showRooms = false,
  rooms = NO_ROOMS,
  activeRoomId = null,
  onSelectRoom,
  onCreateRoom,
  onInviteRoom,
  onSayRoom,
  onLeaveRoom,
  getRoomMessages,
  onSendMessage,
  onSendPm,
  onSelectPeer,
  onBackToThreads,
  onReportMessage,
  onReportUser,
  onDeleteMessage,
  onDeleteThread,
  onEditMessage,
  onReactMessage,
  onDeleteForEveryone,
  onInviteToGame,
  inviteUnavailableReason = null,
  serverLaneReason = null,
  onTyping,
  peerTyping = false,
  seenByPeer,
  unreadByPeer,
  mentionByPeer,
  onCreateGroup,
  onOpenAttachment,
  onSendGroupMessage,
  onLeaveGroup,
  onLoadGroupMessages,
  onLoadGroupMembers,
  onAddGroupMembers,
  onSelectGroup,
  onOpenProfile,
  onUserContext,
  activeGroupId,
  onOpenImage,
  onLoadHistory,
  users = NO_USERS,
  roster,
  cards,
  openWagerForPeerId,
  onOpenWagerConsumed,
}: {
  identity: OrbitIdentity | null;
  chatMessages?: ChatMessage[];
  pmMessages?: ChatMessage[];
  activePmPeer: PeerInfo | null;
  peers: PeerInfo[];
  threads?: ThreadItem[];
  profilePics: Record<string, string>;
  myDisplayName?: string;
  groups?: GroupInfo[];
  groupMessages?: Record<string, ChatMessage[]>;
  activeGroupId?: string | null;
  showRooms?: boolean;
  rooms?: RoomInfo[];
  activeRoomId?: string | null;
  onSelectRoom?: (roomId: string | null) => void;
  onCreateRoom?: (name: string) => RoomInfo | null;
  onInviteRoom?: (roomId: string, peerId: string) => Promise<boolean>;
  onSayRoom?: (roomId: string, text: string) => void;
  onLeaveRoom?: (roomId: string) => void;
  getRoomMessages?: (roomId: string) => ChatMessage[];
  onSendMessage?: (text: string, channel?: string, attachment?: { id: string; url: string; isVideo?: boolean }) => void;
  onSendPm?: (peerId: string, text: string, replyToId?: string, attachment?: { id: string; url: string; isVideo?: boolean }, card?: CardShare) => void;
  /**
   * Open the attachment modal, optionally pre-seeded from a paste: `files` for
   * a copied image, `url` for a pasted image link. Pre-seeding (rather than
   * uploading silently) keeps the crop step, preview and validation in one
   * place instead of duplicating them for pasted media.
   */
  onOpenAttachment?: (
    target: 'pm' | 'group' | 'lobby',
    peerId?: string,
    groupId?: string,
    replyToId?: string,
    files?: File[],
    url?: string,
  ) => void;
  onSelectPeer: (peer: PeerInfo | null) => void;
  onBackToThreads?: () => void;
  onReportMessage?: (messageId: string) => void;
  onReportUser?: (userId: string) => void;
  onDeleteMessage?: (messageId: string, peerId: string) => void;
  onDeleteThread?: (peerId: string) => Promise<void>;
  /** Courier-lane edit. Resolves false when the peer could not be reached, so
   *  the UI can say the correction stayed local instead of implying delivery. */
  onEditMessage?: (peerId: string, messageId: string, text: string) => Promise<boolean>;
  /** Toggle one emoji reaction on a message. */
  onReactMessage?: (peerId: string, messageId: string, emoji: string, on: boolean, em?: DmEmoteRef) => void;
  /** Sealed delete for everyone. False => local delete happened, peer not told. */
  onDeleteForEveryone?: (peerId: string, messageId: string) => Promise<boolean>;
  /** Game invite from the directory. Server-authoritative; disabled (with a
   *  reason) on nodes that only relay sealed mail. */
  onInviteToGame?: (userId: string) => void;
  /** Why invites are unavailable on this node. Never null on a blind courier,
   *  so the button explains itself instead of 404-ing. */
  inviteUnavailableReason?: string | null;
  /** Non-null when this node does not host the server lanes (lobby/queue/
   *  groups). The composer explains it instead of failing the send. */
  serverLaneReason?: string | null;
  /** Called while the viewer types; the transport throttles the sealed ping. */
  onTyping?: (peerId: string) => void;
  /** True while the peer has a fresh typing ping for THIS conversation. */
  peerTyping?: boolean;
  /** peerId -> last seen stamp (new-message boundary). */
  seenByPeer?: Record<string, number>;
  /** peerId -> unread inbound messages past the seen stamp. */
  unreadByPeer?: Record<string, number>;
  /** peerId -> unread messages that mention the viewer. */
  mentionByPeer?: Record<string, number>;
  onCreateGroup?: (name: string, memberIds: string[]) => Promise<string | null>;
  onSendGroupMessage?: (groupId: string, text: string, replyToId?: string, attachment?: { id: string; url: string; isVideo?: boolean }) => void;
  onLeaveGroup?: (groupId: string) => void;
  onLoadGroupMessages?: (groupId: string) => void;
  onLoadGroupMembers?: (groupId: string) => Promise<GroupMember[]>;
  onAddGroupMembers?: (groupId: string, ids: string[]) => Promise<boolean> | void;
  onSelectGroup?: (groupId: string | null) => void;
  onOpenProfile?: (userId: string, user?: User) => void;
  /** Wave 3: route the thread right-click to the shared user context menu. */
  onUserContext?: (e: React.MouseEvent, userId: string, displayName: string) => void;
  onOpenImage?: (message: ChatMessage) => void;
  onLoadHistory?: (peerId: string, beforeTimestamp: string) => Promise<boolean>;
  users?: User[];
  /** THE one online roster. Forwarded to the player list so its header count
   *  cannot disagree with the CommandIsland chip. */
  roster?: PeerRoster;
  /** Owned cards for sharing/staking; fetched once from /api/cards when absent. */
  cards?: CanonicalCard[];
  /** Cross-node duel invite landed here (Arena): open the stake picker for
   *  this peer once, then clear via onOpenWagerConsumed. */
  openWagerForPeerId?: string | null;
  onOpenWagerConsumed?: () => void;
}) {
  const [inputText, setInputText] = useState('');
  // ONE hook instance for the whole chat surface: the overlay and the header
  // chip are two views of the same match state, never two feeds of transitions.
  const feeding = useFeedingChallenge(identity);
  const [feedingOpen, setFeedingOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // A retry is a real, transient send attempt. Re-render only while one is in
  // flight; the durable status stays 'failed' until a dm_ack proves delivery.
  const [, setRetryTick] = useState(0);
  useEffect(() => subscribeDmRetryChanges(() => setRetryTick((n) => n + 1)), []);
  // One menu for every message: opened at the cursor, clamped to the viewport.
  const [messageMenu, setMessageMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<{ id: string; url: string; isVideo: boolean } | null>(null);
  const messageStreamRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [inputText]);
  const [conversationSearch, setConversationSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  /**
   * Seen stamp captured when a conversation is opened. Without the snapshot
   * the "New messages" divider vanished the instant App marked the thread
   * read, which is exactly when the player needs it.
   */
  const [boundaryAt, setBoundaryAt] = useState<Record<string, number>>({});
  const [highlightedMessage, setHighlightedMessage] = useState<string | null>(null);
  /**
   * Which of the two mobile panes is showing: the conversation list or the open
   * conversation. Starts on the LIST on a phone (there is nothing to show yet,
   * and hiding the list would leave a blank column), and on the conversation from
   * md up, where both are visible side by side.
   */
  const [listMode, setListMode] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 768,
  );
  const [playersCollapsed, setPlayersCollapsed] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [showNewRoom, setShowNewRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [roomInvitePeer, setRoomInvitePeer] = useState('');
  const [showMembers, setShowMembers] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMembers, setNewGroupMembers] = useState<Set<string>>(new Set());
  const [editingMessage, setEditingMessage] = useState<{ id: string; text: string } | null>(null);
  const [deleteThreadPeerId, setDeleteThreadPeerId] = useState<string | null>(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // ── Card share + wager + custom emotes (all local / sealed-lane only) ──
  const [cardLibrary, setCardLibrary] = useState<CanonicalCard[] | null>(null);
  const [cardPanel, setCardPanel] = useState<'share' | 'stake' | null>(null);
  const [gamesOpen, setGamesOpen] = useState(false);
  const gamesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!gamesOpen) return
    const onDown = (e: PointerEvent) => {
      if (!gamesRef.current?.contains(e.target as Node)) setGamesOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setGamesOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [gamesOpen])
  // Arena cross-node invite: the moment this peer's DM is the open surface,
  // prime the stake picker and clear the request (once).
  useEffect(() => {
    if (openWagerForPeerId && activePmPeer?.orbitId === openWagerForPeerId) {
      void loadCards()
      setCardPanel('stake')
      onOpenWagerConsumed?.()
    }
  }, [openWagerForPeerId, activePmPeer?.orbitId])
  const [stakeMatchId, setStakeMatchId] = useState<string | null>(null);
  const [giftOpen, setGiftOpen] = useState(false);
  const [emotes, setEmotes] = useState<Record<string, CustomEmote>>({});
  const [emotePanel, setEmotePanel] = useState(false);
  const [emoteKeyDraft, setEmoteKeyDraft] = useState('');
  const [wager, setWager] = useState<Wager | null>(null);
  const [wagerOpen, setWagerOpen] = useState(false);
  const [dismissedMatch, setDismissedMatch] = useState<string | null>(null);
  const revealSentRef = useRef<string | null>(null);
  const emotePicker = useMediaPicker({ sources: ['upload'], accept: ['image'], title: 'Add emote' });

  useEffect(() => { setEmotes(loadEmotes(identity?.orbitId ?? null)); }, [identity?.orbitId]);

  // A wager belongs to one conversation: switching peers drops the stake panel
  // instead of showing the previous peer's match in the new chat.
  useEffect(() => {
    setWager(null);
    setWagerOpen(false);
    setFeedingOpen(false);
  }, [activePmPeer?.orbitId]);

  const loadCards = useCallback(async (): Promise<CanonicalCard[]> => {
    if (cards) return cards;
    if (cardLibrary) return cardLibrary;
    if (!identity) return [];
    try {
      const res = await orbitFetch('/api/cards', {}, identity);
      const data = await res.json().catch(() => ({}));
      const list: CanonicalCard[] = Array.isArray(data?.cards) ? data.cards : [];
      setCardLibrary(list);
      return list;
    } catch { return []; }
  }, [cards, cardLibrary, identity]);
  const ownedCards = (cards ?? cardLibrary ?? []).filter(
    (c) => !identity?.orbitId || c.ownerId === identity.orbitId,
  );

  // The chat main page defaults to the public lobby when nothing is selected.
  const openTarget: OpenTarget = listMode
    ? null
    : activeRoomId
    ? 'room'
    : activeGroupId
    ? 'group'
    : activePmPeer
    ? (activePmPeer.orbitId === 'global_lobby' ? 'lobby' : activePmPeer.orbitId === 'card_queue' ? 'queue' : 'peer')
    : 'lobby';

  const isLobbyGroup = openTarget === 'lobby';
  const isQueueGroup = openTarget === 'queue';
  /**
   * Lobby, queue and server groups are hosted by the node. A blind courier
   * relays sealed mail only, so on that node those lanes cannot receive a
   * message at all — the composer says why instead of letting the send fail.
   * Courier DMs and sealed rooms are unaffected (they never touch the node).
   */
  const laneUnavailableReason =
    serverLaneReason && (isLobbyGroup || isQueueGroup || openTarget === 'group')
      ? serverLaneReason
      : null;
  const activeRoom = showRooms ? (rooms.find((r) => r.id === activeRoomId) || null) : null;
  const roomUnread = (r: RoomInfo): boolean => {
    const last = (getRoomMessages?.(r.id) || []).slice(-1)[0];
    return !!last && last.senderId !== identity?.orbitId && last.timestamp > (r.seenAt || 0);
  };
  const roomMessages = useMemo<ChatMessage[]>(
    () => (showRooms && activeRoomId && getRoomMessages ? getRoomMessages(activeRoomId) : []),
    // getRoomMessages reads local courier state; recompute when it changes.
    [showRooms, activeRoomId, getRoomMessages, rooms]
  );

  // Latch the seen stamp for the conversation being opened. Kept in sync with
  // the shared unread source (App's dmSeen) instead of a second per-peer
  // "read" set, which is how new messages stopped re-marking a thread unread.
  useEffect(() => {
    const peerId = activePmPeer?.orbitId;
    if (!peerId || peerId === 'global_lobby' || peerId === 'card_queue') return;
    setBoundaryAt((prev) => (peerId in prev ? prev : { ...prev, [peerId]: seenByPeer?.[peerId] ?? 0 }));
  }, [activePmPeer?.orbitId, seenByPeer]);

  const lobbyMessages = useMemo(
    () => chatMessages.filter((m) => !m.channel || m.channel === 'global_lobby'),
    [chatMessages]
  );
  const queueMessages = useMemo(
    () => chatMessages.filter((m) => m.channel === 'card_queue'),
    [chatMessages]
  );

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = inputText.trim();
    if (!text && !pendingAttachment) return;
    // Room messages ride the sealed group envelope: attachments/replies are a
    // server-inbox feature; plain text only (the send button says so).
    if (openTarget === 'room' && pendingAttachment) return;

    playPress(920);
    if (openTarget === 'room' && activeRoomId) {
      onSayRoom?.(activeRoomId, text);
    } else if (openTarget === 'group' && activeGroupId) {
      onSendGroupMessage?.(activeGroupId, text || ' ', replyingTo?.id, pendingAttachment ?? undefined);
    } else if (isLobbyGroup) {
      onSendMessage?.(text || ' ', 'global_lobby', pendingAttachment ?? undefined);
    } else if (isQueueGroup) {
      onSendMessage?.(text || ' ', 'card_queue', pendingAttachment ?? undefined);
    } else if (activePmPeer) {
      onSendPm?.(activePmPeer.orbitId, text, replyingTo?.id, pendingAttachment ?? undefined);
    }
    setInputText('');
    setReplyingTo(null);
    setPendingAttachment(null);
  };

  /** Where an attachment can be sent right now, or null if attachments are off. */
  const attachmentTarget = (): { target: 'pm' | 'group' | 'lobby'; peerId?: string; groupId?: string } | null => {
    if (openTarget === 'group' && activeGroupId) return { target: 'group', groupId: activeGroupId };
    if (openTarget === 'peer' && activePmPeer) return { target: 'pm', peerId: activePmPeer.orbitId };
    if (isLobbyGroup) return { target: 'lobby' };
    return null;
  };

  /**
   * Inline notice for a rejected paste and for the copy-image result. The hub
   * has no toast surface of its own, and silently dropping a paste is exactly
   * the bug this replaces — the player needs to be told why nothing happened.
   */
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const showPasteNotice = useCallback((msg: string) => {
    setPasteNotice(msg);
    window.setTimeout(() => setPasteNotice((cur) => (cur === msg ? null : cur)), 2600);
  }, []);

  /** The ONE card action: a display-only share, never a transfer. */
  const shareCard = useCallback(async (card: CanonicalCard) => {
    const share = cardShareFromCanonical(card);
    if (!share) return;
    const token = encodeCardToken(share);
    if (isQueueGroup) onSendMessage?.(token, 'card_queue');
    else if (activePmPeer && openTarget === 'peer') {
      onSendPm?.(activePmPeer.orbitId, token, undefined, undefined, share);
    }
    setCardPanel(null);
    setStakeMatchId(null);
  }, [isQueueGroup, onSendMessage, activePmPeer, openTarget, onSendPm]);

  /** Start (or accept) a wager. Seeds/commitments travel in sealed DM text. */
  const beginWager = useCallback(async (card: CanonicalCard, adoptMatchId?: string) => {
    const share = cardShareFromCanonical(card);
    if (!share || !activePmPeer || openTarget !== 'peer' || !identity) return;
    const peerId = activePmPeer.orbitId;
    const matchId = adoptMatchId || matchIdFor(identity.orbitId, peerId);
    const role = challengerOf(matchId) === identity.orbitId ? 'A' : 'B';
    const seed = randomSeed();
    const commitment = commit(seed, matchId);
    if (!commitment) return;
    setWager({ matchId, seed, commitment, share, peerId, role });
    setCardPanel(null);
    setStakeMatchId(null);
    setWagerOpen(true);
    revealSentRef.current = null;
    const token = encodeCardToken(share);
    onSendPm?.(peerId, `${token} ${encodeCommitToken(matchId, commitment)}`, undefined, undefined, share);
  }, [activePmPeer, openTarget, identity, onSendPm]);

  const addEmote = useCallback(async () => {
    const key = normaliseEmoteKey(emoteKeyDraft);
    if (!key) { showPasteNotice('Use 1–12 letters, numbers or underscores.'); return; }
    const sel = await emotePicker.open();
    if (!sel) return;
    const file = await selectionToFile(sel, 'emote', { maxBytes: EMOTE_MAX_BYTES });
    if (!file) { showPasteNotice('That image could not be read from this device.'); return; }
    const reason = validateEmoteBlob(file);
    if (reason) { showPasteNotice(reason); return; }
    const hash = hashEmoteBytes(new Uint8Array(await file.arrayBuffer()));
    const next = saveEmote(identity?.orbitId ?? null, { key, hash, bytes: file.size });
    if (!next) { showPasteNotice('That emote already exists.'); return; }
    // Seed the bytes under their own hash in the existing durable local store.
    registerLocalObject(hash, file, { ownerId: identity?.orbitId, isChat: true });
    setEmotes(next);
    setEmotePanel(false);
    setEmoteKeyDraft('');
    showPasteNotice(`${emoteCode(key)} added.`);
  }, [emoteKeyDraft, emotePicker, identity, showPasteNotice]);

  const reactOn = useCallback((msg: ChatMessage, code: string, on: boolean) => {
    const hash = msg.reactionEmotes?.[code] || emotes[code]?.hash;
    const key = normaliseEmoteKey(code);
    onReactMessage?.(activePmPeer?.orbitId || '', msg.id, code, on, hash && key ? { k: key, h: hash } : undefined);
  }, [activePmPeer?.orbitId, emotes, onReactMessage]);

  /**
   * Paste into the composer.
   *
   * The composer's <form>/<textarea> sit OUTSIDE the DropZone, so paste events
   * here never reached its handler: pasting an image into a conversation did
   * nothing at all, and pasting a link was silently dropped because the chat
   * DropZone had no onPasteUrl. This handles it on the textarea itself, using
   * the shared readClipboard so both surfaces agree on what an image paste is.
   *
   * A pasted file is handed to the SAME attachment modal the paperclip opens
   * (pre-seeded), rather than uploaded behind the player's back — so the crop
   * step, the preview and the validation all still apply.
   */
  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const payload = readClipboard(e);
    if (payload.kind === 'text') return; // plain text: let the textarea paste it

    e.preventDefault();

    const where = attachmentTarget();
    if (!where) {
      // Sealed rooms are text-only (handleSend blocks attachments there too),
      // and the lobby/queue are broadcast text channels. Say so rather than
      // accepting the paste and dropping it.
      showPasteNotice(
        openTarget === 'room'
          ? 'Sealed rooms are text only.'
          : 'This conversation cannot take attachments.',
      );
      return;
    }

    if (payload.kind === 'files') {
      const image = payload.files.find((f) => f.type.startsWith('image/')) ?? payload.files[0];
      onOpenAttachment?.(where.target, where.peerId, where.groupId, replyingTo?.id, [image]);
      return;
    }

    if (payload.kind !== 'url') return; // 'empty' — nothing to attach

    // A pasted image URL goes through the same modal, which is the only place
    // that can resolve and validate a remote link.
    onOpenAttachment?.(where.target, where.peerId, where.groupId, replyingTo?.id, undefined, payload.url);
  };

  /**
   * Copy an attachment's IMAGE to the clipboard, so it can be pasted straight
   * into another conversation. The only other copy-image affordance in the app
   * is on the fullscreen context overlay, so re-sending a picture meant
   * saving it and uploading it again.
   */
  const [copyingImage, setCopyingImage] = useState<string | null>(null);
  const copyAttachmentImage = async (msg: ChatMessage) => {
    const url = msg.attachmentUrl;
    if (!url) return;
    setCopyingImage(msg.id);
    // Imported lazily: the clipboard bridge pulls in media resolution the chat
    // hub does not otherwise need.
    const { copyImageToClipboard } = await import('../../utils/media');
    const ok = await copyImageToClipboard(url).catch(() => false);
    setCopyingImage(null);
    showPasteNotice(ok ? 'Image copied to clipboard.' : 'Could not copy that image.');
  };

  const handleEditMessage = async (msg: ChatMessage) => {
    const newText = editingMessage?.text?.trim();
    const peerId = activePmPeer?.orbitId;
    setEditingMessage(null);
    if (!newText || !peerId || !onEditMessage) return;
    // The old path PATCHed /api/pm/:id — a route this codebase deleted, so the
    // call 404'd inside an empty catch and the bubble never changed. The edit
    // now travels as a sealed event and reports a real failure here.
    const ok = await onEditMessage(peerId, msg.id, newText);
    if (!ok) showPasteNotice('Could not reach the peer — the edit stayed on this device.');
  };

  const handleDeleteForEveryone = async (msg: ChatMessage) => {
    const peerId = activePmPeer?.orbitId;
    if (!peerId || !onDeleteForEveryone) return;
    const ok = await onDeleteForEveryone(peerId, msg.id);
    if (!ok) showPasteNotice('Deleted here, but the peer could not be notified.');
  };

  /**
   * ONE cancel affordance, two honest outcomes. A message that never left the
   * device is a local outbox row: cancel removes it (a local delete tombstone
   * stops the retry driver and cannot be replayed back into the thread). A
   * message the peer may hold is only removed through dm_del — never a hard
   * delete of someone else's copy.
   */
  const isPendingDm = (msg: ChatMessage): boolean =>
    msg.courierStatus === 'sending' ||
    msg.courierStatus === 'failed' ||
    isDmRetrying(msg.id);

  const cancelMessage = (msg: ChatMessage) => {
    const peerId = activePmPeer?.orbitId;
    if (!peerId || msg.deletedAt) return;
    if (isPendingDm(msg)) onDeleteMessage?.(msg.id, peerId);
    else void handleDeleteForEveryone(msg);
  };

  const handleDeleteThread = async (peerId: string) => {
    if (!identity) return;
    try {
      if (onDeleteThread) {
        await onDeleteThread(peerId);
      } else {
        const res = await orbitFetch(`/api/pm/threads/${peerId}`, {
          method: 'DELETE',
        }, identity);
        if (res.ok) {
          onBackToThreads?.();
        }
      }
    } catch (err) {
      logger.warn('[GMatchDMs] DELETE /api/pm/threads/:id failed', err)
    }
    setDeleteThreadPeerId(null);
  };

  const handleLoadHistory = async () => {
    if (!activePmPeer || !onLoadHistory || loadingHistory || !hasMoreHistory) return;
    const oldest = displayedMessages[0];
    if (!oldest) return;
    const scrollEl = messageStreamRef.current;
    const prevHeight = scrollEl?.scrollHeight || 0;
    setLoadingHistory(true);
    try {
      const more = await onLoadHistory(activePmPeer.orbitId, new Date(oldest.timestamp).toISOString());
      setHasMoreHistory(more);
      // Preserve scroll position after prepending messages
      requestAnimationFrame(() => {
        if (scrollEl) {
          scrollEl.scrollTop = scrollEl.scrollHeight - prevHeight;
        }
      });
    } catch (err) {
      logger.warn('[GMatchDMs] DELETE /api/pm/threads/:id failed', err)
    }
    setLoadingHistory(false);
  };

  // Peers the caller knows, overlaid with the durable name directory. The
  // `peers` prop is the capped /api/users page; the directory remembers every
  // name we have ever been told, so a DM or room partner who has fallen out of
  // that page keeps their name instead of falling back to "User".
  const peerMap = new Map<string, PeerInfo>();
  for (const [id, entry] of nameRosterFromDirectory()) {
    peerMap.set(id, { orbitId: id, name: entry.display_name || '' });
  }
  for (const p of peers) {
    peerMap.set(p.orbitId, p);
  }
  // The roster is read from a module-level directory, so it has no reactive
  // identity of its own. A ref keeps `displayNameFor` STABLE across renders
  // (a new function identity every render made every memo that depends on it
  // miss forever) while still seeing the freshest names.
  const peerMapRef = useRef(peerMap);
  peerMapRef.current = peerMap;

  const displayNameFor = useCallback(
    (id: string, fallback?: string | null) =>
      chatDisplayName({ id, payloadName: fallback, roster: peerMapRef.current, selfId: identity?.orbitId, selfName: myDisplayName }),
    [identity?.orbitId, myDisplayName],
  );

  const activeThreads = useMemo(() => {
    const threadMap = new Map<string, ThreadItem>();
    for (const t of threads) {
      if (t.peer_id && t.peer_id !== identity?.orbitId && t.peer_id !== 'global_lobby' && t.peer_id !== 'card_queue') {
        threadMap.set(t.peer_id, t);
      }
    }

    if (activePmPeer && activePmPeer.orbitId !== identity?.orbitId && activePmPeer.orbitId !== 'global_lobby' && activePmPeer.orbitId !== 'card_queue' && !threadMap.has(activePmPeer.orbitId)) {
      threadMap.set(activePmPeer.orbitId, {
        peer_id: activePmPeer.orbitId,
        peer_name: activePmPeer.name || nameFor(activePmPeer.orbitId) || UNKNOWN_NAME,
        last_body: 'New conversation',
        last_sender_id: identity?.orbitId,
        last_created_at: new Date().toISOString(),
      });
    }

    return Array.from(threadMap.values());
  }, [threads, identity?.orbitId, activePmPeer?.orbitId, activePmPeer?.name]);

  const isSearching = searchQuery.trim().length > 0;
  /**
   * Sidebar search covers PEOPLE and CONVERSATIONS. It used to filter only the
   * capped online roster by name, so an offline partner with a long thread was
   * unfindable — the exact conversation a player comes back for. Existing
   * threads also match on their last message.
   */
  const searchResults = useMemo<PeerInfo[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: PeerInfo[] = [];
    const seen = new Set<string>();
    for (const p of peers) {
      if (p.orbitId === identity?.orbitId) continue;
      if (!(p.name || '').toLowerCase().includes(q)) continue;
      seen.add(p.orbitId);
      out.push(p);
    }
    for (const t of activeThreads) {
      if (seen.has(t.peer_id)) continue;
      const name = displayNameFor(t.peer_id, t.peer_name) || '';
      const body = t.last_body || '';
      if (!name.toLowerCase().includes(q) && !body.toLowerCase().includes(q)) continue;
      seen.add(t.peer_id);
      out.push({ orbitId: t.peer_id, name });
    }
    return out;
  }, [searchQuery, peers, activeThreads, identity?.orbitId, displayNameFor]);

  const rawDisplayedMessages: ChatMessage[] =
    openTarget === 'room'
      ? roomMessages
      : openTarget === 'group'
      ? (groupMessages[activeGroupId || ''] || [])
      : isLobbyGroup
      ? lobbyMessages
      : isQueueGroup
      ? queueMessages
      : pmMessages;
  const displayedMessages: ChatMessage[] = rawDisplayedMessages;

  // Duel tokens are protocol text, not prose: strip them from bubbles and read
  // only tokens that arrived from the peer (never echo our own commitment).
  const stripDuelTokens = (text: string) => (text || '').split(/\s+/).filter((p) => !parseDuelToken(p)).join(' ').trim();
  const inboundTokens = useMemo(() => displayedMessages
    .filter((m) => m.senderId !== identity?.orbitId)
    .flatMap((m) => (m.text || '').split(/\s+/)
      .map((p) => parseDuelToken(p))
      .filter((t): t is NonNullable<ReturnType<typeof parseDuelToken>> => !!t)),
  [displayedMessages, identity?.orbitId]);
  const incomingCommit = !wager && openTarget === 'peer'
    ? inboundTokens.find((t) => t.kind === 'commit' && t.matchId !== dismissedMatch)
    : null;

  useEffect(() => {
    if (!wager) return;
    const peerCommit = inboundTokens.find((t) => t.kind === 'commit' && t.matchId === wager.matchId && t.value !== wager.commitment);
    const peerReveal = inboundTokens.find((t) => t.kind === 'reveal' && t.matchId === wager.matchId && t.value !== wager.seed);
    if (!peerCommit || !peerReveal) return;
    setWager((prev) => prev && prev.peerCommitment === peerCommit.value && prev.peerSeed === peerReveal.value
      ? prev
      : prev ? { ...prev, peerCommitment: peerCommit.value, peerSeed: peerReveal.value } : prev);
    if (revealSentRef.current !== wager.matchId) {
      revealSentRef.current = wager.matchId;
      onSendPm?.(wager.peerId, encodeRevealToken(wager.matchId, wager.seed));
    }
  }, [wager, inboundTokens, onSendPm]);

  const wagerResult = useMemo(() => {
    if (!wager?.peerSeed || !wager.peerCommitment) return null;
    if (!verify(wager.peerSeed, wager.matchId, wager.peerCommitment)) return 'invalid';
    const seedA = wager.role === 'A' ? wager.seed : wager.peerSeed;
    const seedB = wager.role === 'A' ? wager.peerSeed : wager.seed;
    return winner(seedA, seedB, wager.matchId);
  }, [wager]);

  /** Local-only search over the open conversation (bytes already on device). */
  const conversationHits = useMemo(() => {
    if (!searchOpen || conversationSearch.trim().length < 2) return [];
    return searchThread(
      displayedMessages.map((m) => ({
        id: m.id,
        text: m.text || '',
        ts: m.timestamp,
        ...(m.deletedAt ? { deletedTs: m.deletedAt } : {}),
      })),
      conversationSearch,
    );
  }, [searchOpen, conversationSearch, displayedMessages]);

  const jumpToMessage = useCallback((messageId: string) => {
    const el = typeof document !== 'undefined' ? document.getElementById(`chat-msg-${messageId}`) : null;
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    setHighlightedMessage(messageId);
    window.setTimeout(() => setHighlightedMessage((cur) => (cur === messageId ? null : cur)), 1600);
  }, []);

  /**
   * First inbound message past the latched seen stamp. `-1` means this
   * conversation had no seen stamp when opened, so nothing is "new" — showing
   * the divider at the top of an old thread would be a lie.
   */
  const newBoundaryIndex = useMemo(() => {
    const peerId = activePmPeer?.orbitId;
    if (openTarget !== 'peer' || !peerId) return -1;
    const seenAt = boundaryAt[peerId] ?? 0;
    if (!seenAt) return -1;
    return displayedMessages.findIndex((m) => m.senderId !== identity?.orbitId && m.timestamp > seenAt);
  }, [openTarget, activePmPeer?.orbitId, boundaryAt, displayedMessages, identity?.orbitId]);

  // Learn names from the traffic. Every surface the hub renders funnels
  // through this one array, so a single effect here picks up a name from a
  // sealed DM, a room, a group, or the lobby and makes it durable. Doing it
  // per-call-site would be eight copies of the same three lines and four of
  // them would eventually be forgotten.
  //
  // An effect, not render-body work: remembering is a side effect, and running
  // it during render would fire on every paint.
  useEffect(() => {
    for (const msg of displayedMessages) {
      if (msg.senderId && msg.senderName) rememberName(msg.senderId, msg.senderName);
    }
  }, [displayedMessages]);

  // Day separators and author blocks in one pass. These used to be two
  // independent concerns computed separately, which meant the "start of a
  // conversation" the block grouping implied and the day a message fell on
  // could disagree.
  const messageRows = useMemo(() => groupMessagesByDay(displayedMessages), [displayedMessages]);


  // Reply/edit/delete look a message up by id. A linear scan per lookup made
  // the open conversation O(n²); one index makes it O(1).
  const messageIndex = useMemo(() => {
    const m = new Map<string, ChatMessage>();
    for (const msg of displayedMessages) m.set(msg.id, msg);
    return m;
  }, [displayedMessages]);

  const findMessage = useCallback(
    (id?: string): ChatMessage | undefined => (id ? messageIndex.get(id) : undefined),
    [messageIndex],
  );

  const copyMessage = (text: string) => {
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
  };
  useEffect(() => {
    const stream = messageStreamRef.current;
    if (stream) stream.scrollTop = stream.scrollHeight;
  }, [activePmPeer?.orbitId, activeGroupId, activeRoomId, displayedMessages.length]);

  useEffect(() => {
    if (!activeGroupId || !onLoadGroupMessages) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') onLoadGroupMessages(activeGroupId);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [activeGroupId, onLoadGroupMessages]);

  const lastLobbyMsg = lobbyMessages[lobbyMessages.length - 1]?.text || 'Active public discussion...';
  const lastQueueMsg = queueMessages[queueMessages.length - 1]?.text || 'Matchmaking chat & challenges';

  const openRoom = (roomId: string) => {
    playPress(800);
    setListMode(false);
    setPlayersCollapsed(false);
    setShowMembers(false);
    setReplyingTo(null);
    onSelectGroup?.(null);
    onSelectPeer(null);
    onSelectRoom?.(roomId);
  };

  const openGroup = (g: GroupInfo) => {
    playPress(800);
    setListMode(false);
    setPlayersCollapsed(false);
    setShowMembers(false);
    onSelectRoom?.(null);
    onSelectGroup?.(g.id);
    setReplyingTo(null);
    onLoadGroupMessages?.(g.id);
  };

  const submitNewRoom = () => {
    const name = newRoomName.trim();
    if (!name || !onCreateRoom) return;
    const room = onCreateRoom(name);
    if (room) {
      setShowNewRoom(false);
      setNewRoomName('');
      openRoom(room.id);
    }
  };

  const inviteRoomPeer = async () => {
    if (!activeRoom || !onInviteRoom) return;
    const q = roomInvitePeer.trim().toLowerCase();
    const target = peers.find((p) => p.orbitId === q || (p.name || '').toLowerCase() === q);
    if (!target) return;
    const ok = await onInviteRoom(activeRoom.id, target.orbitId);
    if (ok) setRoomInvitePeer('');
  };

  const submitNewGroup = async () => {
    if (!newGroupName.trim()) return;
    const id = await onCreateGroup?.(newGroupName.trim(), Array.from(newGroupMembers));
    if (id) {
      setShowNewGroup(false);
      setNewGroupName('');
      setNewGroupMembers(new Set());
      onSelectGroup?.(id);
      setListMode(false);
      setPlayersCollapsed(false);
      onLoadGroupMessages?.(id);
    }
  };

  const activeGroup = openTarget === 'group' ? groups.find((g) => g.id === activeGroupId) : undefined;

  const headerTitle =
    openTarget === 'room'
      ? (activeRoom?.name || 'Room')
      : openTarget === 'group'
      ? (groups.find((g) => g.id === activeGroupId)?.name || 'Group')
      : isLobbyGroup
      ? 'Lobby Lounge'
      : isQueueGroup
      ? 'Card Queue'
      : activePmPeer
      ? displayNameFor(activePmPeer.orbitId, activePmPeer.name)
      : 'User';
  const headerSubtitle =
    openTarget === 'room'
      ? `E2EE room · ${activeRoom?.members.length ?? 0} members · epoch ${activeRoom?.epoch ?? 1}`
      : openTarget === 'group'
      // Honest about the transport: a sealed room rides the courier (the node
      // cannot read it), a group without a room still lives on the node.
      ? (activeGroup?.transport === 'sealed'
        ? 'Sealed group chat · end-to-end encrypted'
        : 'Group chat · on this node')
      : isLobbyGroup
      ? 'Public lobby'
      : isQueueGroup
      ? 'Queue chat'
      : 'Direct message';

  const canShowMembers = openTarget === 'group' && !!activeGroupId && !!onLoadGroupMembers;

  // The challenge has NO chat row: its only discoverability is this one chip,
  // projected from the same match state the overlay renders.
  const feedingMatch = openTarget === 'peer' && activePmPeer
    ? feeding.matches.find((m) => m.peerId === activePmPeer.orbitId && m.phase !== 'finished') ?? null
    : null;
  const feedingPrompt = !feedingMatch ? null
    : feedingMatch.phase === 'revealed' || feedingMatch.phase === 'round_over' ? 'Result'
    : feedingMatch.role === 'guest' && feedingMatch.phase === 'invited' ? 'Invite'
    : feedingMatch.role === 'guest' && feedingMatch.phase === 'awaiting_answer' ? 'Answer'
    : feedingMatch.role === 'host' && feedingMatch.phase === 'awaiting_review' ? 'Review'
    : 'Feed';

  return (
    <div className="flex-1 min-h-0 h-full w-full overflow-hidden flex flex-row font-sans text-retro-fg animate-orbit-fade-in bg-transparent">
      {/* 1. Left Column: Channels, Rooms & DMs.
          On a phone this is the WHOLE screen while `listMode` is on (picking a
          conversation) and hidden once one is open — two fixed 240px columns plus
          the conversation column is 480px of chrome on a 390px viewport, which
          pushed the composer off the right edge. `listMode` is the one bit that
          already means "show me the list", so the responsive rule follows it
          rather than inventing a second state. */}
      <div
        className={`${listMode ? 'flex' : 'hidden'} md:flex w-full md:w-60 lg:w-64 md:border-r border-edge flex-col bg-glass-w5 shrink-0 min-h-0 select-none`}
      >
        <div className="p-3 sm:p-4 border-b border-edge flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-semibold text-sm text-retro-fg truncate">
              {myDisplayName || 'Messages'}
            </h2>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { playPress(800); setShowNewGroup((v) => !v); }}
              title="New group"
              aria-label="New group"
              className="min-h-11 min-w-11 p-1.5"
            >
              <Plus className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {showNewGroup && (
          <div className="p-3 border-b border-edge space-y-2 shrink-0">
            <Input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Group name"
            />
            <div className="max-h-32 overflow-y-auto styled-scrollbar space-y-1">
              {peers.filter((p) => p.orbitId !== identity?.orbitId).map((p) => (
                <label key={p.orbitId} className="flex items-center gap-2 text-xs text-retro-body cursor-pointer">
                  <Checkbox
                    checked={newGroupMembers.has(p.orbitId)}
                    onChange={() => setNewGroupMembers((prev) => {
                      const next = new Set(prev);
                      if (next.has(p.orbitId)) next.delete(p.orbitId); else next.add(p.orbitId);
                      return next;
                    })}
                  />
                  {displayNameFor(p.orbitId, p.name)}
                </label>
              ))}
            </div>
            <div className="flex gap-2">
              <Button variant="primary" size="sm" className="min-h-11" onClick={submitNewGroup}>Create</Button>
              <Button variant="secondary" size="sm" className="min-h-11" onClick={() => { setShowNewGroup(false); setNewGroupMembers(new Set()); }}>Cancel</Button>
            </div>
          </div>
        )}

        <div className="p-2.5 border-b border-edge shrink-0">
          <div className={FIELD.compactShell}>
            <MagnifyingGlass className="w-3.5 h-3.5 text-retro-muted shrink-0" />
            <Input
              type="text"
              aria-label="Search conversations"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              bare
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar">
          <button
            type="button"
            onClick={() => { playPress(800); setListMode(false); setPlayersCollapsed(false); onSelectGroup?.(null); onSelectRoom?.(null); onSelectPeer({ orbitId: 'global_lobby', name: 'Lobby Lounge (Everyone)' }); }}
            className={classes(BUTTON_FEEDBACK, 'w-full p-3 flex items-center gap-3 border-b text-left', COLOR.edge, COLOR.hoverW5, openTarget === 'lobby' && COLOR.glassW8)}
          >
            <div className="relative w-10 h-10 rounded-full bg-surface-raised border border-edge text-retro-muted shrink-0 overflow-hidden flex items-center justify-center">
              <Globe className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-medium text-retro-body truncate flex items-center gap-1">Lobby Lounge</span>
                <span className="text-2xs text-retro-muted shrink-0 tabular-nums">{lobbyMessages.length}</span>
              </div>
              <p className="text-xs truncate mt-0.5 text-retro-muted">{lastLobbyMsg}</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => { playPress(800); setListMode(false); setPlayersCollapsed(false); onSelectGroup?.(null); onSelectRoom?.(null); onSelectPeer({ orbitId: 'card_queue', name: 'Card Game Queue' }); }}
            className={classes(BUTTON_FEEDBACK, 'w-full p-3 flex items-center gap-3 border-b text-left', COLOR.edge, COLOR.hoverW5, openTarget === 'queue' && COLOR.glassW8)}
          >
            <div className="relative w-10 h-10 rounded-full bg-surface-raised border border-edge text-retro-muted shrink-0 overflow-hidden flex items-center justify-center">
              <GameController className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-medium text-retro-body truncate flex items-center gap-1">Card Queue</span>
                <span className="text-2xs text-retro-muted shrink-0 tabular-nums">{queueMessages.length}</span>
              </div>
              <p className="text-xs truncate mt-0.5 text-retro-muted">{lastQueueMsg}</p>
            </div>
          </button>

          {groups.length > 0 && (
            <>
              <div className="px-3 py-1.5 border-b border-edge text-xs text-retro-muted flex items-center gap-1.5"><Users className="w-3 h-3" /> Groups</div>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => openGroup(g)}
                  className={classes(BUTTON_FEEDBACK, 'w-full p-3 flex items-center gap-3 border-b text-left', COLOR.edge, COLOR.hoverW5, activeGroupId === g.id && openTarget === 'group' && COLOR.glassW8)}
                >
                  <div className="w-10 h-10 rounded-full bg-surface-raised border border-edge text-retro-muted shrink-0 overflow-hidden flex items-center justify-center"><Users className="w-4 h-4" /></div>
                  <div className="flex-1 min-w-0">
                    <span className="text-xs font-medium text-retro-body truncate block">{g.name}</span>
                    <p className="text-xs truncate mt-0.5 text-retro-muted">
                      {g.member_count} members{g.transport === 'sealed' ? ' · sealed' : ''}
                    </p>
                  </div>
                </button>
              ))}
            </>
          )}

          {showRooms && (
            <>
              <div className="px-3 py-1.5 border-b border-edge text-xs text-retro-muted flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5"><Lock className="w-3 h-3" /> Rooms</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => { playPress(780); setShowNewRoom((v) => !v); }}
                  title="New room"
                  aria-label="New room"
                  className="min-h-11 min-w-11 p-0.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                </Button>
              </div>
              {showNewRoom && (
                <div className="p-2.5 border-b border-edge flex gap-1.5 shrink-0">
                  <Input
                    value={newRoomName}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') submitNewRoom(); }}
                    placeholder="room name"
                    aria-label="New room name"
                    className="flex-1 min-w-0"
                  />
                  <Button variant="primary" size="sm" className="min-h-11" onClick={submitNewRoom}>Create</Button>
                </div>
              )}
              {rooms.map((r) => {
                const last = (getRoomMessages?.(r.id) || []).slice(-1)[0];
                const isRoomSelected = openTarget === 'room' && activeRoomId === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => openRoom(r.id)}
                    className={classes(BUTTON_FEEDBACK, 'w-full p-3 flex items-center gap-3 border-b text-left', COLOR.edge, COLOR.hoverW5, isRoomSelected && COLOR.glassW8)}
                  >
                    <div className="w-10 h-10 rounded-full bg-surface-raised border border-edge text-retro-muted shrink-0 overflow-hidden flex items-center justify-center"><Lock className="w-4 h-4" /></div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-medium text-retro-body truncate block">{r.name}</span>
                        <span className="text-2xs text-retro-muted shrink-0 tabular-nums">{r.members.length}</span>
                      </div>
                      <p className="text-xs truncate mt-0.5 text-retro-muted">{last?.text || 'Sealed group chat'}</p>
                      {roomUnread(r) && <span className="w-1.5 h-1.5 rounded-full bg-retro-accent shrink-0" aria-label="Unread" />}
                    </div>
                  </button>
                );
              })}
            </>
          )}

          <div className="px-3 py-1.5 border-b border-edge text-xs text-retro-muted"><span>Direct Messages</span></div>

          {isSearching ? (
            <div className="p-2 space-y-1">
              {searchResults.length === 0 ? (
                <FeedbackState compact title={`No results for "${searchQuery}"`} />
              ) : (
                searchResults.map((p) => {
                  const pfp = profilePics[p.orbitId];
                  const name = displayNameFor(p.orbitId, p.name);
                  return (
                    <button
                      key={p.orbitId}
                      type="button"
                      onClick={() => { playPress(800); setListMode(false); setPlayersCollapsed(false); onSelectGroup?.(null); onSelectRoom?.(null); onSelectPeer(p); setSearchQuery(''); }}
                      className={classes(BUTTON_FEEDBACK, 'w-full p-2.5 flex items-center gap-3 text-left', COLOR.hoverW5)}
                    >
                      <div className="w-9 h-9 rounded-full bg-surface-raised border border-edge text-retro-muted font-medium text-xs flex items-center justify-center overflow-hidden shrink-0">
                        <Avatar id={p.orbitId} imageUrl={pfp} size={36} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium text-retro-body truncate">{name}</div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          ) : activeThreads.length === 0 ? (
            <FeedbackState compact title="No conversations yet" />
          ) : (
            <>
              {activeThreads.map((thread) => {
              const peerId = thread.peer_id;
              const isSelected = openTarget === 'peer' && activePmPeer?.orbitId === peerId;
              const pfp = profilePics[peerId];
              const name = displayNameFor(peerId, thread.peer_name);
              // ONE unread source (App's dmSeen + countThreadUnread). The old
              // per-peer `orbit_read_dms` set marked a thread read forever, so
              // the next inbound message never re-marked it.
              const unread = unreadByPeer?.[peerId] ?? 0;
              const mentions = mentionByPeer?.[peerId] ?? 0;
              const isUnread = unread > 0 && !isSelected;
              const showThreadActions = deleteThreadPeerId === peerId;

              const handleThreadContextMenu = (e: React.MouseEvent) => {
                e.preventDefault();
                // Wave 3: same menu as right-clicking a name anywhere else
                // (DM / Follow / Block / profile) instead of the lone inline
                // "Delete Conversation" popover.
                if (onUserContext) {
                  onUserContext(e, peerId, name);
                  setDeleteThreadPeerId(null);
                  return;
                }
                if (deleteThreadPeerId === peerId) {
                  setDeleteThreadPeerId(null);
                } else {
                  setDeleteThreadPeerId(peerId);
                }
              };

              return (
                <div key={peerId} className="group relative" onContextMenu={handleThreadContextMenu}>
                  <button
                    type="button"
                    onClick={() => { playPress(800); setListMode(false); setPlayersCollapsed(false); onSelectGroup?.(null); onSelectRoom?.(null); onSelectPeer({ orbitId: peerId, name, pfp }); setDeleteThreadPeerId(null); }}
                    className={classes(BUTTON_FEEDBACK, 'w-full p-3 flex items-center gap-3 border-b text-left', COLOR.edge, COLOR.hoverW5, isSelected && COLOR.glassW8)}
                  >
                    <div className="relative w-10 h-10 rounded-full bg-surface-raised border border-edge text-retro-muted shrink-0 overflow-hidden flex items-center justify-center font-medium text-xs">
                      <Avatar id={peerId} imageUrl={pfp} size={40} />
                      {isUnread && <span className="absolute bottom-0 right-0 w-2 h-2 rounded-full bg-retro-accent" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className={`text-xs truncate ${isUnread ? 'font-semibold text-retro-fg' : 'font-medium text-retro-body'}`}>{name}</span>
                        {mentions > 0 ? (
                          <span
                            title={`${mentions} mention${mentions === 1 ? '' : 's'}`}
                            className="shrink-0 min-w-[16px] h-4 px-1 rounded-full bg-retro-accent text-retro-accent-text text-2xs font-semibold flex items-center justify-center tabular-nums"
                          >
                            {mentions}
                          </span>
                        ) : unread > 0 ? (
                          <span
                            title={`${unread} unread`}
                            className="shrink-0 min-w-[16px] h-4 px-1 rounded-full bg-retro-accent/90 text-retro-accent-text text-2xs font-semibold flex items-center justify-center tabular-nums"
                          >
                            {unread > 99 ? '99+' : unread}
                          </span>
                        ) : (
                          <span className="text-2xs text-retro-muted shrink-0 tabular-nums">
                            {thread.last_created_at ? formatTime(thread.last_created_at) : ''}
                          </span>
                        )}
                      </div>
                      <p className={`text-xs truncate mt-0.5 ${isUnread ? 'text-retro-body font-medium' : 'text-retro-muted'}`}>{thread.last_body || 'No messages yet'}</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete conversation with ${name}`}
                    title="Delete conversation"
                    onClick={(e) => { e.stopPropagation(); playPress(800); setDeleteThreadPeerId(showThreadActions ? null : peerId) }}
                    className="absolute right-2 top-2 z-10 flex min-h-11 min-w-11 items-center justify-center rounded-md text-retro-muted opacity-100 transition-opacity hover:bg-glass-w12 hover:text-retro-fg sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 cursor-pointer"
                  >
                    <Trash className="w-4 h-4" />
                  </button>
                  {showThreadActions && (
                    <div className="absolute left-full top-0 ml-2 mt-1 z-10 bg-surface-raised border border-edge rounded-md shadow-lg py-1 min-w-[140px] animate-orbit-pop">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => { handleDeleteThread(peerId); setDeleteThreadPeerId(null); }}
                        className={classes('min-h-11 w-full text-left', STATUS.danger)}
                      >
                        Delete Conversation
                      </Button>
                    </div>
                  )}
                </div>
              );
              })}
            </>
          )}
        </div>
      </div>

      {/* 2. Center Column: Active Conversation.
          On a phone it is hidden while the LIST is showing, so exactly one pane
          is on screen at a time; from md up both are visible together. */}
      <div
        className={`${listMode ? 'hidden md:flex' : 'flex'} flex-1 min-h-0 flex-col bg-transparent min-w-0 overflow-hidden`}
      >
        {openTarget ? (
          <>
            <div className="p-3 sm:p-3.5 px-4 border-b border-edge bg-glass-w5 flex items-center justify-between shrink-0 select-none">
              <div className="flex items-center gap-3 min-w-0">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Back to conversations"
                  onClick={() => { playPress(700); setListMode(true); onSelectGroup?.(null); onBackToThreads?.(); }}
                  className="md:hidden min-h-11 min-w-11 p-1"
                >
                  <CaretLeft className="w-5 h-5" />
                </Button>

                <div className="w-8 h-8 rounded-full bg-surface-raised border border-edge shrink-0 overflow-hidden flex items-center justify-center text-xs font-medium text-retro-muted">
                  {openTarget === 'room' ? (
                    <Lock className="w-4 h-4" />
                  ) : openTarget === 'group' ? (
                    <Users className="w-4 h-4" />
                  ) : isLobbyGroup ? (
                    <Globe className="w-4 h-4" />
                  ) : isQueueGroup ? (
                    <GameController className="w-4 h-4" />
                  ) : activePmPeer ? (
                    <Avatar id={activePmPeer.orbitId} imageUrl={profilePics[activePmPeer.orbitId]} size={32} />
                  ) : (
                    headerTitle.charAt(0).toUpperCase()
                  )}
                </div>

                <div className="min-w-0">
                  <h3 className="text-sm font-black tracking-tight text-retro-fg truncate">{headerTitle}</h3>
                  {peerTyping && openTarget === 'peer' ? (
                    <span className="text-2xs text-retro-accent block" role="status" aria-live="polite">
                      typing…
                    </span>
                  ) : (
                    <span className="text-2xs text-retro-muted block">{headerSubtitle}</span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 text-retro-muted shrink-0">
                {feedingPrompt && (
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="feeding-challenge-chip"
                    title={`Feeding challenge — ${feedingPrompt}`}
                    aria-label={`Feeding challenge — ${feedingPrompt}`}
                    onClick={() => { playPress(840); setFeedingOpen(true); }}
                    className={classes('min-h-11 min-w-11 px-2 text-2xs', COLOR.accent)}
                  >
                    <ForkKnife className={ICON.sm} aria-hidden="true" />
                    {feedingPrompt}
                  </Button>
                )}
                {openTarget === 'peer' && (
                  <Button
                    variant={searchOpen ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => {
                      playPress(700);
                      setSearchOpen((v) => !v);
                      setConversationSearch('');
                    }}
                    title="Search this conversation"
                    aria-label="Search this conversation"
                    aria-expanded={searchOpen}
                    className={classes('min-h-11 min-w-11 p-1.5', searchOpen && COLOR.accent)}
                  >
                    <MagnifyingGlass className="w-4 h-4" />
                  </Button>
                )}
                {openTarget === 'room' && activeRoom && identity && activeRoom.ownerId !== identity.orbitId && onLeaveRoom && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { playPress(520); onLeaveRoom(activeRoom.id); onSelectRoom?.(null); setListMode(true); }}
                    title="Leave room"
                    aria-label="Leave room"
                    className={classes('min-h-11 min-w-11 p-1.5', STATUS.danger)}
                  >
                    <SignOut className="w-4 h-4" />
                  </Button>
                )}
                {canShowMembers && (
                  <Button
                    variant={showMembers ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => { playPress(700); setShowMembers((v) => !v); }}
                    title="Group members"
                    aria-label="Group members"
                    aria-expanded={showMembers}
                    className={classes('min-h-11 min-w-11 p-1.5', showMembers && COLOR.accent)}
                  >
                    <Users className="w-4 h-4" />
                  </Button>
                )}
                {openTarget === 'group' && activeGroupId && onLeaveGroup && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { playPress(800); onLeaveGroup(activeGroupId); onSelectGroup?.(null); setListMode(true); }}
                    title="Leave group"
                    aria-label="Leave group"
                    className={classes('min-h-11 min-w-11 p-1.5', STATUS.danger)}
                  >
                    <X className="w-4 h-4" />
                  </Button>
                )}
              </div>
             </div>

             {searchOpen && openTarget === 'peer' && (
               <div className={classes(FIELD.compactShell, 'shrink-0 space-y-1 flex-col items-stretch')}>
                 <Input
                   autoFocus
                   bare
                   className="text-xs"
                   value={conversationSearch}
                   onChange={(e) => setConversationSearch(e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Escape') { setSearchOpen(false); setConversationSearch(''); } }}
                   placeholder="Search this conversation…"
                   aria-label="Search this conversation"
                 />
                 {conversationSearch.trim().length >= 2 && (
                   <div className="max-h-44 overflow-y-auto styled-scrollbar" role="listbox" aria-label="Conversation search results">
                     {conversationHits.length === 0 ? (
                       <p className={FEEDBACK.descriptionTight}>No matches in this conversation.</p>
                     ) : (
                       conversationHits.map((hit) => (
                         <Button
                           variant="ghost"
                           size="sm"
                           key={hit.messageId}
                           type="button"
                           role="option"
                           aria-selected={false}
                           onClick={() => jumpToMessage(hit.messageId)}
                           className="w-full text-left"
                         >
                           <span className="block text-2xs text-retro-muted">{formatDate(hit.ts, true)}</span>
                           <span className="block text-xs text-retro-body truncate">{hit.text}</span>
                         </Button>
                       ))
                     )}
                   </div>
                 )}
               </div>
             )}

             {canShowMembers && showMembers && (
               <div className="border-b border-edge max-h-72 overflow-y-auto styled-scrollbar bg-glass-w8 shrink-0">
                 <GroupMembersPopover
                   groupId={activeGroupId as string}
                   loadMembers={onLoadGroupMembers}
                   meId={identity?.orbitId}
                   isOwner={!!activeGroup && !!identity && activeGroup.owner_id === identity.orbitId}
                   peers={peers.filter((p) => p.orbitId !== 'global_lobby' && p.orbitId !== 'card_queue').map((p) => ({ orbitId: p.orbitId, name: p.name || nameFor(p.orbitId) || UNKNOWN_NAME }))}
                   onAddMembers={onAddGroupMembers}
                 />
               </div>
             )}

               <DropZone
                 onFiles={() => {
                   if (openTarget === 'group' && activeGroupId) onOpenAttachment?.('group', undefined, activeGroupId, replyingTo?.id);
                   else if (openTarget === 'peer' && activePmPeer) onOpenAttachment?.('pm', activePmPeer.orbitId, undefined, replyingTo?.id);
                    else if (isLobbyGroup) onOpenAttachment?.('lobby');
                 }}
                 disabled={openTarget === 'room'}
                 clickToBrowse={false}
                 bare
                 className="flex-1 min-h-0 flex flex-col"
               >
               <div ref={messageStreamRef} className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3 styled-scrollbar select-text bg-transparent">
                              {displayedMessages.length === 0 ? (
                <FeedbackState
                  className="h-full my-auto select-none"
                  icon={<ChatCircle className={FEEDBACK.icon} />}
                  title="No messages yet"
                  size="md"
                />
              ) : (
                <>
                {openTarget === 'peer' && onLoadHistory && hasMoreHistory && displayedMessages.length >= 20 && (
                  <div className="flex justify-center pb-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleLoadHistory}
                      disabled={loadingHistory}
                    className="min-h-11 px-3 text-2xs"
                      >
                    {loadingHistory ? 'Loading…' : 'Load earlier messages'}
</Button>
                  </div>
                )}
                {messageRows.map((row) => {
                  if (row.kind === 'day') {
                    return (
                      <div
                        key={row.key}
                        data-testid="chat-day-separator"
                        className="flex items-center gap-3 py-2 select-none"
                        role="separator"
                        aria-label={`Messages from ${row.label}`}
                      >
                        <span className="h-px flex-1 bg-edge" />
                        <span className="text-2xs font-medium uppercase tracking-wider text-retro-muted">
                          {row.label}
                        </span>
                        <span className="h-px flex-1 bg-edge" />
                      </div>
                    );
                  }
                  const block = row.messages;
                  const first = block[0];
                  const isOwn = identity && first.senderId === identity.orbitId;
                  const senderName = isOwn ? (myDisplayName || 'You') : displayNameFor(first.senderId, first.senderName);
                  const pfp = profilePics[first.senderId];
                  const boundaryId = newBoundaryIndex >= 0 ? displayedMessages[newBoundaryIndex]?.id : undefined;
                  const showBoundary = !!boundaryId && block.some((m) => m.id === boundaryId);
                  return (
                    <Fragment key={row.key}>
                    {showBoundary && (
                      <div className="flex items-center gap-2 py-1 select-none" role="separator" aria-label="New messages">
                        <span className="h-px flex-1 bg-retro-accent/40" />
                        <span className="text-2xs uppercase tracking-wider text-retro-accent">New messages</span>
                        <span className="h-px flex-1 bg-retro-accent/40" />
                      </div>
                    )}
                    <div key={row.key} className={`flex items-end gap-2 ${isOwn ? 'justify-end' : 'justify-start'}`}>
                      {!isOwn && (
                        <div
                          className="w-7 h-7 rounded-full bg-surface-raised border border-edge text-retro-muted overflow-hidden flex items-center justify-center text-2xs font-medium shrink-0 mb-1 select-none"
                          title={senderName}
                        >
                          <Avatar id={first.senderId} imageUrl={pfp} size={28} />
                        </div>
                      )}
                      <div className={`flex flex-col max-w-[86%] sm:max-w-[76%] ${isOwn ? 'items-end' : 'items-start'}`}>
                        {!isOwn && (
                          <button
                            type="button"
                            className="ml-2 mb-0.5 text-left text-2xs leading-tight text-retro-muted hover:text-retro-fg select-text cursor-pointer"
                            onClick={() => onOpenProfile?.(first.senderId)}
                          >
                            {senderName}
                          </button>
                        )}
                        {block.map((msg) => {
                          const replyTarget = findMessage(msg.replyToId);
                          const isLast = msg.id === block[block.length - 1].id;
                          const inline = parseCardText(msg.text || '');
                          const sharedCard = msg.card ?? inline.card;
                          const visibleText = stripDuelTokens(inline.text);
                          // ONE compact action menu for every message, opened by
                          // click OR right-click at the cursor. It is the only
                          // action surface: the old inline button row and the
                          // separate EmojiReaction trigger (whose pointer/hold
                          // logic double-fired) are gone. Same handlers, same
                          // gating, one path.
                          const ctxItems: ContextMenuItem[] = [];
                          if (msg.text && !msg.deletedAt) ctxItems.push({
                            label: 'Copy text', icon: <Copy className="w-3.5 h-3.5" />,
                            onSelect: () => copyMessage(msg.text),
                          });
                          if (!msg.deletedAt && onSendPm && activePmPeer) ctxItems.push({
                            label: 'Reply', icon: <ArrowBendUpLeft className="w-3.5 h-3.5" />,
                            onSelect: () => setReplyingTo(msg),
                          });
                          if (msg.attachmentUrl && !msg.attachmentMime?.startsWith('video/')) ctxItems.push({
                            label: 'Copy image', icon: <Copy className="w-3.5 h-3.5" />,
                            disabled: copyingImage === msg.id,
                            onSelect: () => void copyAttachmentImage(msg),
                          });
                          if (msg.attachmentUrl && onOpenImage) ctxItems.push({
                            label: 'Open image', icon: <Images className="w-3.5 h-3.5" />,
                            onSelect: () => onOpenImage(msg),
                          });
                          if (isOwn && !msg.deletedAt && onEditMessage && activePmPeer) ctxItems.push({
                            label: 'Edit message', icon: <PencilSimple className="w-3.5 h-3.5" />, separatorBefore: true,
                            onSelect: () => setEditingMessage({ id: msg.id, text: msg.text }),
                          });
                          if (isOwn && onDeleteForEveryone && activePmPeer) ctxItems.push({
                            label: 'Delete for everyone', icon: <Trash className="w-3.5 h-3.5" />, danger: true,
                            onSelect: () => void handleDeleteForEveryone(msg),
                          });
                          if (onDeleteMessage && activePmPeer) ctxItems.push({
                            label: 'Delete for me', icon: <Trash className="w-3.5 h-3.5" />, danger: true,
                            onSelect: () => onDeleteMessage(msg.id, activePmPeer.orbitId),
                          });
                          if (onReportMessage) ctxItems.push({
                            label: 'Report message', icon: <Flag className="w-3.5 h-3.5" />, danger: true,
                            onSelect: () => onReportMessage(msg.id),
                          });
                          if (!isOwn && onReportUser) ctxItems.push({
                            label: 'Report user', icon: <Flag className="w-3.5 h-3.5" />, danger: true,
                            onSelect: () => onReportUser(msg.senderId),
                          });
                          const openMenu = (x: number, y: number) => {
                            if (ctxItems.length === 0) return;
                            setMessageMenu({ x, y, items: ctxItems });
                          };
                          return (
                            <div key={msg.id} data-message-row={msg.id} className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'} max-w-full`}>
                              {replyTarget && (
                                <div className="text-2xs text-retro-muted px-2.5 py-1 mb-0.5 bg-glass-w5 rounded-md border border-edge truncate max-w-full w-fit">
                                  <ArrowBendUpLeft className="w-3 h-3 inline mr-1 text-retro-accent" />
                                  {replyTarget.senderId === identity?.orbitId ? 'You' : displayNameFor(replyTarget.senderId)}: {replyTarget.text}
                                </div>
                              )}
                              <div
                                id={`chat-msg-${msg.id}`}
                                data-message-id={msg.id}
                                onClick={(e) => openMenu(e.clientX, e.clientY)}
                                onContextMenu={(e) => {
                                  if (ctxItems.length === 0) return
                                  e.preventDefault()
                                  e.stopPropagation()
                                  openMenu(e.clientX, e.clientY)
                                }}
                                className={classes(
                                  CHAT.bubbleShape,
                                  'w-fit max-w-full px-3.5 py-2.5 text-field sm:text-sm leading-relaxed',
                                  block.length > 1 ? 'mt-0.5' : '',
                                  highlightedMessage === msg.id ? 'ring-2 ring-retro-accent/70' : '',
                                  msg.deletedAt
                                    ? CHAT.fillDeleted
                                    : isOwn
                                      ? CHAT.fillOwn
                                      : CHAT.fillOther,
                                )}
                              >
                                {msg.deletedAt ? (
                                  <span>Message deleted</span>
                                ) : (
                                <>
                                {sharedCard && <ChatCardShare share={sharedCard} identity={identity} />}
                                {msg.attachmentUrl && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenImage?.(msg);
                                    }}
                                    aria-label="Open image viewer"
                                    title="Open image viewer"
                                    className={classes(BUTTON_FEEDBACK, '-mx-1 -mt-1 mb-1.5 rounded-lg overflow-hidden block bg-transparent p-0', msg.text ? '' : 'mb-0')}
                                  >
                                    <ChatAttachment
                                      url={msg.attachmentUrl}
                                      objectId={msg.attachmentId}
                                      contentHash={(msg as any).contentHash}
                                      mimeType={msg.attachmentMime}
                                      identity={identity}
                                    />
                                  </button>
                                )}
                                {editingMessage?.id === msg.id ? (
                                  <div className="flex items-center gap-1">
                                    <Input
                                      type="text"
                                      value={editingMessage.text}
                                      onChange={(e) => setEditingMessage({ ...editingMessage!, text: e.target.value })}
                                      className="w-64"
                                      autoFocus
                                    />
                                    <Button variant="primary" size="sm" onClick={() => handleEditMessage(msg)} className="min-h-11 text-2xs">Save</Button>
                                    <Button variant="secondary" size="sm" onClick={() => setEditingMessage(null)} className="min-h-11 text-2xs">Cancel</Button>
                                  </div>
                                ) : (
                                  <Linkify text={visibleText} />
                                )}
                                </>
                                )}
                              </div>
                              {(isLast || (isOwn && !msg.deletedAt && isPendingDm(msg))) && (
                                <div className={`mt-0.5 flex items-center gap-1 ${isOwn ? 'justify-end' : 'justify-start'}`}>
                                  {/* The clock labels the block; the delivery state
                                      belongs to the message. Gating both on isLast
                                      hid a failed message that was followed by
                                      another one — it read as if it had landed. */}
                                  {isLast && (
                                    <time className="text-2xs text-retro-muted select-none" dateTime={new Date(msg.timestamp).toISOString()}>
                                      {formatTime(msg.timestamp)}
                                    </time>
                                  )}
                                  {isOwn && msg.courierStatus === 'failed' && (
                                    isDmRetrying(msg.id) ? (
                                      <span title="Retrying" className="text-2xs text-retro-muted">retrying…</span>
                                    ) : (
                                      <span title="Not delivered" className="text-2xs text-danger-fg">not delivered</span>
                                    )
                                  )}
                                  {isOwn && msg.courierStatus === 'sending' && (
                                    <span title="Sending"><Clock className="w-3 h-3 text-retro-muted" /></span>
                                  )}
                                  {/* "Seen" only from a real read watermark; a
                                      delivery ack is "Delivered", never "Seen". */}
                                  {isOwn && msg.readByRecipient ? (
                                    <span title="Seen"><Checks className="w-3 h-3 text-retro-accent" /></span>
                                  ) : isOwn && msg.courierStatus === 'delivered' ? (
                                    <span title="Delivered"><Check className="w-3 h-3 text-retro-muted" /></span>
                                  ) : null}
                                  {msg.editedAt && (
                                    <span className="text-2xs text-retro-muted">Edited</span>
                                  )}

                                </div>
                              )}
                              {/* One-click own-message actions on hover: the context
                                  menu is still there for right-click, but Edit/Delete
                                  must not need a right-click to discover. */}
                              {isOwn && !msg.deletedAt && openTarget === 'peer' && (onEditMessage || onDeleteForEveryone) && (
                                <div className={`mt-0.5 flex gap-0.5 opacity-100 sm:opacity-0 transition-opacity sm:group-hover:opacity-100 sm:focus-within:opacity-100 ${isOwn ? 'justify-end' : 'justify-start'}`}>
                                  {onEditMessage && activePmPeer && (
                                    <Button variant="ghost" size="sm" onClick={() => setEditingMessage({ id: msg.id, text: msg.text })}
                                      title="Edit message" aria-label="Edit message" className="relative p-1 after:absolute after:-inset-[10px] after:content-['']">
                                      <PencilSimple className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                  {onDeleteForEveryone && activePmPeer && (
                                    <Button variant="ghost" size="sm" onClick={() => cancelMessage(msg)}
                                      title="Delete for everyone" aria-label={isPendingDm(msg) ? 'Cancel send' : 'Delete this message for everyone'} className="relative p-1 after:absolute after:-inset-[10px] after:content-['']">
                                      <Trash className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                </div>
                              )}
                              {openTarget === 'peer' && msg.reactions && Object.keys(msg.reactions).length > 0 && (
                                <div className={`mt-1 flex flex-wrap gap-1 ${isOwn ? 'justify-end' : 'justify-start'}`}>
                                  {Object.entries(msg.reactions).map(([emoji, actors]) => {
                                    const mine = !!identity && actors.includes(identity.orbitId);
                                    const hash = msg.reactionEmotes?.[emoji] || emotes[emoji]?.hash;
                                    return (
                                      <Button
                                        key={emoji}
                                        variant={mine ? 'secondary' : 'ghost'}
                                        size="sm"
                                        onClick={() => reactOn(msg, emoji, !mine)}
                                        title={`${actors.length} reaction${actors.length === 1 ? '' : 's'}`}
                                        aria-pressed={mine}
                                      className="min-h-11 px-2.5 py-0.5 rounded-full text-2xs"
                                        >
                                      {hash ? <EmoteGlyph code={emoji} hash={hash} identity={identity} /> : <span>{emoji}</span>} {actors.length}
</Button>
                                    );
                                  })}
                                </div>
                              )}
                              {openTarget === 'peer' && !msg.deletedAt && isLast && activePmPeer && (
                                <div className="mt-1" onClick={(e) => e.stopPropagation()}>
                                  <EmojiReaction
                                    size="sm"
                                    customEmotes={Object.values(emotes).map((e) => ({ code: e.code, hash: e.hash }))}
                                    renderCustom={(code, hash) => <EmoteGlyph code={code} hash={hash} identity={identity} />}
                                    onAddCustom={() => setEmotePanel(true)}
                                    onReact={(name) => reactOn(msg, name, !(msg.reactions?.[name] || []).includes(identity?.orbitId || ''))}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    </Fragment>
                  );
                })}
              </>
              )}
             </div>
               </DropZone>

             {openTarget === 'room' && activeRoom && (
              <div className="px-3 pt-2 flex items-center gap-2 shrink-0 border-t border-edge">
                <Input
                  value={roomInvitePeer}
                  onChange={(e) => setRoomInvitePeer(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void inviteRoomPeer(); } }}
                  placeholder="invite a contact by name…"
                  aria-label="Invite contact to room"
                  list="room-invite-peers"
                  className="flex-1 min-w-0"
                />
                <datalist id="room-invite-peers">
                  {peers.filter((p) => !activeRoom.members.includes(p.orbitId)).map((p) => (
                    <option key={p.orbitId} value={p.name || p.orbitId} />
                  ))}
                </datalist>
                <Button variant="secondary" size="sm" className="min-h-11" onClick={() => void inviteRoomPeer()}>Invite</Button>
              </div>
            )}

            {replyingTo && (
              <div className="px-3 pt-2 flex items-center gap-2 text-xs text-retro-muted shrink-0 border-t border-edge">
                <ArrowBendUpLeft className="w-3.5 h-3.5" />
                <span className="truncate">Replying to {replyingTo.senderId === identity?.orbitId ? 'you' : displayNameFor(replyingTo.senderId)}: {replyingTo.text}</span>
                <Button variant="ghost" size="sm" aria-label="Cancel reply" onClick={() => setReplyingTo(null)} className="ml-auto min-h-11 min-w-11 p-0"><X className="w-3.5 h-3.5" /></Button>
              </div>
            )}

            {pendingAttachment && (
              <div className="px-3 pt-2 flex items-center gap-2 text-xs text-retro-muted shrink-0 border-t border-edge">
                <Images className="w-3.5 h-3.5" />
                <span className="truncate">Attachment ready to send</span>
                <Button variant="ghost" size="sm" aria-label="Remove attachment" onClick={() => setPendingAttachment(null)} className="ml-auto min-h-11 min-w-11 p-0"><X className="w-3.5 h-3.5" /></Button>
              </div>
            )}

            {pasteNotice && (
              <FeedbackState
                layout="strip"
                align="start"
                className="shrink-0 border-t"
                title={pasteNotice}
              />
            )}

            {cardPanel && (
              <div className="px-3 py-2 border-t border-edge bg-glass-w8 shrink-0">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-2xs font-semibold uppercase tracking-wider text-retro-muted">
                    {cardPanel === 'stake' ? 'Choose your stake' : 'Share a card'}
                  </span>
                  <Button variant="ghost" size="sm" className="min-h-11 min-w-11" aria-label="Close card picker" onClick={() => { setCardPanel(null); setStakeMatchId(null); }}><X className="w-3 h-3" /></Button>
                </div>
                <div className="max-h-40 overflow-y-auto overscroll-contain styled-scrollbar space-y-1">
                  {ownedCards.length === 0 ? (
                    <p className={FEEDBACK.descriptionTight}>No cards in your collection yet.</p>
                  ) : ownedCards.map((card) => (
                    <div key={card.id} className={classes(CHROME.rowTile, 'flex items-center justify-between gap-2')}>
                      <div className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-retro-fg">{card.name || 'Untitled Card'}</span>
                        <span className="block truncate text-2xs text-retro-muted">
                          {(card.tags || []).join(' · ')} · {card.rarity} · {card.value}
                        </span>
                      </div>
                      <Button size="sm" variant="primary" className="min-h-11" onClick={() => cardPanel === 'stake'
                        ? void beginWager(card, stakeMatchId ?? undefined)
                        : void shareCard(card)}>
                        {cardPanel === 'stake' ? 'Stake' : 'Share'}
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(wagerOpen || incomingCommit || wager) && openTarget === 'peer' && activePmPeer && (
              <div className="px-3 py-2 border-t border-edge bg-glass-w8 shrink-0 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-2xs font-semibold uppercase tracking-wider text-retro-muted">Card wager</span>
                  <Button variant="ghost" size="sm" className="min-h-11 min-w-11" aria-label="Close wager" onClick={() => {
                    setWagerOpen(false);
                    setWager(null);
                    const matchId = wager?.matchId ?? incomingCommit?.matchId;
                    if (matchId) setDismissedMatch(matchId);
                  }}><X className="w-3 h-3" /></Button>
                </div>
                {wager ? (
                  <>
                    <p className="text-2xs text-retro-body">
                      {wagerResult === 'invalid'
                        ? 'Reveal did not match the commitment — no result.'
                        : wagerResult
                        ? (wagerResult === wager.role ? 'You win.' : `${displayNameFor(wager.peerId)} wins.`)
                        : wager.peerCommitment
                        ? 'Commitments exchanged — revealing…'
                        : 'Stake posted — waiting for the peer commitment.'}
                    </p>
                    <div className="flex items-center gap-2">
                      <span className="truncate text-2xs text-retro-muted">{wager.share.name} · {wager.share.value}</span>
                      {wagerResult && wagerResult !== 'invalid' && (
                        <Button size="sm" variant="secondary" className="min-h-11" onClick={() => setGiftOpen(true)}>Send card</Button>
                      )}
                    </div>
                  </>
                ) : incomingCommit ? (
                  <div className="flex items-center gap-2">
                    <span className="truncate text-2xs text-retro-body">{displayNameFor(activePmPeer.orbitId)} staked a card</span>
                    <Button size="sm" variant="primary" className="min-h-11" onClick={() => {
                      void loadCards(); setCardPanel('stake'); setStakeMatchId(incomingCommit.matchId);
                    }}>Accept</Button>
                  </div>
                ) : null}

              </div>
            )}

            {emotePanel && (
              <div className="px-3 py-2 border-t border-edge bg-glass-w8 shrink-0 flex items-center gap-2">
                <Input value={emoteKeyDraft} onChange={(e) => setEmoteKeyDraft(e.target.value)}
                  placeholder=":key:" aria-label="Emote key" className="w-24" />
                <Button size="sm" variant="primary" className="min-h-11" onClick={() => void addEmote()}>Choose JPEG</Button>
                <Button size="sm" variant="ghost" className="min-h-11 min-w-11" aria-label="Close emote editor" onClick={() => { setEmotePanel(false); setEmoteKeyDraft(''); }}><X className="w-3 h-3" /></Button>

              </div>
            )}

            <form onSubmit={handleSend} className="px-3 py-2 border-t border-edge shrink-0">
              {laneUnavailableReason ? (
                <FeedbackState
                  layout="strip"
                  align="start"
                  state="error"
                  className="flex-1 border rounded-md"
                  icon={<Globe className={classes(ICON.sm, COLOR.muted)} />}
                  title={laneUnavailableReason}
                />
              ) : (
              <>
              <div className={classes(FIELD.shell, 'focus-within:border-retro-accent')}>
              {(activePmPeer && openTarget === 'peer') || openTarget === 'group' || isLobbyGroup ? (
                <Button
                  variant="ghost"
                  size="sm"
                    onClick={() => {
                    playPress(840);
                      if (openTarget === 'group' && activeGroupId) {
                    onOpenAttachment?.('group', undefined, activeGroupId, replyingTo?.id);
                      } else if (isLobbyGroup) {
                    onOpenAttachment?.('lobby');
                      } else if (activePmPeer) {
                    onOpenAttachment?.('pm', activePmPeer.orbitId, undefined, replyingTo?.id);
                  }
                  }}
                  title="Attach an image or video — or just paste one"
                  aria-label="Attach an image or video"
                className="min-h-11 min-w-11 px-2.5 inline-flex items-center gap-1.5"
                  >
                <Images className="w-4 h-4" />
                <span className="hidden text-2xs font-bold sm:inline">Attach</span>
</Button>
              ) : null}
              {(openTarget === 'peer' || isQueueGroup) && (
                <div className="relative shrink-0" ref={gamesRef}>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Games"
                    aria-label="Games"
                    aria-haspopup="menu"
                    aria-expanded={gamesOpen}
                    onClick={() => { playPress(840); setGamesOpen((v) => !v); }}
                    className={classes('min-h-11 min-w-11 px-2.5 inline-flex items-center gap-1.5', (gamesOpen || cardPanel || wagerOpen || feedingOpen) && 'bg-retro-accent/15 text-retro-accent')}
                  >
                    <GameController className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden text-2xs font-bold sm:inline">Games</span>
                  </Button>
                  {gamesOpen && (
                    <div
                      role="menu"
                      aria-label="Games"
                      className="absolute bottom-full left-0 z-[var(--z-dropdown)] mb-2 w-48 overflow-hidden rounded-xl border border-edge bg-surface-raised shadow-xl animate-orbit-fade-in"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="Share a card"
                        onClick={() => { playPress(840); void loadCards(); setCardPanel(cardPanel === 'share' ? null : 'share'); setGamesOpen(false); }}
                        className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-xs font-bold text-retro-fg hover:bg-glass-w8 cursor-pointer"
                      >
                        <GameController className="w-4 h-4" aria-hidden="true" /> Share a card
                      </button>
                      {openTarget === 'peer' && (
                        <button
                          type="button"
                          role="menuitem"
                          aria-label="Wager a card"
                          onClick={() => { playPress(840); void loadCards(); setWagerOpen(true); setCardPanel('stake'); setGamesOpen(false); }}
                          className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-xs font-bold text-retro-fg hover:bg-glass-w8 cursor-pointer"
                        >
                          <Coins className="w-4 h-4" aria-hidden="true" /> Wager a card
                        </button>
                      )}
                      {openTarget === 'peer' && activePmPeer && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="feeding-challenge-open"
                          aria-label="Feeding challenge"
                          onClick={() => { playPress(840); setFeedingOpen(true); setGamesOpen(false); }}
                          className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-xs font-bold text-retro-fg hover:bg-glass-w8 cursor-pointer"
                        >
                          <ForkKnife className={ICON.md} aria-hidden="true" /> Feeding challenge
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <Textarea
                  ref={textareaRef}
                  rows={1}
                  value={inputText}
                  onChange={(e) => {
                    setInputText(e.target.value);
                    // Courier transport throttles the sealed ping (3s) and
                    // never persists it; calling per keystroke is safe.
                    if (openTarget === 'peer' && activePmPeer) onTyping?.(activePmPeer.orbitId);
                  }}
                  maxLength={4000}
                  onPaste={handleComposerPaste}
                  onKeyDown={(e) => {
                    // Enter sends explicitly — do not rely on implicit form
                    // submit: with focus left on the (type=button) attach
                    // control, Enter re-opened the image picker instead.
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      handleSend()
                    }
                    // Shift+Enter inserts a newline. The textarea is single-row
                    // by default, so without this there was no way to write a
                    // two-line message at all.
                    else if (e.key === 'Enter' && e.shiftKey) {
                      e.preventDefault()
                      const el = e.currentTarget
                      const start = el.selectionStart ?? inputText.length
                      const end = el.selectionEnd ?? inputText.length
                      setInputText(`${inputText.slice(0, start)}\n${inputText.slice(end)}`)
                      // Put the caret after the inserted newline, or the
                      // default would drop it back to the old offset.
                      requestAnimationFrame(() => {
                        el.selectionStart = el.selectionEnd = start + 1
                      })
                    }
                  }}
                  placeholder={openTarget === 'room' ? `Message ${activeRoom?.name || 'room'} (sealed)…` : openTarget === 'group' ? 'Message group...' : isLobbyGroup ? 'Message Lobby Lounge...' : isQueueGroup ? 'Message Card Queue...' : activePmPeer ? `Message ${displayNameFor(activePmPeer.orbitId, activePmPeer.name)}...` : 'Message...'}
                  aria-label="Write a message"
                  bare
                className="max-h-28 py-0.5 text-xs leading-snug styled-scrollbar"
              />
</div>
              <Button
                variant="primary"
                size="sm"
                type="submit"
                aria-label="Send message"
                title="Send message"
              disabled={!inputText.trim() && !pendingAttachment}
                className="min-h-11 min-w-11 p-2 rounded-full shrink-0"
              >
<PaperPlaneRight className="w-4 h-4" />
</Button>
              </div>
              </>
              )}
            </form>
          </>
        ) : (
          <FeedbackState
            className="flex-1"
            icon={<ChatCircle className={FEEDBACK.icon} />}
            title="Messages"
            size="lg"
          />
        )}
      </div>

      {/* 3. Right Column: Expanded Player List.
          Desktop-only: on a phone it would be a second 240px column beside the
          conversation, so it appears from md up. The Players header label owns
          the collapse — there is no separate icon button beside the search. */}
      <div
        className={classes(
          'hidden md:flex border-l border-edge flex-col bg-glass-w5 shrink-0 min-h-0 select-none',
          playersCollapsed ? 'w-12' : 'w-60 lg:w-64',
        )}
      >
        <ChatPlayerList
          identity={identity}
          users={users}
          profilePics={profilePics}
          collapsed={playersCollapsed}
          onToggleCollapse={() => setPlayersCollapsed((v) => !v)}
          onOpenProfile={onOpenProfile}
          onUserContext={onUserContext}
          onMessagePlayer={(p) => {
            playPress(800);
            setListMode(false);
            setPlayersCollapsed(false);
            onSelectGroup?.(null);
            onSelectRoom?.(null);
            onSelectPeer?.({ orbitId: p.orbitId, name: p.name, pfp: p.pfp });
          }}
          onInvitePlayer={onInviteToGame}
          inviteUnavailableReason={inviteUnavailableReason}
          roster={roster}
        />
      </div>
      {messageMenu && (
        <ContextMenu
          x={messageMenu.x}
          y={messageMenu.y}
          title="Message"
          items={messageMenu.items}
          onDismiss={() => setMessageMenu(null)}
        />
      )}
      {giftOpen && activePmPeer && (
        <SendCardModal
          isOpen={giftOpen}
          onClose={() => setGiftOpen(false)}
          recipientId={activePmPeer.orbitId}
          recipientName={displayNameFor(activePmPeer.orbitId, activePmPeer.name)}
          identity={identity}
          cards={ownedCards}
          toast={(msg) => showPasteNotice(msg)}
        />
      )}
      {emotePicker.picker}
      <FeedingChallengeOverlay
        open={feedingOpen}
        onClose={() => setFeedingOpen(false)}
        api={feeding}
        identity={identity}
        peerId={openTarget === 'peer' ? activePmPeer?.orbitId ?? null : null}
      />
    </div>
  );
}
