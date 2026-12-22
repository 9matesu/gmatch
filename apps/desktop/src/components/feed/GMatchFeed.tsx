"use client";

import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef, memo } from 'react';
import { createPortal } from 'react-dom';
import { useCropper } from '../../hooks/useCropper';
import { DEFAULT_FEED_SORT, FEED_SORT_LABELS, firstLikeCrossed, type FeedSort } from './feedSort'
import { formatLikedBy } from '../../utils/likedBy'
import { createLikeGovernor, type LikeGovernor } from '../../utils/likeReconcile'
import { suggestFollows } from './suggestFollows'
import { playPress, playWin, playMsgReceive } from '../../utils/sounds';
import {
  Heart,
  MessageCircle,
  Send,
  Bookmark,
  FolderPlus,
  Sparkles,
  Repeat,
  PlusSquare,
  Coffee,
  Swords,
  Trophy,
  ShoppingBag,
  Flame,
  Gamepad2,
  ChevronLeft,
  ChevronRight,
  Zap,
  RefreshCw,
  Rows3,
  LayoutGrid,
  MoreHorizontal,
} from 'lucide-react';
import { FeedbackState, useOverlayLayer, type FeedbackTone } from '../../ui/kit';
import type { OrbitIdentity } from '@orbit/crypto';
import type { OrbitObject as StoryItem } from '@orbit/shared';
import { generateFallbackName, isDefaultPeerName } from '@orbit/shared';
import { signedNameFor } from '../../game/nameDirectory';
import { MEDIA_RETRY_EVENT } from '../../hooks/useObjectImage';
import { PEER_ONLINE_EVENT } from '../../utils/p2pSwarm';
import { countHidden, isRenderable } from './isRenderable';
import { displayMedia, readPostContent } from './postModel';
import { PostBody } from './PostBody';
import { FeedGrid } from './FeedGrid';
import { GMatchStories } from '../GMatchStories';
import { ProfileExpandedPost } from './ProfileExpandedPost';
import { LiveCameraModal } from '../camera/LiveCameraModal';
import { ObjectImage } from '../ObjectImage';
import { Avatar } from '../Avatar';
import CachedImg from '../../ui/CachedImg';
import { NativeVideoPlayer } from '../media/NativeVideoPlayer';
import { isVideoPost } from '../../utils/media';
import { isContentAddress } from '../../utils/contentAddressedMedia';
import { vaultBridge } from '../../services/vault';
import {
  classes, CHROME, COLOR, DIALOG_WIDTH, GAP, ICON, LAYOUT, MOTION, PADDING_X,
  RADIUS, RECIPE, SHADOW, TRANSITION, TYPE, WEIGHT,
} from '../../ui/tokens';

/** Sibling item MIME types for render-time video detection (see isVideoPost). */
function siblingMimesFor(post: FeedPost): string[] {
  return readPostContent(post).media?.map((m) => m.mimeType || '') || [];
}

/**
 * A locally-held object (vault / swarm / magnet / urn) rather than an http URL.
 * One regex instead of eight startsWith calls per row per render.
 */
const OBJECT_URL_RE = /^(?:\/api\/objects\/|vault:|magnet:|urn:sha256:|p2p-)/;

/**
 * A bare sha256 (or legacy 40-hex btih) is a CONTENT address, not a node path.
 * `resolveMediaUrl` would turn it into `<base>/<hash>` — a doomed URL that no
 * signed route answers. It must take the ObjectImage/content-addressed ladder,
 * like every other descriptor, with the hash passed through as `contentHash`.
 */
function isBareContentRef(url?: string | null): boolean {
  return isContentAddress((url || '').trim());
}

/**
 * Video detection is pure per (mime, url, media), so it is computed once per
 * row and reused. The CPU profile showed isVideoPost -> isVideoPageUrl (a
 * URL parse per call) as one of the three hottest functions in the timeline.
 */
const videoCache = (() => {
  const cache = new WeakMap<FeedPost, boolean>();
  return (post: FeedPost): boolean => {
    const hit = cache.get(post);
    if (hit !== undefined) return hit;
    const value = isVideoPost(post.mime_type, post.url, siblingMimesFor(post));
    cache.set(post, value);
    return value;
  };
})();
import { orbitFetch, postShareUrl } from '../../utils/api';
import { GAME_AD_TEMPLATES } from '../../utils/gameAds';
import { ExploreSearchModal } from './ExploreSearchModal';
import { useNow } from '../../hooks/useNow';
import { usePeerCommentsByPost } from '../../hooks/usePeerComments';
import { mergeCommentRows } from '../../utils/commentMerge';
import { SharePostModal } from './SharePostModal';
import { PostTimestamp } from './PostTimestamp';
import { PostContextMenu, pointFromRect } from './PostContextMenu';
import { ReportPostModal } from './ReportPostModal';
import { PostCreatorModal } from './PostCreatorModal';
import { PostLikersModal } from './PostLikersModal';
import { FeedHeader } from './FeedHeader';
import { FeedStatusPills } from './FeedStatusPills';
import { Linkify } from '../Linkify';
import { copyText } from '../../utils/clipboard';
import { isPostDeleted } from '../../utils/deletedPosts';
import { formatCount } from '../../utils/formatDate';

export interface PostComment {
  id: string;
  author_id: string;
  author_name: string;
  author_avatar?: string | null;
  text: string;
  created_at: string;
  like_count: number;
  is_liked?: boolean;
  /** Set when this comment is a reply to another comment on the same post. */
  parent_comment_id?: string | null;
  /** Optimistic row not yet confirmed by the server. */
  pending?: boolean;
}

export interface FeedPost {
  id: string;
  author_id: string;
  author_name: string;
  author_avatar?: string | null;
  url: string;
  mime_type?: string;
  mediaUrls?: string[];
  media?: { id: string; url: string; mime_type: string }[];
  /** Session-only blob: URL for an own fresh post. Renders instantly without
   *  any fetch; never persisted, replaced by server reconciliation. */
  localPreviewUrl?: string | null;
  caption?: string;
  location?: string;
  tags?: string[];
  created_at: string;
  like_count: number;
  /** Phase 3 durable publish: optimistic own-post sync badge. Absent on
   *  reconciled server rows (nothing to show). */
  sync_state?: 'local' | 'pending' | 'replicated';
  /** Where this row came from: a node's feed route or the local operation log
   *  (peer-replicated). Absent means the legacy server path. */
  origin?: 'server' | 'peer';
  /** sha256 of the bytes, from a peer-replicated post's signed manifest. With
   *  it the media resolves from its CONTENT (local verified bytes, then the
   *  swarm with the hash attached), so the row does not depend on a node. */
  content_hash?: string;
  /** Newest-first liker names for the "Liked by X and N others" line. */
  likers?: { user_id: string; display_name: string; pfp_url?: string | null }[];
  comment_count: number;
  share_count?: number;
  is_liked?: boolean;
  is_saved?: boolean;
  is_reposted?: boolean;
  reposted_by?: string;
  is_archived?: boolean;
  comments?: PostComment[];
  is_sponsored?: boolean;
  game_mode?: 'duel' | 'babecock' | 'ranks' | 'store' | 'discord' | 'coffee';
  players_playing?: number;
  cta_label?: string;
}

const AD_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  discord: MessageCircle,
  coffee: Coffee,
  duel: Swords,
  babecock: Flame,
  ranks: Trophy,
  store: ShoppingBag,
}

function GMatchFeedImpl({
  identity,
  posts,
  stories,
  storiesLoading = false,
  followingIds = [],
  profilePics = {},
  onSendDm,
  users = [],
  onAddStory,
  onOpenStory,
  activeStoryUserId = null,
  onActiveStoryClose,
  onOpenPostCreator,  onFollowSuggestion,
  myProfileTags = [],
  onSelectUser,
  onOpenGameAd,
  shareGroups = [],
  onStartPm,
  onPersistLike,
  onPersistSave,
  onPersistComment,
  onPersistReport,
  onReportComment,
  onPublishPost,
  onDeletePost,
  onArchivePost,
  onRepostPost,
  onEditPost,
  onLoadMore,
  hasMore = true,
  isLoadingMore = false,
  feedSort = DEFAULT_FEED_SORT,
  onFeedSortChange,
  feedLayout = 'list',
  onFeedLayoutChange,
  toast,
  onUserContext,
  onForceRefresh,
  onPingAttention,
  feedStatus = 'ready',
  restoredFromCache = false,
  onResolveMissingPost,
}: {
  identity: OrbitIdentity | null;
  posts: FeedPost[];
  stories: StoryItem[];
  storiesLoading?: boolean;
  followingIds?: string[];
  profilePics?: Record<string, string>;
  /** Courier-aware DM transport owned by App (server inbox or sealed courier). */
  onSendDm?: (peerId: string, text: string) => Promise<boolean>;
  users?: Array<{ id: string; display_name?: string; orbitId?: string; pfp_url?: string | null; tags?: string[]; online?: boolean; followers_count?: number }>;
  onAddStory?: () => void;
  onOpenStory?: (userId: string) => void;
  activeStoryUserId?: string | null;
  onActiveStoryClose?: () => void;
  onOpenPostCreator?: () => void;
  onFollowSuggestion?: (userId: string) => void | Promise<void>;
  myProfileTags?: string[];
  onSelectUser?: (userId: string) => void;
  onOpenGameAd?: (mode: 'duel' | 'babecock' | 'ranks' | 'store' | 'discord' | 'coffee') => void;
  /** Real groups for the share sheet. */
  shareGroups?: { id: string; name: string; member_count: number }[];
  onStartPm?: (user: { id: string; display_name?: string }) => void;
  onPersistLike?: (postId: string, liked: boolean) => Promise<number | undefined>;
  onPersistSave?: (postId: string, saved: boolean) => void;
  onPersistComment?: (postId: string, text: string, parentCommentId?: string | null) => Promise<PostComment | null>;
  onPersistReport?: (postId: string, reason: string) => void;
  onReportComment?: (commentId: string) => void;
  onPublishPost?: (mediaUrls: string[], caption: string, tags: string[]) => Promise<boolean>;
  onDeletePost?: (postId: string) => void;
  onArchivePost?: (postId: string) => void;
  onRepostPost?: (post: FeedPost) => void;
  /** Edit the caption of an own post. The caller owns the request + the toast. */
  onEditPost?: (post: FeedPost) => void;
  onLoadMore?: () => Promise<void | boolean>;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  feedSort?: FeedSort;
  onFeedSortChange?: (sort: FeedSort) => void;
  /** Timeline shape: the Twitter-style column or the justified image grid. */
  feedLayout?: 'list' | 'grid';
  onFeedLayoutChange?: (layout: 'list' | 'grid') => void;
  toast?: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  onOpenNetwork?: (userId: string) => void;
  onUserContext?: (e: React.MouseEvent, userId: string, displayName: string) => void;
  /** Retrieve-by-force: drops cached/inflight feed responses, then reloads. */
  onPingAttention?: () => void;
  onForceRefresh?: () => void;
  /** Initial load vs refresh vs blind-courier node vs read error. */
  feedStatus?: 'idle' | 'loading' | 'ready' | 'offline' | 'error';
  /** True while the timeline is the durable snapshot from this device, not a
   *  live node read. The UI labels it instead of implying it is fresh. */
  restoredFromCache?: boolean;
  /**
   * Ask the owner of the feed for a single post by id when a deep link names
   * one the snapshot does not carry. Resolves true when the post is (or just
   * became) part of `posts`.
   */
  onResolveMissingPost?: (postId: string) => Promise<boolean>;
}) {
  const [likedPosts, setLikedPosts] = useState<Record<string, boolean>>({});
  const [savedPosts, setSavedPosts] = useState<Record<string, boolean>>({});
  const [likeCounts, setLikeCounts] = useState<Record<string, number>>({});
  // Mutation governor owns no state itself — it only sequences persist calls
  // against the maps above (generation per post, rollback on failure).
  //
  // A counted value that came from the user's own like action is the only kind
  // allowed to outrank the post itself while the write is in flight. The post's
  // count at the moment of the action is remembered so the override can be
  // retired the instant the post moves: the feed can render a tile from a
  // local/P2P mirror BEFORE the server row lands (mirror rows carry no count,
  // so they read 0), and locking the first value ever seen is what made a liked
  // post keep reading "0 likes" until a full remount.
  const likeGov = useRef<LikeGovernor | null>(null);
  const governedLikeCounts = useRef<Map<string, { override: number; postAt: number | undefined }>>(new Map());
  /** The like_count each post carried the last time the list was seeded. */
  const postedLikeCounts = useRef<Map<string, number>>(new Map());
  if (!likeGov.current) {
    likeGov.current = createLikeGovernor({
      setLiked: (id, v) => setLikedPosts((prev) => ({ ...prev, [id]: v })),
      setCount: (id, n) => {
        governedLikeCounts.current.set(id, { override: n, postAt: postedLikeCounts.current.get(id) });
        setLikeCounts((counts) => ({ ...counts, [id]: n }));
      },
    });
  }
  const [doubleTapAnimationId, setDoubleTapAnimationId] = useState<string | null>(null);
  const [mediaIdx, setMediaIdx] = useState<Record<string, number>>({});
  const [internalLoadingMore, setInternalLoadingMore] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const now = useNow(60_000);
  const storyOwners = useMemo(() => {
    const owners = new Set<string>();
    for (const story of stories || []) {
      const ownerId = story.owner_id || (story as any).user_id;
      if (ownerId) owners.add(ownerId);
    }
    return owners;
  }, [stories]);

  // Endless scroll observer
  useEffect(() => {
    if (!sentinelRef.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !internalLoadingMore && !isLoadingMore && hasMore !== false) {
          if (onLoadMore) {
            setInternalLoadingMore(true);
            Promise.resolve(onLoadMore()).finally(() => {
              setInternalLoadingMore(false);
            });
          }
        }
      },
      { rootMargin: '600px' }
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [internalLoadingMore, isLoadingMore, hasMore, onLoadMore]);

  // Modals State
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [showExploreSearch, setShowExploreSearch] = useState(false);
  // One post at a time. `expandedPostId` is the single source of truth — deep
  // links, comment fetch and notification targeting all key off it; only the
  // PRESENTATION is a portaled, centred overlay.
  const [expandedPostId, setExpandedPostId] = useState<string | null>(null);
  /** Comment to spotlight after a notification deep link lands on the post. */
  const [focusCommentId, setFocusCommentId] = useState<string | null>(null);
  const expandedPost = expandedPostId
    ? posts.find((p) => p.id === expandedPostId) ?? null
    : null;
  // The overlay stack owns z and Escape: a menu opened above the post closes on
  // the first Escape, and only a second one collapses the post itself.
  const closeExpanded = useCallback(() => {
    setFocusCommentId(null);
    setExpandedPostId(null);
  }, []);
  const expandedPanelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (expandedPost) expandedPanelRef.current?.focus();
  }, [expandedPost]);
  const toggleExpand = useCallback((post: FeedPost) => {
    playPress(700);
    setFocusCommentId(null);
    setExpandedPostId((prev) => (prev === post.id ? null : post.id));
  }, []);
  const openInline = useCallback((post: FeedPost, scroll = false) => {
    playPress(700);
    setExpandedPostId(post.id);
    if (scroll) {
      requestAnimationFrame(() => {
        document.querySelector(`[data-post-id="${post.id}"]`)?.scrollIntoView?.({ block: 'nearest' });
      });
    }
  }, []);
  const [likersModalPostId, setLikersModalPostId] = useState<string | null>(null);
  const [showCustomPostCreator, setShowCustomPostCreator] = useState(false);

  // Post Creator State (Multi-media + optional tags)
  const [postCreatorMedia, setPostCreatorMedia] = useState<string[]>([]);
  const { crop: cropCameraShot, cropper: cameraCropper } = useCropper();
  const [postCreatorCaption, setPostCreatorCaption] = useState('');
  const [postCreatorTags, setPostCreatorTags] = useState<string[]>([]);

  // Tag Affinities Steering Engine
  const [tagAffinities, setTagAffinities] = useState<Record<string, number>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('goonMatch_tag_affinities');
        if (saved) return JSON.parse(saved);
      } catch { }
    }
    return { anime: 3, cyberpunk: 3, waifu: 2, '1girl': 2 };
  });

  // Comments State (No mockups)
  const [commentsMap, setCommentsMap] = useState<Record<string, PostComment[]>>({});
  // Comments that only exist as signed operations (peer-replicated posts).
  const peerComments = usePeerCommentsByPost(identity?.orbitId);
  /** Posts whose comment list is already in `commentsMap` — a ref, not state, so
   *  the fetch effect doesn't re-run (and refetch) on every list mutation. */
  const commentsLoadedRef = useRef<Set<string>>(new Set());
  const [commentsLoadingId, setCommentsLoadingId] = useState<string | null>(null);

  // Share Modal State
  const [sharingPost, setSharingPost] = useState<FeedPost | null>(null);

  // Deep link: #/feed?post=<id> (share/permalink, or a notification target)
  // expands the post inline. The id is remembered so a *different* id can open
  // later, and a hashchange is honoured after the feed already loaded — the
  // hash-only navigation used to be ignored entirely, which is why a permalink
  // only worked when the app happened to reload from scratch.
  const deepLinkDoneRef = useRef<string | null>(null);
  /** Id the current hash names but the list does not carry (yet). */
  const pendingDeepLinkRef = useRef<{ postId: string; commentId: string | null } | null>(null);

  const openFromDeepLink = useCallback((postId: string, commentId: string | null) => {
    const target = posts.find((p) => p.id === postId);
    if (!target) return false;
    deepLinkDoneRef.current = postId;
    pendingDeepLinkRef.current = null;
    // A reply/mention/like notification names the exact comment; the post is
    // only the container. PostComments spotlights it once the list loads.
    setFocusCommentId(commentId);
    openInline(target, true);
    return true;
  }, [posts, openInline]);

  const requestDeepLink = useCallback((postId: string, commentId: string | null) => {
    if (openFromDeepLink(postId, commentId)) return;
    // Not in the snapshot: ask the feed owner for a targeted read, once.
    if (pendingDeepLinkRef.current?.postId === postId) return;
    pendingDeepLinkRef.current = { postId, commentId };
    void onResolveMissingPost?.(postId);
  }, [openFromDeepLink, onResolveMissingPost]);

  const readDeepLinkHash = useCallback(() => {
    if (typeof window === 'undefined') return;
    const postId = /post=([^&#]+)/.exec(window.location.hash)?.[1];
    if (!postId) return;
    const decodedPost = decodeURIComponent(postId);
    if (deepLinkDoneRef.current === decodedPost) return;
    const commentId = /comment=([^&#]+)/.exec(window.location.hash)?.[1];
    requestDeepLink(decodedPost, commentId ? decodeURIComponent(commentId) : null);
  }, [requestDeepLink]);

  useEffect(() => {
    readDeepLinkHash();
    // The hash can change without a remount (the app is not a router): a
    // permalink clicked inside the running app only fires hashchange.
    window.addEventListener('hashchange', readDeepLinkHash);
    return () => window.removeEventListener('hashchange', readDeepLinkHash);
  }, [readDeepLinkHash]);

  // A pending deep link opens as soon as the post reaches the list — targeted
  // read, background sync, or a peer announcement.
  useEffect(() => {
    const pending = pendingDeepLinkRef.current;
    if (!pending) return;
    openFromDeepLink(pending.postId, pending.commentId);
  }, [posts, openFromDeepLink]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ postId?: string; commentId?: string }>).detail;
      const postId = detail?.postId;
      if (!postId) return;
      // The hash may be unchanged; the intent is new, so allow a re-open.
      deepLinkDoneRef.current = null;
      pendingDeepLinkRef.current = null;
      requestDeepLink(postId, detail?.commentId ?? null);
    };
    window.addEventListener('gmatch-open-post', onOpen);
    return () => window.removeEventListener('gmatch-open-post', onOpen);
  }, [requestDeepLink]);

  // Post context menu state (right-click replaces the old three-dots button).
  // The position is the CURSOR point of the right-click; the menu clamps
  // itself to the viewport, so a corner click is still fully visible.
  const [optionsPost, setOptionsPost] = useState<FeedPost | null>(null);
  const [optionsAt, setOptionsAt] = useState({ x: 0, y: 0 });
  const [reportingPost, setReportingPost] = useState<FeedPost | null>(null);
  // A dialog opened from the post owns Escape while it is up; otherwise the
  // post's capture listener would close the post and strand the dialog.
  const postChildDialogOpen = Boolean(sharingPost || likersModalPostId || reportingPost);
  const expandedLayer = useOverlayLayer(!!expandedPost && !postChildDialogOpen, closeExpanded);

  const openPostMenu = (post: FeedPost, position?: { x: number; y: number }) => {
    setOptionsPost(post);
    setOptionsAt(position ?? { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) });
  };

  const handleAvatarClick = (userId: string) => {
    playPress(750);
    const hasStories = storyOwners.has(userId);
    if (hasStories) {
      onOpenStory?.(userId);
    } else {
      onSelectUser?.(userId);
    }
  };

  const handleNameClick = (userId: string) => {
    playPress(750);
    onSelectUser?.(userId);
  };

  /** The author identity is ONE shape on both card kinds: a text post and an
   *  image post open a profile the same way, with the same story affordance. */
  const renderAuthorAvatar = (post: FeedPost, hasStory: boolean) => (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); handleAvatarClick(post.author_id); }}
      title={hasStory ? 'Watch story' : 'View profile'}
      aria-label={hasStory ? `Watch story of ${post.author_name}` : `View profile of ${post.author_name}`}
      className={`relative w-10 h-10 rounded-full p-[2px] flex-shrink-0 cursor-pointer ${hasStory ? 'bg-retro-accent' : 'bg-transparent'}`}
    >
      <span className="relative block w-full h-full rounded-full bg-surface-raised overflow-hidden">
        <Avatar id={post.author_id} size={40} imageUrl={profilePics[post.author_id] || post.author_avatar} fill={true} />
      </span>
    </button>
  );

  const renderAuthorLine = (post: FeedPost) => (
    <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); handleNameClick(post.author_id); }}
        className={classes('truncate', TYPE.sub, WEIGHT.semibold, COLOR.fg, 'hover:underline cursor-pointer')}
      >
        {post.author_name || generateFallbackName(post.author_id)}
      </button>
      <span className={`shrink-0 ${TYPE.body} text-retro-faint`}>@{post.author_id.slice(0, 8)}</span>
      <span className={`shrink-0 ${TYPE.body} text-retro-faint`} aria-hidden="true">·</span>
      <PostTimestamp createdAt={post.created_at} className={`shrink-0 ${TYPE.body} text-retro-faint`} />
    </div>
  );

  // Initialize likes/saves and comments state (without fake mock comments)
  useEffect(() => {
    const initialLikes: Record<string, boolean> = {};
    const initialCounts: Record<string, number> = {};
    const initialSaves: Record<string, boolean> = {};
    const initialComments: Record<string, PostComment[]> = {};

    posts.forEach((p) => {
      if (p.is_liked) initialLikes[p.id] = true;
      initialCounts[p.id] = p.like_count ?? 0;
      if (p.is_saved) initialSaves[p.id] = true;
      if (p.comments && p.comments.length > 0) {
        initialComments[p.id] = p.comments;
        commentsLoadedRef.current.add(p.id);
      }
    });

    setLikedPosts((prev) => ({ ...initialLikes, ...prev }));
    // The displayed count follows the POST. Only a value produced by the
    // user's own like action outranks it, and only until the post moves.
    // Retirement happens out here: a state updater must stay pure, and
    // StrictMode invokes updaters twice.
    //
    // Both maps are REBUILT from the current list, never appended to: a post
    // that scrolls away leaves nothing behind, so a long session cannot grow
    // an unbounded map of ids the feed no longer shows.
    const live = new Set(posts.map((p) => p.id));
    for (const [id, g] of Array.from(governedLikeCounts.current)) {
      if (!live.has(id)) {
        governedLikeCounts.current.delete(id); // post is gone from the feed
        continue;
      }
      const postCount = initialCounts[id];
      if (postCount === undefined) continue; // not in the list right now
      if (postCount === g.override || postCount !== g.postAt) {
        governedLikeCounts.current.delete(id); // post agrees, or has moved on
      }
    }
    postedLikeCounts.current = new Map(posts.map((p) => [p.id, p.like_count ?? 0]));
    const counts: Record<string, number> = { ...initialCounts };
    for (const [id, g] of governedLikeCounts.current) counts[id] = g.override;
    setLikeCounts(counts);
    setSavedPosts((prev) => ({ ...initialSaves, ...prev }));
    setCommentsMap((prev) => ({ ...initialComments, ...prev }));
  }, [posts]);

  const boostTagAffinity = useCallback((tags?: string[]) => {
    if (!tags || tags.length === 0) return;
    setTagAffinities((prev) => {
      const next = { ...prev };
      tags.forEach((t) => {
        const clean = t.toLowerCase().replace(/^#/, '');
        next[clean] = (next[clean] || 0) + 1;
      });
      try {
        localStorage.setItem('goonMatch_tag_affinities', JSON.stringify(next));
      } catch { }
      return next;
    });
  }, []);

  // Track the post ids that newly appeared at the top of the feed so they get a
  // single entrance animation once, then render normally.
  const prevPostIdsRef = useRef<Set<string> | null>(null);
  const [animatedPostIds, setAnimatedPostIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const current = new Set(posts.map((p) => p.id));
    const prev = prevPostIdsRef.current;
    prevPostIdsRef.current = current;
    if (!prev || prev.size === 0) return;
    const fresh: string[] = [];
    current.forEach((id) => {
      if (!prev.has(id)) fresh.push(id);
    });
    if (fresh.length > 0) {
      setAnimatedPostIds((existing) => {
        const next = new Set(existing);
        fresh.forEach((id) => next.add(id));
        return next;
      });
      // Clear the animation marker so the same post can animate again if it is
      // re-inserted (e.g. after a re-post) without leaking forever.
      const timer = setTimeout(() => {
        setAnimatedPostIds((existing) => {
          const next = new Set(existing);
          fresh.forEach((id) => next.delete(id));
          return next;
        });
      }, 900);
      return () => clearTimeout(timer);
    }
  }, [posts]);

  // Background publish work, counted in ONE pass (the label used to filter
  // the whole list twice on every render).
  const syncCounts = useMemo(() => {
    let pending = 0;
    let local = 0;
    for (const p of posts) {
      if (p.sync_state === 'pending') pending++;
      else if (p.sync_state === 'local') local++;
    }
    return { pending, local };
  }, [posts]);

  // Algorithmic Sorting. Latest is strictly chronological; Trending is a
  // deterministic engagement + tag-affinity score with recency decay, matching
  // the server's scoring intent (see /api/posts).
    // The timeline is filtered once and sorted once. The two sorts are separate
  // memos so the minute tick behind relative timestamps only re-ranks the
  // "for you" order — the "latest" order does not depend on the clock at all.
  //
  // A row is shown as soon as it EXISTS (text is content). A row whose MEDIA
  // bytes are terminally missing is HIDDEN REVERSIBLY, never shown as an empty
  // card: it leaves the visible projection but stays mounted at zero size so
  // its own `onLoad` can promote it straight back. A retry wave or PEER_ONLINE
  // re-checks every hidden row. No label, spinner or bordered shell is invented.
  const hiddenCount = useMemo(() => countHidden(posts), [posts]);
  const [deadPosts, setDeadPosts] = useState<Set<string>>(() => new Set());
  const markMediaDead = useCallback((id: string) => {
    setDeadPosts((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  const clearMediaDead = useCallback((id: string) => {
    setDeadPosts((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);
  useEffect(() => {
    // A retry wave OR a peer coming online means bytes may have arrived: every
    // marked row gets another chance. ObjectImage re-resolves on the same
    // signal; a still-dead row marks itself again after its own bounded probe.
    const onRetry = () => setDeadPosts((prev) => (prev.size ? new Set() : prev));
    window.addEventListener(MEDIA_RETRY_EVENT, onRetry);
    window.addEventListener(PEER_ONLINE_EVENT, onRetry);
    return () => {
      window.removeEventListener(MEDIA_RETRY_EVENT, onRetry);
      window.removeEventListener(PEER_ONLINE_EVENT, onRetry);
    };
  }, []);
  const visiblePosts = useMemo(
    // Text-only posts have no media to miss; text is content and never hides.
    () => posts.filter((p) => !p.is_archived && isRenderable(p) && !isPostDeleted(p.id)),
    [posts],
  );
  /** Rows actually on screen: `visiblePosts` minus the dead single-media
   *  rows. The old count ignored isRenderable/isPostDeleted, so an
   *  archived/deleted-only list read 0 and claimed media was on its way;
   *  ignoring the multi-media exception would hide a working carousel. */
  const visiblePostCount = useMemo(
    () => visiblePosts.filter(
      (p) => !deadPosts.has(p.id) || (readPostContent(p).media?.length ?? 0) > 1,
    ).length,
    [visiblePosts, deadPosts],
  );

  // Hold the reader's place when rows arrive above them.
  //
  // The timeline is newest-first, so a post published while you are reading
  // is inserted at the very top, 4000px above your viewport. Chromium's
  // scroll anchoring is supposed to absorb that, but a row with
  // `content-visibility: auto` has no box while it is skipped, so the anchor
  // node can vanish and the page jumps by exactly the inserted height. Doing
  // the arithmetic here is deterministic and costs one layout read per
  // prepend.
  const listRef = useRef<HTMLDivElement | null>(null)
  const anchorRef = useRef<{ id?: string; top: number }>({ top: 0 })
  const firstPostId = visiblePosts[0]?.id
  useLayoutEffect(() => {
    const el = listRef.current
    const scroller = el?.closest<HTMLElement>('.mobile-app-scroll')
    if (!el || !scroller) return
    const top = el.getBoundingClientRect().top
    const prev = anchorRef.current
    if (prev.id && prev.id !== firstPostId && scroller.scrollTop > 0) {
      const inserted = top - prev.top
      // Only a prepend (content pushed DOWN) is compensated; a removal above
      // would otherwise scroll the reader backwards.
      if (inserted > 0) scroller.scrollTop += inserted
    }
    anchorRef.current = { id: firstPostId, top: el.getBoundingClientRect().top }
  }, [firstPostId])

  // The timestamp is parsed ONCE per post, not inside every comparator call.
  const latestPosts = useMemo(() => {
    const stamped = visiblePosts.map((p) => ({ p, t: Date.parse(p.created_at) || 0 }));
    stamped.sort((a, b) => b.t - a.t);
    return stamped.map((s) => s.p);
  }, [visiblePosts]);

  const rankedPosts = useMemo(() => {
    const stamped = visiblePosts.map((p) => ({ p, t: Date.parse(p.created_at) || 0 }));
    const score = (s: { p: FeedPost; t: number }): number => {
      const ageHours = Math.max(1, (now - s.t) / (1000 * 60 * 60));
      const likes = likeCounts[s.p.id] ?? s.p.like_count ?? 0;
      const comments = commentsMap[s.p.id]?.length || s.p.comment_count || 0;
      let tagScore = 0;
      if (s.p.tags) {
        s.p.tags.forEach((t) => { tagScore += tagAffinities[t.toLowerCase()] || 0; });
      }
      return (likes * 2 + comments * 3 + tagScore * 4) / Math.pow(ageHours, 0.6);
    };
    stamped.sort((a, b) => {
      const scoreA = score(a);
      const scoreB = score(b);
      if (scoreA !== scoreB) return scoreB - scoreA;
      return b.t - a.t;
    });
    return stamped.map((s) => s.p);
  }, [visiblePosts, likeCounts, commentsMap, tagAffinities, now]);

  const displayPosts = feedSort === 'latest' ? latestPosts : rankedPosts;

  /**
   * Render window (the "windowing the list" note on the scroll bench).
   *
   * A busy node can answer with hundreds of rows, and mounting ALL of them made
   * every frame cost a style/layout pass proportional to the list — measured on
   * the production build: 50 rows = 26 ms p50, 200 = 48 ms, 500 = 113 ms.
   *
   * The window only ever GROWS. Removing rows would reintroduce the exact bug
   * the scroll-anchor effect exists to fix (a row above the reader vanishing
   * shifts everything down), so this never shrinks during a session: the reader
   * scrolls, the window follows, and the page grows monotonically.
   *
   * Reset on a sort change only — a different order is a different timeline, and
   * keeping the old window would silently hide the top of it.
   */
  const WINDOW_STEP = 40;
  const [windowSize, setWindowSize] = useState(WINDOW_STEP);
  useEffect(() => {
    // A new order is a new timeline: start from the top again.
    setWindowSize(WINDOW_STEP);
  }, [feedSort]);

  // Grow the window as the reader approaches the bottom of what is MOUNTED
  // (not of the whole list): the sentinel sits right after the last rendered
  // row, so this fires exactly when the reader needs more.
  const sentinelRef2 = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef2.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        setWindowSize((n) => Math.min(n + WINDOW_STEP, displayPosts.length));
      },
      { rootMargin: '800px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [displayPosts.length]);

  const windowedPosts = useMemo(
    () => (windowSize >= displayPosts.length ? displayPosts : displayPosts.slice(0, windowSize)),
    [displayPosts, windowSize],
  );

  const followSuggestions = useMemo(
    () => displayPosts.length === 0
      ? suggestFollows(users ?? [], identity?.orbitId, myProfileTags, new Set(followingIds))
      : [],
    [displayPosts.length, users, identity?.orbitId, myProfileTags, followingIds],
  );

  // The empty state is four different situations, not one. Collapsing them made
  // a blind courier (no feed route) look like a genuinely quiet timeline, and a
  // failed read look like "nobody posted".
  //
  // A restored snapshot is the FIFTH: the rows on screen are this device's own
  // last read, not something the node just said. Saying so is the difference
  // between "cached" and "pretending to be live".
  const emptyCopy = useMemo<{ title: string; body: string; state: FeedbackTone }>(() => {
    // Posts exist but every media byte is missing: say that instead of
    // pretending the timeline is empty. Rows stay mounted at zero size and
    // promote themselves back the moment a peer brings the bytes. The count
    // is the visible rows (archived/deleted/non-renderable never counted).
    if (visiblePostCount === 0 && visiblePosts.length > 0) {
      return {
        state: 'loading',
        title: 'Waiting for media from peers',
        body: `${visiblePosts.length} post${visiblePosts.length === 1 ? '' : 's'} received — bytes not here yet.`,
      };
    }
    if (restoredFromCache && visiblePostCount > 0) {
      return {
        state: 'empty',
        title: 'Showing your last read.',
        body: 'The node has not answered yet — this is the timeline from this device.',
      };
    }
    switch (feedStatus) {
      case 'loading':
      case 'idle':
        return {
          state: 'loading',
          title: 'Loading the feed…',
          body: 'Reading the first page.',
        };
      case 'offline':
        return {
          state: 'error',
          title: 'This node hosts no feed.',
          body: 'Your uploads and posts received from peers still appear here.',
        };
      case 'error':
        return {
          state: 'error',
          title: 'Could not read the feed.',
          body: 'Retry, or keep reading what is already local.',
        };
      default:
        return {
          state: 'empty',
          title: 'No posts yet.',
          body: 'Upload a post, or join a node that has some.',
        };
    }
  }, [feedStatus, restoredFromCache, visiblePostCount, visiblePosts.length]);

  // First-like chime: session-local celebration when MY post crosses 0 -> 1
  // likes after mount. Pre-liked posts at mount are seeded into the baseline
  // ref so reloads don't re-celebrate old news. The chime is the whole
  // celebration: the old "First like" badge printed a label over the media.
  //
  // The crossing is read from the POST's own count, tracked here. It used to be
  // read from `likeCounts`, which lagged the post on purpose — but that same lag
  // is what froze a stale count on screen, and the display now follows the post.
  const firstLikedBaseline = useRef<Set<string> | null>(null)
  const lastPostedLikeCounts = useRef<Map<string, number>>(new Map())
  useEffect(() => {
    if (!identity?.orbitId) return
    if (firstLikedBaseline.current === null) {
      firstLikedBaseline.current = new Set(
        posts.filter((p) => p.author_id === identity.orbitId && (p.like_count ?? 0) > 0).map((p) => p.id),
      )
      for (const p of posts) lastPostedLikeCounts.current.set(p.id, p.like_count ?? 0)
      return
    }
    for (const p of posts) {
      if (p.author_id !== identity.orbitId) continue
      const prev = lastPostedLikeCounts.current.get(p.id)
      const next = p.like_count ?? 0
      lastPostedLikeCounts.current.set(p.id, next)
      if (prev === undefined) continue
      if (firstLikeCrossed(prev, next) && !firstLikedBaseline.current.has(p.id)) {
        firstLikedBaseline.current.add(p.id)
      }
    }
  }, [posts, identity?.orbitId])

  const toggleLike = useCallback((post: FeedPost) => {
    playPress(820);
    // Single-flight-per-post reconciliation (see utils/likeReconcile): the
    // persist runs exactly once per gesture outside any setState updater, a
    // generation per post discards stale resolutions, failures roll back,
    // and the feed GET cache is invalidated only on fresh success.
    likeGov.current!.toggle(
      post.id,
      !!likedPosts[post.id],
      likeCounts[post.id] ?? post.like_count ?? 0,
      {
        persist: onPersistLike ?? undefined,
        tags: post.tags,
        localOnly: post.is_sponsored,
        onOptimisticLike: (_id, tags) => boostTagAffinity(tags),
      },
    );
  }, [boostTagAffinity, onPersistLike, likedPosts, likeCounts]);

  const handleDoubleTap = (post: FeedPost) => {
    playWin();
    if (!likedPosts[post.id]) {
      toggleLike(post);
    }
    setDoubleTapAnimationId(post.id);
    setTimeout(() => {
      setDoubleTapAnimationId(null);
    }, 700);
  };

  /** One-click Vault save: verified bytes become ONE keepsake, visible in the
   *  Vault and the profile grid. A failed read-back records nothing. */
  const vaultSavedRef = useRef<Set<string>>(new Set());
  const [vaultSaved, setVaultSaved] = useState<Set<string>>(new Set());
  const savePostToVault = async (post: FeedPost) => {
    const url = post.url;
    if (!url || vaultSavedRef.current.has(url)) return;
    vaultSavedRef.current.add(url); // in-flight + done guard
    try {
      const { saveMediaAsKeepsake } = await import('../../services/keepsake');
      const res = await saveMediaAsKeepsake(url, {
        tags: post.tags ?? [],
        kind: post.mime_type?.startsWith('video/') ? 'video' : 'image',
      });
      if (res.ok) {
        setVaultSaved((prev) => new Set(prev).add(url));
        toast?.('Media saved to your Vault and Keepsakes — it opens even offline.', 'success');
      } else {
        vaultSavedRef.current.delete(url);
        toast?.('Could not save to the Vault: the media was unreachable.', 'error');
      }
    } catch {
      vaultSavedRef.current.delete(url);
      toast?.('Could not save to the Vault.', 'error');
    }
  };

  const toggleSave = (post: FeedPost) => {
    playPress(740);
    setSavedPosts((prev) => {
      const next = !prev[post.id];
      toast?.(next ? 'Post saved to your collection' : 'Removed from saved', 'info');
      if (next) boostTagAffinity(post.tags);
      if (!post.is_sponsored) onPersistSave?.(post.id, next);
      return { ...prev, [post.id]: next };
    });
  };

  const handleAddComment = (postId: string, textToAdd?: string, parentCommentId?: string | null) => {
    const text = (textToAdd || '').trim();
    if (!text) return;
    playMsgReceive();

    const post = posts.find((p) => p.id === postId);
    if (post) boostTagAffinity(post.tags);

    // Sponsored posts have no persist path, so a "Comment posted!" toast there
    // was claiming a write that never happened.
    if (post?.is_sponsored) {
      toast?.('Comments are closed on sponsored posts', 'info');
      return;
    }

    const draftId = `c_pending_${Date.now()}`;
    const draft: PostComment = {
      id: draftId,
      author_id: identity?.orbitId || 'me',
      author_name: 'You',
      author_avatar: profilePics[identity?.orbitId || ''],
      text,
      // A real timestamp, not the literal string "Just now" that then sat next
      // to server rows formatted as "2026-09-28 12:34:56".
      created_at: new Date().toISOString(),
      like_count: 0,
      ...(parentCommentId ? { parent_comment_id: parentCommentId } : {}),
      pending: true,
    };
    setCommentsMap((prev) => ({ ...prev, [postId]: [...(prev[postId] || []), draft] }));

    const dropDraft = (message: string) => {
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: (prev[postId] || []).filter((c) => c.id !== draftId),
      }));
      toast?.(message, 'error');
    };

    const persist = onPersistComment?.(postId, text, parentCommentId ?? null);
    if (!persist) {
      // No persist handler wired: nothing to confirm against, so keep the row
      // rather than silently deleting the user's comment.
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: (prev[postId] || []).map((c) => (c.id === draftId ? { ...c, pending: false } : c)),
      }));
      return;
    }
    void persist
      .then((serverComment) => {
        if (serverComment) {
          setCommentsMap((prev) => ({
            ...prev,
            [postId]: (prev[postId] || []).map((c) => (c.id === draftId ? { ...serverComment, pending: false } : c)),
          }));
        } else {
          // persistComment returns null on any failure; keeping the draft would
          // show a comment that does not exist on the server.
          dropDraft('Comment not saved — try again');
        }
      })
      .catch(() => dropDraft('Comment not saved — try again'));
  };

  // The server route is like-only and idempotent (INSERT OR IGNORE, no unlike
  // endpoint), so this does NOT pretend to toggle: an already-liked comment is
  // left alone, and the server's own count is what lands in state.
  const handleToggleCommentLike = (postId: string, commentId: string) => {
    const target = (commentsMap[postId] || []).find((c) => c.id === commentId);
    if (!target || target.pending) return;
    if (target.is_liked) {
      toast?.('Likes on comments cannot be undone', 'info');
      return;
    }
    if (!identity) return;
    playPress(850);
    void orbitFetch(`/api/posts/${postId}/comments/${commentId}/like`, { method: 'POST' }, identity)
      .then(async (res) => {
        if (!res.ok) throw new Error(`like failed: ${res.status}`);
        const data = await res.json().catch(() => null);
        setCommentsMap((prev) => ({
          ...prev,
          [postId]: (prev[postId] || []).map((c) =>
            c.id === commentId
              ? { ...c, is_liked: true, like_count: Number(data?.like_count ?? c.like_count + 1) }
              : c
          ),
        }));
      })
      .catch(() => toast?.('Could not like that comment', 'error'));
  };

  const handleCopyLink = (post: FeedPost) => {
    playPress(800);
    // Awaited so the toast reflects the real outcome instead of firing before
    // the write is known to have landed.
    void copyText(postShareUrl(post.id)).then((ok) => {
      toast?.(ok ? 'Post link copied to clipboard!' : 'Could not copy the link', ok ? 'success' : 'error');
    });
    setOptionsPost(null);
  };

  // One comment view for both surfaces. A peer comment carries a minted
  // `User_<hex>` label; only the TRUSTED name class (signed profile.update and
  // the node directory) may replace it — a self-declared DM label is chat-only
  // and never becomes a comment author here. Read at render time — the
  // directory has no React subscription, exactly as in the chat surfaces.
  const commentsFor = useCallback((postId: string) => {
    const withLiveNames = (list: PostComment[]) => list.map((c) => {
      if (identity?.orbitId && c.author_id === identity.orbitId) return c;
      const name = signedNameFor(c.author_id);
      return name && !isDefaultPeerName(name) && name.trim().toLowerCase() !== 'player'
        ? { ...c, author_name: name } : c;
    });
    return mergeCommentRows(
      withLiveNames(commentsMap[postId] || []),
      withLiveNames(peerComments.get(postId) || []),
    );
  }, [commentsMap, peerComments, identity?.orbitId]);

  // Instagram-style card preview: fetch the newest comments for visible posts
  // that carry a count, without waiting for the post to be opened. Bounded
  // batch per pass; a post already loaded is never requested again.
  useEffect(() => {
    if (!identity) return;
    const pending = posts
      .filter((p) => (p.comment_count ?? 0) > 0 && !commentsLoadedRef.current.has(p.id))
      .slice(0, 12);
    if (pending.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const post of pending) {
        if (cancelled) return;
        commentsLoadedRef.current.add(post.id);
        try {
          const res = await orbitFetch(`/api/posts/${post.id}/comments`, {}, identity);
          if (!res.ok) continue;
          const list = await res.json();
          if (cancelled || !Array.isArray(list)) continue;
          setCommentsMap((prev) => ({ ...prev, [post.id]: list }));
        } catch {
          /* preview is best-effort; opening the post retries nothing extra */
        }
      }
    })();
    return () => { cancelled = true; };
  }, [posts, identity]);

  // Fetch the comments for the post that is open — lightbox (profile grids,
  // Etapa B) or inline expansion. Keyed on the post that is actually open.
  //
  // This used to be keyed on `activeCommentsPostId`, which was only ever
  // initialised to null and reset to null — nothing in the app ever assigned a
  // post id to it. So the fetch could not run, `CommentsModal` was unreachable,
  // and the lightbox (the ONLY comment surface a user can reach) rendered an
  // always-empty list. Keyed on the post that is actually open instead.
  const lightboxPostId = expandedPostId;
  useEffect(() => {
    if (!lightboxPostId || !identity) return;
    if (commentsLoadedRef.current.has(lightboxPostId)) return;
    let cancelled = false;
    setCommentsLoadingId(lightboxPostId);
    orbitFetch(`/api/posts/${lightboxPostId}/comments`, {}, identity)
      .then(async (res) => {
        if (!res.ok) return;
        const list = await res.json();
        if (cancelled || !Array.isArray(list)) return;
        setCommentsMap((prev) => ({ ...prev, [lightboxPostId]: list }));
      })
      .catch(() => {})
      .finally(() => {
        if (cancelled) return;
        // Marked loaded even on failure: a post with no accessible comments must
        // not be re-requested on every open, and the empty state is the truth.
        commentsLoadedRef.current.add(lightboxPostId);
        setCommentsLoadingId(null);
      });
    return () => { cancelled = true; };
  }, [lightboxPostId, identity]);

  return (
    <div className={classes('w-full flex flex-col font-sans select-none pb-12', COLOR.fg)}>
      {/* Feed Top Header — sort tabs, grid 1-5, search. Notifications live in
          the single header centre, so this bar carries no bell. */}
      <FeedHeader
        onRefresh={onForceRefresh ? () => { onForceRefresh(); } : undefined}
        onOpenSearch={() => setShowExploreSearch(true)}
        onPingAttention={onPingAttention}
        sortTabs={
          <div className={classes('flex items-center', GAP[1], TYPE.body)}>
            {(['latest', 'trending'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => { playPress(720); onFeedSortChange?.(mode); }}
                className={classes(
                  'inline-flex min-h-11 items-center px-3 py-1.5 cursor-pointer transition duration-150 active:scale-(--scale-press-sm)',
                  RADIUS.chip, WEIGHT.medium,
                  feedSort === mode
                    ? classes(COLOR.glassW12, COLOR.fg, SHADOW.xs, 'border', COLOR.edge)
                    : classes(COLOR.muted, COLOR.hoverFg),
                )}
              >
                {FEED_SORT_LABELS[mode]}
              </button>
            ))}
          </div>
        }
        layoutToggle={
          <div
            role="group"
            aria-label="Feed layout"
            className={classes('flex items-center p-0.5', RADIUS.chip, COLOR.glassW5, 'border', COLOR.edge)}
          >
            {(['list', 'grid'] as const).map((layout) => (
              <button
                key={layout}
                type="button"
                onClick={() => { playPress(720); onFeedLayoutChange?.(layout); }}
                aria-pressed={feedLayout === layout}
                title={layout === 'list' ? 'Timeline' : 'Grid'}
                aria-label={layout === 'list' ? 'Timeline layout' : 'Grid layout'}
                className={classes(
                  'flex min-h-11 min-w-11 items-center justify-center p-1.5 cursor-pointer', RADIUS.chip, TRANSITION.micro,
                  feedLayout === layout
                    ? classes(COLOR.glassW20, COLOR.fg)
                    : classes(COLOR.muted, COLOR.hoverFg),
                )}
              >
                {layout === 'list' ? <Rows3 className={ICON.md} /> : <LayoutGrid className={ICON.md} />}
              </button>
            ))}
          </div>
        }
      />

      {/* Selective status pills: only empty/conflict states, never a
          healthy timeline (see FeedStatusPills). */}
      <FeedStatusPills />

      {/* Dev-only census: rows dropped for having no content at all. It is
          the honest way to see that the predicate, not the network, is
          what emptied the timeline. */}
      {import.meta.env.DEV && hiddenCount > 0 && (
        <div className={classes(PADDING_X[3], 'sm:px-6 pt-1', TYPE.caption, COLOR.faint)} data-testid="feed-hidden-count">
          {hiddenCount} hidden: no content
        </div>
      )}

      {/* Background work is announced, never painted. A strip here used to
          appear and vanish with every fetch, shifting the whole timeline under
          the reader. The per-post sync badge still discloses local-only posts
          visually; this live region adds no row and no label flash. */}
      <div className="sr-only" aria-live="polite">
        {syncCounts.pending > 0
          ? `Syncing ${syncCounts.pending} post${syncCounts.pending === 1 ? '' : 's'} to the network.`
          : syncCounts.local > 0
            ? `${syncCounts.local} post${syncCounts.local === 1 ? '' : 's'} saved on this device — they upload when the network is back.`
            : ''}
      </div>

      {/* Stories Tray Carousel — below the header */}
      <div className={classes('bg-transparent border-b py-3', PADDING_X[1], COLOR.edge)}>
        <GMatchStories
          stories={stories}
          loading={storiesLoading}
          currentUserId={identity?.orbitId || ''}
          identity={identity}
          activeUserId={activeStoryUserId}
          onCloseActiveUser={onActiveStoryClose || (() => {})}
          onAddStory={onAddStory || (() => setShowCameraModal(true))}
          profilePics={profilePics}
          onStartPm={onStartPm}
        />
      </div>

      {/* Feed Content Column (Posts) */}
      <div className="w-full flex flex-col px-2 sm:px-4 py-2 space-y-3">
        {/* Feed Posts List with Sharp Square Images */}
                  <div
                    ref={listRef}
                    className={feedLayout === 'grid' ? 'mt-3' : 'mt-3 mx-auto w-full max-w-[600px]'}
                    data-feed-layout={feedLayout}
                  >
           {feedLayout === 'grid' ? (
             <FeedGrid
               posts={visiblePosts}
               identity={identity}
               profilePics={profilePics}
               likedPosts={likedPosts}
               likeCounts={likeCounts}
               onToggleLike={toggleLike}
               onOpen={toggleExpand}
               onSaveToVault={vaultBridge() ? (p) => void savePostToVault(p) : undefined}
               vaultSaved={vaultSaved}
             />
           ) : (
             <>
           {windowedPosts.map((post, _idx) => {
            const isLiked = !!likedPosts[post.id];
            const isSaved = !!savedPosts[post.id];
             const currentLikes = likeCounts[post.id] ?? post.like_count ?? 0;
             // The preview only names OTHER people; while I am the only liker
             // (or the summary would read "Liked by me") the bare count shows.
             const likersPreview = isLiked
               ? post.likers?.filter((l) => l.user_id !== identity?.orbitId)
               : post.likers;
             const likedByLabel = formatLikedBy(likersPreview, currentLikes);

            // Node rows and peer operations live in two places; the thread
            // is the union, deduped by id (a node row wins: it carries the
            // display name and the avatar).
            const postComments = commentsFor(post.id);
            // Server truth for the count; the local map is only warm once the
            // post has been opened (inline expansion or lightbox).
            const postCommentCount = Math.max(post.comment_count ?? 0, postComments.length);
            const authorHasStory = storyOwners.has(post.author_id);
            // ONE post model for every branch below: a post is text plus
            // optional media. Text-only never enters a media panel or the
            // no-preview hide; image posts keep exactly the same media path.
            const content = readPostContent(post);
            const media = displayMedia(post, content);
            const textOnly = !media;
            const mediaUrl = media?.url || '';
            const isObjectMedia = OBJECT_URL_RE.test(mediaUrl) || !mediaUrl || isBareContentRef(mediaUrl);
            const isVideo = videoCache(post);
           const isNewPost = animatedPostIds.has(post.id);
            // A single-media post whose bytes are gone is a zero-height mount,
            // not a text card: hide byline/words/actions until a retry fills it.
            const mediaDead = !textOnly && deadPosts.has(post.id);
           const multiMedia = content.media && content.media.length > 1 ? content.media : null;
            const currentIdx = multiMedia ? Math.min(Math.max(0, mediaIdx[post.id] || 0), multiMedia.length - 1) : 0;
            // The inline copy yields while the centred overlay owns the post; no
            // side sheet. Close the overlay (X, backdrop or Esc) to come back.
            const expanded = expandedPostId === post.id;
            // A dead mark belongs to the whole post id, but one dead carousel
            // item must not erase its working siblings or the navigation. Only
            // a single-media post with nothing left to navigate to collapses,
            // and never while the post is expanded (a deep link must show it).
            const collapseDead = mediaDead && !expanded && !multiMedia;

            return post.is_sponsored ? (
              <article
                key={post.id}
                className={`bg-retro-panel border border-edge rounded-lg overflow-hidden flex flex-col shadow-xs mb-3 break-inside-avoid ${isNewPost ? 'animate-orbit-feed-in' : ''}`}
              >
                {/* Sponsored Banner */}
                <div className={`bg-retro-bg px-4 py-2 flex items-center gap-2 ${TYPE.body} text-retro-muted border-b border-edge`}>
                  <Sparkles className="w-3.5 h-3.5 text-retro-fg" />
                  <span>Sponsored</span>
                  <span className="ml-auto text-retro-muted">
                    {GAME_AD_TEMPLATES.find((t) => t.mode === post.game_mode)?.gameName || 'gMatch Arcade'}
                  </span>
                </div>

                {/* Ad Visual */}
                <div
                  className={`relative w-full aspect-[4/5] max-h-[min(420px,60vh)] bg-gradient-to-br ${GAME_AD_TEMPLATES.find((t) => t.mode === post.game_mode)?.gradient || 'from-zinc-800 to-zinc-900'} flex flex-col items-center justify-center text-retro-fg overflow-hidden`}
                >
                  {(() => {
                    const AdIcon = (post.game_mode && AD_ICON_MAP[post.game_mode]) || Gamepad2;
                    return (
                      <>
                        <AdIcon className="w-16 h-16 opacity-30 absolute -bottom-4 -right-4 pointer-events-none" />
                        <div className="text-center p-6 space-y-3 z-10">
                          <h3 className={`${TYPE.display} font-black tracking-tight`}>{post.caption}</h3>
                          {post.players_playing && (
                            <p className={`${TYPE.body} text-retro-body font-mono`}>
                              <Zap className="inline w-3 h-3" /> {formatCount(post.players_playing)} online
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              playPress(850);
                              // Single router prop for game ads (restored after
                              // the vercel-style refactor dropped these handlers).
                              onOpenGameAd?.(post.game_mode || 'duel');
                            }}
                            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-retro-accent text-retro-accent-text font-bold ${TYPE.body} uppercase tracking-wider hover:bg-retro-accent-hover transition-colors active:scale-(--scale-press) shadow-lg`}
                          >
                            <span>{post.cta_label || 'Play Now'}</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </article>
            ) : (
              <article
                key={post.id}
                data-post-id={post.id}
                onContextMenu={(e) => { e.preventDefault(); openPostMenu(post, { x: e.clientX, y: e.clientY }) }}
                className={classes(
                  'cv-row relative flex flex-col break-inside-avoid overflow-hidden',
                  // A single-media row whose bytes are gone leaves the layout
                  // entirely — no empty bordered bar. It stays mounted so its
                  // own onLoad (or a retry wave) can fill the very same tile.
                  collapseDead
                    ? 'absolute invisible w-0 h-0 mb-0 p-0 border-0 bg-transparent overflow-hidden pointer-events-none'
                    : expanded
                      ? 'h-0 mb-0 p-0 border-0 bg-transparent'
                      : classes('mb-3', COLOR.surfaceRaised, 'border', COLOR.edge, RADIUS.control),
                  isNewPost ? 'animate-orbit-feed-in' : '',
                )}
              >
                {!expanded && (<>
                {/* IMAGE POST: media FIRST (media → author → caption →
                    actions). A text-only post takes the separate card branch
                    below — no media panel, no placeholder, never hidden. */}

                {/* Media — only when the post actually carries bytes. */}
                {textOnly ? null : (() => {
                  const activeItem = multiMedia ? multiMedia[currentIdx] : null;
                  const activeUrl = activeItem ? activeItem.url : mediaUrl;
                  const activeMime = activeItem ? activeItem.mimeType : media?.mimeType;
                  const isCurrentVideo = isVideoPost(activeMime, activeUrl, siblingMimesFor(post));

                  return (
                    <div className="group/post relative w-full bg-surface-canvas flex items-center justify-center overflow-hidden rounded-none max-h-[min(480px,60vh)]">
                      {/* The expand surface is the MEDIA ONLY: the author
                          overlay below is a sibling, so its controls can never
                          bubble into "expand the post". */}
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label="Expand post"
                        className={`w-full ${isCurrentVideo ? '' : 'cursor-pointer'}`}
                        onClick={() => {
                          if (!isCurrentVideo) {
                            toggleExpand(post);
                          }
                        }}
                        onKeyDown={(e) => {
                          if ((e.key === 'Enter' || e.key === ' ') && !isCurrentVideo) {
                            e.preventDefault();
                            toggleExpand(post);
                          }
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          handleDoubleTap(post);
                        }}
                      >
                      {multiMedia ? (() => {
                        const item = multiMedia[currentIdx];
                        const url = item.url;
                        const mime = item.mimeType;
                        const isObj = url.includes('/api/objects/') || url.startsWith('vault://') || !url || url.startsWith('magnet:') || url.startsWith('urn:sha256:') || url.startsWith('p2p-') || isBareContentRef(url);
                        const isVid = isVideoPost(mime, url, siblingMimesFor(post));
                        return (
                          <>
                            {isObj ? (
                              <ObjectImage
                                objectId={item.id}
                                contentUrl={url}
                                contentHash={isBareContentRef(url) ? url.toLowerCase() : post.content_hash}
                                identity={identity}
                                mimeType={mime}
                                className="w-full h-auto max-h-(--max-h-dialog-fit) object-contain rounded-none"
                                videoClassName="w-full max-h-(--max-h-dialog-fit) object-contain rounded-none"
                                controls={true}
                                alwaysShowControls={true}
                                autoPlay={false}
                                muted={true}
                                loop={true}
                                hideUnavailable
                                onMediaUnavailable={() => markMediaDead(post.id)}
                                onLoad={() => clearMediaDead(post.id)}
                                onExpand={() => toggleExpand(post)}
                                onDoubleTapLike={() => handleDoubleTap(post)}
                              />
                            ) : isVid ? (
                              <NativeVideoPlayer
                                natural
                                src={url}
                                videoClassName="w-full max-h-(--max-h-dialog-fit) object-contain rounded-none"
                                controls={true}
                                alwaysShowControls={true}
                                autoPlay={false}
                                muted={true}
                                loop={true}
                                onExpand={() => toggleExpand(post)}
                                onDoubleTapLike={() => handleDoubleTap(post)}
                              />
                            ) : (
                              <CachedImg
                                src={url}
                                alt={content.text || 'Post image'}
                                className="w-full h-auto max-h-(--max-h-dialog-fit) object-contain rounded-none"
                                loading="lazy"
                              />
                            )}
                          </>
                        );
                      })() : post.localPreviewUrl ? (
                        // Own fresh post: session blob URL renders instantly
                        // with zero fetch while server/swarm catch up.
                        isVideo ? (
                          <NativeVideoPlayer
                                natural
                                src={post.localPreviewUrl}
                            videoClassName="w-full max-h-(--max-h-dialog-fit) object-contain rounded-none"
                            controls={true}
                            alwaysShowControls={true}
                            autoPlay={false}
                            muted={true}
                            loop={true}
                            onExpand={() => toggleExpand(post)}
                            onDoubleTapLike={() => handleDoubleTap(post)}
                          />
                        ) : (
                          <img
                            src={post.localPreviewUrl}
                            alt={content.text || 'Post image'}
                            className="w-full h-auto max-h-(--max-h-dialog-fit) object-contain rounded-none"
                            draggable={false}
                          />
                        )
                      ) : isObjectMedia ? (
                        <ObjectImage
                          objectId={media?.id || post.id}
                          contentUrl={mediaUrl}
                          contentHash={isBareContentRef(mediaUrl) ? mediaUrl.toLowerCase() : post.content_hash}
                          identity={identity}
                          mimeType={media?.mimeType}
                          className="w-full h-auto max-h-(--max-h-dialog-fit) object-contain rounded-none"
                          videoClassName="w-full max-h-(--max-h-dialog-fit) object-contain rounded-none"
                          controls={true}
                          alwaysShowControls={true}
                          autoPlay={false}
                          muted={true}
                          loop={true}
                          hideUnavailable
                          onMediaUnavailable={() => markMediaDead(post.id)}
                          onLoad={() => clearMediaDead(post.id)}
                          onExpand={() => toggleExpand(post)}
                          onDoubleTapLike={() => handleDoubleTap(post)}
                          />
                      ) : isVideo ? (
                        <NativeVideoPlayer
                                natural
                                src={mediaUrl}
                          videoClassName="w-full max-h-(--max-h-dialog-fit) object-contain rounded-none"
                          controls={true}
                          alwaysShowControls={true}
                          autoPlay={false}
                          muted={true}
                          loop={true}
                          onExpand={() => toggleExpand(post)}
                          onDoubleTapLike={() => handleDoubleTap(post)}
                        />
                      ) : (
                        <CachedImg
                          src={mediaUrl}
                          alt={content.text || 'Post image'}
                          className="w-full h-auto max-h-(--max-h-dialog-fit) object-contain rounded-none"
                          loading="lazy"
                        />
                      )}
                      </div>

                      {/* Carousel controls + counter for multi-image posts */}
                      {multiMedia && multiMedia.length > 1 && (
                        <>
                          <button
                            type="button"
                            aria-label="Previous image"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMediaIdx((prev) => ({ ...prev, [post.id]: (currentIdx - 1 + multiMedia.length) % multiMedia.length }));
                            }}
                            className="absolute left-2 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-black/45 backdrop-blur-sm text-retro-fg flex items-center justify-center hover:bg-black/70 transition-colors cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label="Next image"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMediaIdx((prev) => ({ ...prev, [post.id]: (currentIdx + 1) % multiMedia.length }));
                            }}
                            className="absolute right-2 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-black/45 backdrop-blur-sm text-retro-fg flex items-center justify-center hover:bg-black/70 transition-colors cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                          <div className={`absolute top-2.5 right-2.5 z-10 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-xs ${TYPE.caption} font-medium text-retro-fg/90`}>
                            {currentIdx + 1}/{multiMedia.length}
                          </div>
                        </>
                      )}

                      {/* Double Tap Heart Pop Animation */}
                      {doubleTapAnimationId === post.id && (
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20 animate-orbit-pop">
                          <Heart className="w-20 h-20 text-retro-fg fill-white opacity-90" />
                        </div>
                      )}
                    </div>
                  );
                })()}

                {!collapseDead && (<>
                {textOnly ? (
                  /* TEXT POST — a clean card: author, words, actions. There is
                     no media panel, no placeholder and no media probe; the row
                     is never hidden, because the words ARE the content. */
                  <div
                    data-testid="post-author-overlay"
                    className={`flex gap-3 px-3 sm:px-4 pt-3`}
                    onContextMenu={(e) => onUserContext?.(e, post.author_id, post.author_name)}
                  >
                    {renderAuthorAvatar(post, authorHasStory)}
                    <div className="min-w-0 flex-1">
                      {post.is_reposted && (
                        <div className={`flex items-center gap-1.5 pb-1 ${TYPE.body} text-retro-muted`}>
                          <Repeat className="w-3.5 h-3.5 text-retro-fg" />
                          <span>Reposted by <strong className="text-retro-fg font-medium">@{post.reposted_by || 'Peer'}</strong></span>
                        </div>
                      )}
                      {renderAuthorLine(post)}
                      <PostBody text={content.text} className="pt-2 pb-1" />
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Repost attribution (kept with the author block, under the media). */}
                    {post.is_reposted && (
                      <div className={`flex items-center gap-1.5 px-3 pt-2.5 ${TYPE.body} text-retro-muted`}>
                        <Repeat className="w-3.5 h-3.5 text-retro-fg" />
                        <span>Reposted by <strong className="text-retro-fg font-medium">@{post.reposted_by || 'Peer'}</strong></span>
                      </div>
                    )}

                    {/* Author row: avatar, name, handle, time — under the media. */}
                    <div
                      data-testid="post-author-overlay"
                      className={`flex items-center gap-3 px-3 pt-3 pb-2`}
                      onContextMenu={(e) => onUserContext?.(e, post.author_id, post.author_name)}
                    >
                      {renderAuthorAvatar(post, authorHasStory)}
                      {renderAuthorLine(post)}
                    </div>

                    {/* Written body — under the author line. */}
                    {content.text ? (
                      <p className={`px-3 pt-1 pb-2 ${TYPE.body} leading-snug text-retro-body whitespace-pre-wrap break-words`}>
                        <Linkify text={content.text} />
                      </p>
                    ) : null}
                  </>
                )}

                {/* Action row: no fill, no separator — it sits directly under
                    the media so the whole tile reads as one object. */}
                <div className={`px-3 sm:px-4 pt-2.5 pb-3 flex flex-col gap-2`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => toggleLike(post)}
                        aria-label="Like post"
                        aria-pressed={isLiked}
                        className="flex min-h-11 min-w-11 items-center justify-center p-1.5 rounded-md hover:bg-glass-w10 cursor-pointer transition-transform duration-150 active:scale-(--scale-press)"
                      >
                        <Heart
                          className={`w-4 h-4 transition-colors stroke-[1.75] ${isLiked ? 'text-danger-fg fill-danger' : 'text-retro-muted hover:text-retro-fg'
                            }`}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleExpand(post)}
                        aria-label="Comment"
                        className="flex min-h-11 min-w-11 items-center justify-center p-1.5 rounded-md text-retro-muted hover:text-retro-fg hover:bg-glass-w10 cursor-pointer transition-transform duration-150 active:scale-(--scale-press)"
                      >
                        <MessageCircle className="w-4 h-4 stroke-[1.75]" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setSharingPost(post)}
                        aria-label="Share post"
                        className="flex min-h-11 min-w-11 items-center justify-center p-1.5 rounded-md text-retro-muted hover:text-retro-fg hover:bg-glass-w10 cursor-pointer transition-transform duration-150 active:scale-(--scale-press)"
                      >
                        <Send className="w-4 h-4 stroke-[1.75]" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => toggleSave(post)}
                      aria-label="Save post"
                      className="flex min-h-11 min-w-11 items-center justify-center p-1.5 rounded-md hover:bg-glass-w10 cursor-pointer transition-transform duration-150 active:scale-(--scale-press)"
                    >
                      <Bookmark
                        className={`w-4 h-4 transition-colors stroke-[1.75] ${isSaved ? 'text-retro-fg fill-retro-fg' : 'text-retro-muted hover:text-retro-fg'
                          }`}
                      />
                    </button>

                    {/* Save media bytes to the local Vault (desktop only):
                        one click, no modal, deduped by the vault's content
                        hash. Hidden in browser dev where the bridge is absent
                        — it would never be functional there. */}
                    {vaultBridge() && media && (
                      <button
                        type="button"
                        onClick={() => void savePostToVault(post)}
                        aria-label="Save to Vault"
                        title="Save the media to your Vault (offline copy)"
                        className="flex min-h-11 min-w-11 items-center justify-center p-1.5 rounded-md hover:bg-glass-w10 cursor-pointer transition-transform duration-150 active:scale-(--scale-press)"
                      >
                        <FolderPlus
                          className={`w-4 h-4 stroke-[1.75] transition-colors ${vaultSaved.has(post.url) ? 'text-success-fg' : 'text-retro-muted hover:text-retro-fg'}`}
                        />
                      </button>
                    )}

                    {/* The one menu: right-click and this button both open the
                        SAME portaled PostContextMenu via openPostMenu. */}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); openPostMenu(post, pointFromRect(e.currentTarget)); }}
                      aria-label="Post options"
                      title="Post options"
                      className="flex min-h-11 min-w-11 items-center justify-center p-1.5 rounded-md text-retro-muted hover:text-retro-fg hover:bg-glass-w10 cursor-pointer transition-transform duration-150 active:scale-(--scale-press)"
                    >
                      <MoreHorizontal className="w-4 h-4 stroke-[1.75]" />
                    </button>
                    </div>
                  </div>

                  {/* Likes: named likers when the row carries them, otherwise the
                      bare count. Zero is not shown as a datum. */}
                  {(likedByLabel || currentLikes > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        playPress(700);
                        setLikersModalPostId(post.id);
                      }}
                      className={`text-left ${TYPE.body} text-retro-muted hover:text-retro-fg hover:underline cursor-pointer w-fit transition-colors`}
                      aria-label="View who liked this post"
                    >
                      {likedByLabel || `${formatCount(currentLikes)} ${currentLikes === 1 ? 'like' : 'likes'}`}
                    </button>
                  )}

                  {(
                  <>
                  {/* Tag Badges */}
                  {post.tags && post.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-0.5">
                      {post.tags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => boostTagAffinity([t])}
                          className={`${TYPE.caption} font-mono px-1 py-px rounded bg-glass-w12 text-retro-body hover:text-retro-fg cursor-pointer transition-colors`}
                        >
                          #{t.replace(/^#/, '')}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Comments Trigger & Recent Preview.
                      The count comes from post.comment_count (server truth),
                      NOT from the local map: the map only fills once the
                      lightbox has been opened, so gating on it made every post
                      read "Add a comment..." even with a dozen replies. */}
                  {postCommentCount > 0 ? (
                    <div className="space-y-1 mt-0.5">
                      <button
                        type="button"
                        onClick={() => toggleExpand(post)}
                        className={`text-left ${TYPE.body} text-retro-muted hover:text-retro-fg cursor-pointer font-medium block`}
                      >
                        View all {postCommentCount} comment{postCommentCount === 1 ? '' : 's'}
                      </button>

                      {/* Snippet: only once we've actually loaded the list. */}
                      {postComments.length > 0 && (
                        <div className={`${TYPE.body} text-retro-fg flex items-center justify-between`}>
                          <div className="truncate">
                            <strong className="font-semibold text-retro-fg mr-1.5">{postComments[postComments.length - 1].author_name}</strong>
                            <span className="text-retro-muted"><Linkify text={postComments[postComments.length - 1].text} /></span>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : null}
                  </>
                  )}
                </div>
                </>)}
                </>)}
              </article>
            );
          })}
             </>
           )}

          {/* Sem nenhuma linha visível a timeline é o card de estado, não
              uma página em branco de artigos zerados; as linhas mortas
              continuam montadas para a promoção na volta dos bytes. */}
          {(displayPosts.length === 0 || (visiblePostCount === 0 && visiblePosts.length > 0)) && (
            <FeedbackState
              state={emptyCopy.state}
              size="lg"
              className={classes('border my-4 max-w-md mx-auto', COLOR.edge, RADIUS.control)}
              title={emptyCopy.title}
              description={emptyCopy.body}
              action={
                <>
                  <div className={classes('flex flex-col items-center', GAP[3])}>
                    {onForceRefresh && (
                      <button
                        type="button"
                        onClick={() => { playPress(800); onForceRefresh(); }}
                        className={classes(
                          'px-4 py-2 cursor-pointer transition duration-150 active:scale-(--scale-press-sm)',
                          'inline-flex items-center border',
                          GAP[1.5], RADIUS.chip, TYPE.body, WEIGHT.semibold,
                          COLOR.edge, COLOR.body, COLOR.hoverFg, COLOR.hoverW10,
                        )}
                      >
                        <RefreshCw className={classes(ICON.md, 'stroke-[2]')} />
                        <span>Reload feed</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenPostCreator) onOpenPostCreator();
                        else setShowCustomPostCreator(true);
                      }}
                      className={classes(
                        'create-action px-4 py-2 cursor-pointer transition duration-150 active:scale-(--scale-press-sm)',
                        'inline-flex items-center',
                        GAP[1.5], RADIUS.chip, TYPE.body, WEIGHT.semibold, SHADOW.xs,
                      )}
                    >
                      <PlusSquare className={classes(ICON.md, 'stroke-[2]')} />
                      <span>Upload your first post</span>
                    </button>
                  </div>
                  {followSuggestions.length > 0 && (
                    <div className={classes('pt-2 border-t', COLOR.edge)}>
                      <p className={classes(TYPE.caption, 'uppercase tracking-wider', COLOR.muted, 'mb-2')}>Or follow someone</p>
                      <div className="flex items-center justify-center gap-3">
                        {followSuggestions.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => { void onFollowSuggestion?.(s.id); }}
                            className={classes('flex flex-col items-center cursor-pointer group', GAP[1])}
                            aria-label={`Follow ${s.display_name || s.id}`}
                          >
                            <span className={classes(
                              'relative w-10 h-10 overflow-hidden border flex items-center justify-center',
                              RADIUS.pill, COLOR.edge, TYPE.body, COLOR.fg, COLOR.glassW5,
                            )}>
                              <Avatar id={s.id} size={40} imageUrl={profilePics?.[s.id]} fill={true} />
                            </span>
                            <span className={classes(TYPE.caption, COLOR.muted, 'truncate max-w-[72px]', COLOR.hoverFg)}>{s.display_name}</span>
                            <span className={classes(TYPE.caption, COLOR.fg, 'border px-1.5 py-0.5', COLOR.edge, RADIUS.chip, COLOR.hoverW10)}>Follow</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              }
            />
          )}

          {/* Render-window sentinel: grows the mounted slice as the reader
              approaches the bottom of what is rendered. Kept separate from the
              load-more sentinel below because it must exist even when the node
              has already given us everything (hasMore === false) — the list is
              local then, and only the WINDOW is what hides the rest. */}
          {windowSize < displayPosts.length && (
            <div ref={sentinelRef2} className="h-px w-full" aria-hidden="true" />
          )}
          {displayPosts.length > 0 && hasMore !== false && (
            // The box is always the same height: a label swapping in here used
            // to move the page under the reader on every background page fetch.
            <div ref={sentinelRef} className="py-6 flex flex-col items-center justify-center gap-2">
              <div className="h-6 w-full" aria-live="polite">
                {(internalLoadingMore || isLoadingMore) && <span className="sr-only">Loading more posts</span>}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ─── MODAL 1: Share Post to DMs or Groups (portaled: immune to ancestor filters) ─── */}
      {sharingPost && createPortal(
        <SharePostModal
          post={sharingPost}
          onClose={() => setSharingPost(null)}
          followingIds={followingIds}
          profilePics={profilePics}
          userNames={Object.fromEntries(users.map((u) => [u.id, u.display_name || '']))}
          identity={identity}
          toast={toast}
          groups={shareGroups}
          onSendDm={onSendDm}
        />,
        document.body,
      )}

      {/* ─── Post context menu (right-click replaces the three-dots) ─── */}
      {optionsPost && createPortal(
        <PostContextMenu
          post={optionsPost}
          x={optionsAt.x}
          y={optionsAt.y}
          onClose={() => setOptionsPost(null)}
          identityOrbitId={identity?.orbitId}
          isLiked={!!likedPosts[optionsPost.id]}
          isSaved={!!savedPosts[optionsPost.id]}
          onToggleLike={toggleLike}
          onToggleSave={toggleSave}
          onSaveToVault={vaultBridge() && optionsPost.url ? (p) => void savePostToVault(p) : undefined}
          onRepost={onRepostPost}
          onShare={(p) => setSharingPost(p)}
          onCopyLink={handleCopyLink}
          onEdit={onEditPost}
          onArchive={onArchivePost}
          onDelete={(id) => onDeletePost?.(id)}
          onReport={(p) => setReportingPost(p)}
        />,
        document.body,
      )}

      {/* ─── Expanded post: one centred overlay, the page hijacked by the post.
          `expandedPostId` is still the only state; the card merely hides its
          inline copy while this is open, so deep links, comment fetch and
          notification targeting keep working unchanged. ─── */}
      {expandedPost && createPortal(
        <div
          data-testid="expanded-post-overlay"
          className={RECIPE.modalOverlay}
          // Below plain dialogs: Share/Likers/Edit/zoom must sit above the post.
          style={{ zIndex: 'calc(var(--z-modal) - 1)' }}
          onClick={closeExpanded}
          data-layer={expandedLayer.zIndex}
        >
          <div
            ref={expandedPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Post"
            tabIndex={-1}
            className={classes(
              CHROME.overlayPanel, MOTION.keyframe.pop,
              LAYOUT.center, DIALOG_WIDTH.lg, 'w-full',
              // Two columns need room; keep the token at small widths so the
              // existing contract and tests hold, widen only from md up.
              'md:max-w-[min(1120px,calc(100vw-2rem))]',
              'max-h-full overflow-y-auto overscroll-contain styled-scrollbar',
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <ProfileExpandedPost
              post={expandedPost}
              columns
              onClose={closeExpanded}
              identity={identity}
              profilePics={profilePics}
              isLiked={!!likedPosts[expandedPost.id]}
              isSaved={!!savedPosts[expandedPost.id]}
              likeCount={likeCounts[expandedPost.id] ?? expandedPost.like_count ?? 0}
              comments={commentsFor(expandedPost.id)}
              commentsLoading={commentsLoadingId === expandedPost.id}
              focusCommentId={focusCommentId}
              onToggleLike={toggleLike}
              onToggleSave={toggleSave}
              onAddComment={handleAddComment}
              onToggleCommentLike={handleToggleCommentLike}
              onReportComment={onReportComment}
              onOpenShare={(p) => setSharingPost(p)}
              onOptionsClick={(p, pos) => openPostMenu(p, pos)}
              onOpenLikers={(id) => setLikersModalPostId(id)}
              onAvatarClick={handleAvatarClick}
              onSelectUser={handleAvatarClick}
              onSaveToVault={(p) => void savePostToVault(p)}
            />
          </div>
        </div>,
        document.body,
      )}

      {/* ─── MODAL 4: Report Post Category Selection (portaled) ─── */}
      {reportingPost && createPortal(
        <ReportPostModal
          post={reportingPost}
          onClose={() => setReportingPost(null)}
          onReport={onPersistReport}
          toast={toast}
        />,
        document.body,
      )}

      {/* The expanded post is a centred overlay above; comments live there. */}

      {/* ─── MODAL 5b: Likers Modal ─── */}
      {likersModalPostId && (
        <PostLikersModal
          postId={likersModalPostId}
          isOpen={!!likersModalPostId}
          onClose={() => setLikersModalPostId(null)}
          identity={identity}
          profilePics={profilePics}
          onSelectUser={(userId) => {
            setLikersModalPostId(null);
            handleAvatarClick(userId);
          }}
          toast={toast}
        />
      )}

      {/* ─── MODAL 6: Live Camera Snapshot Modal (portaled) ─── */}
      {createPortal(
      <LiveCameraModal
        isOpen={showCameraModal}
        onClose={() => setShowCameraModal(false)}
        onCapture={async (dataUrl) => {
          const res = await cropCameraShot(dataUrl, { aspect: '4:5', title: 'Crop post image' });
          if (!res) return;
          setPostCreatorMedia((prev) => (prev.length < 5 ? [...prev, res.dataUrl] : prev));
          setShowCustomPostCreator(true);
        }}
        toast={toast}
      />,
      document.body,
      )}

      {/* ─── MODAL 6b: Explore / Search (portaled) ─── */}
      {createPortal(
      <ExploreSearchModal
        isOpen={showExploreSearch}
        onClose={() => setShowExploreSearch(false)}
        identity={identity}
        users={users}
        posts={posts}
        profilePics={profilePics}
        onSelectUser={(userId) => {
          setShowExploreSearch(false);
          onSelectUser?.(userId);
        }}
        onOpenPost={(post) => {
          setShowExploreSearch(false);
          openInline(post, true);
        }}
        onStartPm={onStartPm}
        toast={toast}
      />,
      document.body,
      )}

      {/* ─── MODAL 7: Multi-Media Post Creator with Mandatory Tags (portaled) ─── */}
      {createPortal(
      <PostCreatorModal
        isOpen={showCustomPostCreator}
        onClose={() => setShowCustomPostCreator(false)}
        media={postCreatorMedia}
        setMedia={setPostCreatorMedia}
        caption={postCreatorCaption}
        setCaption={setPostCreatorCaption}
        tags={postCreatorTags}
        setTags={setPostCreatorTags}
        onOpenCamera={() => setShowCameraModal(true)}
        onPublish={onPublishPost}
        toast={toast}
      />,
      document.body,
      )}
      {cameraCropper}
    </div>
  );
}

/** Memoized: the feed is a pure function of its props. App re-renders on its
 *  own clock (idle tick, presence, roster), and rebuilding 500 cards because a
 *  counter moved is the difference between a 60fps list and a 1fps one. The
 *  props (useCallback/useMemo upstream) are the only reason to render. The cast
 *  only restores the signature `memo` cannot infer from a destructured
 *  parameter with defaults; the props contract is unchanged. */
export const GMatchFeed = memo(GMatchFeedImpl) as typeof GMatchFeedImpl
