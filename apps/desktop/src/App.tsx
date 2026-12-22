
import { usePagination } from "./hooks/usePagination";
import { useCardForge } from "./hooks/useCardForge";
import { useBatchDownload } from "./hooks/useBatchDownload";
import { useStories } from "./hooks/useStories";
import { useIdentity } from "./hooks/useIdentity";
import { getSecureItem, setSecureItem } from './utils/secure-storage'
import { useSettings } from "./hooks/useSettings";
import { useIdle } from "./hooks/useIdle";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { getApiBaseUrl, orbitFetch, invalidateCache, subscribeApiBase, clearNonLoopbackServerCookie, type OrbitIdentityLike } from "./utils/api";
import { resetClientSocialCaches } from "./utils/clientCacheReset";
import { loadSeen, saveSeen } from "./utils/scopedSeen";
import { useAppChat } from "./hooks/useAppChat";
import type { NotificationTarget } from "./utils/notifications";
import { OrbitPeer, pollOffers } from "./utils/webrtc";
import { saveObject, getAllObjects, deleteObject } from "./utils/storage";
import type { SendPanelHandle } from "./components/SendPanel";
import { PageSkeleton } from "./components/Skeleton";
import { useToast } from "./components/Toast";
import { useConfirm } from "./components/ConfirmDialog";
import { usePlaytime, useCoffeeGate } from "./hooks/usePlaytime";
import { ErrorBoundary } from "./components/ErrorBoundary";
import type { SettingsOpenTarget } from './components/settings/GMatchSettingsModal';
import { ImageViewer } from "./components/ImageViewer";
import { IdleOverlay } from "./components/IdleOverlay";
import { useP2P, retryPeerTransport, isCrossNodePeer } from "./hooks/useP2P";
import { useFeedController } from './features/feed/useFeedController';
import { markBootReady } from './bootStatus';
import { warmStoreData } from './services/storePrefetch';
import type { ChatMessage } from "./hooks/useP2P";
import { mergeMyCards, filterToActiveDeck, galleryItemVisible, type CanonicalCard } from "./utils/cardCollection";
import { outboxStatesByGroup } from "./services/postOutbox";
import { buildMirrorRow } from "./utils/galleryMirror";
import { collectConfigBundle, applyConfigBundle, applyStashFromBundle, parseConfigBundle, configDownloadFilename, bundleToString } from "./utils/configBackup";
import { runMigrations } from "./utils/migration";
import { useGame as useIdleGame, syncIdleSaveSlotToIdentity } from "./game/store";
import { mapLimit } from "./services/booru";
import { vaultPin, vaultHttpUrl } from "./services/vault";
import { devFetchable } from "./services/imageCache";
import { hashForNavigation, hashForView, resolveInitialView, viewFromHash } from "./utils/routing";
import { useGlobalOverlayEscape } from "./hooks/useGlobalOverlayEscape";
import { playPress } from "./utils/sounds";
import { useLobby } from "./hooks/useLobby";
import { UserProfileModal, profilePostsForAuthor } from "./components/UserProfileModal";
import { EditPostModal } from "./components/feed/EditPostModal";
import { SendCardModal } from "./components/cards/SendCardModal";
import { MIN_GAME_CARDS, generateFallbackName, type User, type OrbitObject } from "@orbit/shared";
import { applyCanonicalCard } from "./game/galleryMapping";
import { areItemsStructurallyEqual, areUsersStructurallyEqual, areAnnouncementsStructurallyEqual } from "./utils/compare";
import { OnboardingFlow } from "./firstRun/OnboardingFlow";
import { isOnboardingComplete, readOnboardingState } from "./firstRun/onboardingState";
import { DEFAULT_FEED_SORT, isFeedSort, type FeedSort } from "./components/feed/feedSort";
import { GMatchFeed, type FeedPost } from "./components/feed/GMatchFeed";
import { AnnouncementBanner } from "./components/feed/AnnouncementBanner";
import { findUserById } from "./utils/userLookup";
import { resolveObjectRefId } from "./utils/objectRef";
import { reconcilePublishedPost } from "./utils/feedPublish";
import { useStableCallback } from "./hooks/useStableCallback";
import { mergeFollowing, usePeerFollows } from "./hooks/usePeerFollows";
import { PEER_ONLINE_EVENT } from "./utils/p2pSwarm";
import { readCachedFeed, writeCachedFeed } from "./features/feed/feedSnapshotCache";
import { tombstonePost, readDeletedPostIds } from "./utils/deletedPosts";
import { localHeldMediaUrl } from "./utils/localMedia";
import { GMatchDMs } from "./components/chat/GMatchDMs";
import { toChatPeer, type ChatPeer } from "./components/chat/chatPeer";
import { AttachmentUploadModal } from "./components/AttachmentUploadModal";
import { ProfileView } from "./components/views/ProfileView";
import { DmMinimizedView } from "./components/views/MessagesView";
import { MessagesRail } from "./components/chat/MessagesRail";
import { WatchPartyView } from "./components/watchparty/WatchPartyView";
import { setWatchDisplayName, useWatchParty, restoreRememberedParties } from "./hooks/watchPartyStore";
import { GameView } from "./components/views/GameView";
import { AgeGateModal } from "./components/auth/AgeGateModal";
import { MediaqSetupModal } from "./components/mediaq/MediaqSetupModal";
import { deleteOutcomeForStatus } from "./utils/deleteOutcome";
import { useMediaqSetup } from "./components/mediaq/useMediaqSetup";
import { saveUserProfile, deriveProfileTags } from "./utils/profile";
import { GamesView } from "./components/views/GamesView";
import { getStoredActiveDeckId, type Deck } from "./components/games/DeckBuilder";
import { type MainViewType, type ActiveHackSession } from "./components/home/CommandIsland";
import { CommandIsland } from "./components/home/CommandIsland";
import { ThemeDrawer } from "./components/theme/ThemeDrawer";
import { NativeHeaderBar } from "./components/home/NativeHeaderBar";
import { NotificationSidebar } from "./components/notifications/NotificationSidebar";
import { RoomsPreview } from "./components/chat/RoomsPreview";
import { ServersView } from "./components/servers/ServersView";
import { WorldSwitchOverlay, type WorldSwitchTarget } from "./components/servers/WorldSwitchOverlay";
import { rollbackLastClientSwitch } from "./utils/server-switch";
import { useActiveWorld } from "./hooks/useActiveWorld";
import { PCDominationView } from "./components/views/PCDominationView";
import { DominationEffects } from "./components/domination/DominationEffects";
import type { ActiveHackDebuff } from "@orbit/shared";
import { ChevronRight, X } from "lucide-react";
import { ChatCircleText } from "@phosphor-icons/react";
import { WallpaperBackground } from "./components/WallpaperBackground";
import { ContextOverlay, ReportModal, type ContextMenuState } from "./components/ContextOverlay";
import { isMediaVideo, resolveMediaUrl } from "./utils/media";
import { prefetchObject, isRequestableObjectId, MEDIA_RETRY_EVENT } from "./hooks/useObjectImage";
import { GlobalModals } from "./components/GlobalModals";

import { GalleryTabView } from "./components/views/GalleryTabView";
import { CreateCardModal } from "./components/CreateCardModal";
import { CardDetailView } from "./components/CardDetailView";
import GridWorkspace from "./components/grid/GridWorkspace";
const AdminApp = lazy(() => import("./admin/AdminApp"));
import { isNodeOwner } from "./admin/nodeOwner";
import { StoreView } from "./components/views/StoreView";
import { logger } from './utils/logger';
import { useNotifications } from './hooks/useNotifications';
import { useServerHeartbeat } from './hooks/useServerHeartbeat';
import { usePresencePoll } from './hooks/usePresencePoll';
import { ingestSnapshot } from './game/presenceStore';
import { hasStatefulRoutes } from './utils/nodeCapabilities';
import { usePendingJoinVerify } from './hooks/usePendingJoinVerify';
import { usePendingServerHost } from './hooks/usePendingServerHost';
import { dataUrlToBlob, localObjectBlobUrl } from "./utils/mediaData";
import { mergeGalleryRows } from './features/gallery/galleryMerge';
import { mediaUrlToCachedFile } from "./utils/cacheMedia";
import { fresherPresence } from './utils/presence';
import { nameRoster as nameRosterFromDirectory, nameFor, rememberNames } from './game/nameDirectory';
import { UNKNOWN_NAME } from './utils/displayName';

const MAX_GALLERY_ITEMS_IN_MEMORY = 80;
// Story tray warm-up: how many leading stories to prefetch, and how many of
// those signed fetches may be in flight at once. Kept small on purpose — the
// tray is browsed by tapping the first ring, not by scrolling 200 items.
const STORY_PREFETCH_COUNT = 8;
const STORY_PREFETCH_CONCURRENCY = 3;
const MAX_PROFILE_PICS_IN_MEMORY = 120;

const desktopChatOnLoad = () => false;

/**
 * The shell viewer has two pieces of state (the open item and an optional
 * one-shot spectate/post array). They are cleared in ONE place so a stale
 * single-item array can never be reused by a later, unrelated open.
 */
export function clearViewerState(
  setExpandedItemId: (id: string | null) => void,
  setSpectateViewerItems: (items: OrbitObject[] | null) => void,
): void {
  setExpandedItemId(null);
  setSpectateViewerItems(null);
}

/**
 * A spectate array is only valid while it still addresses the open item. A
 * close site that forgot to clear it (or a deep link / auto-open that moved to
 * another id) must fall through to the full library, not show an old picture.
 */
export function viewerItemsFor<T extends { id: string }>(
  expandedItemId: string | null,
  spectateViewerItems: T[] | null,
  allViewerItems: T[],
): T[] {
  return expandedItemId != null && spectateViewerItems?.some((i) => i.id === expandedItemId)
    ? spectateViewerItems
    : allViewerItems;
}

/**
 * One bounded background reconcile wave (peer online / foreground / interval).
 * The retry dispatch lives in `finally`: a failed dynamic import or a throwing
 * pending-transfer resume must never skip the re-resolution of tiles whose
 * seeder just came online. Every trigger shares the same ~15s throttle and the
 * same hidden-tab skip — the signed presence beacon still goes out from
 * `sendHeartbeat`, so going invisible never means going offline.
 */
export function createBackgroundReconcile(deps: {
  identity: OrbitIdentityLike
  now: () => number
  hidden: () => boolean
  dispatchRetry: () => void
  refreshFeed: () => void
  loadCards: () => void
  throttleMs?: number
}): () => void {
  let last = -Infinity
  return () => {
    if (deps.hidden()) return
    const now = deps.now()
    if (now - last < (deps.throttleMs ?? 15_000)) return
    last = now
    void (async () => {
      try {
        const { autoReplicateOwnPosts } = await import('./services/socialPostImport')
        const { sharedSocialOperationLog } = await import('./services/socialOperationLog')
        const { flushPostOutbox, rearmMissingReplicated } = await import('./services/postOutbox')
        await autoReplicateOwnPosts(deps.identity, sharedSocialOperationLog(), {
          flushOutbox: async () => {
            await rearmMissingReplicated(deps.identity).catch(() => { })
            const summary = await flushPostOutbox(deps.identity).catch(() => null)
            if (summary && (summary.registered > 0 || summary.replicated > 0)) invalidateCache('/api/posts')
          },
          refreshFeed: () => { deps.refreshFeed(); deps.loadCards() },
        })
        // A resumed transfer is only useful if the tiles that gave up earlier
        // get one more honest look at the bytes.
        const { resumePendingTransfers } = await import('./utils/pendingTransfers')
        await resumePendingTransfers((id, hash) =>
          import('./utils/p2pSwarm').then(({ requestSwarmObject }) =>
            requestSwarmObject(id, 5000, { expectedHash: hash ?? undefined }))).catch(() => { })
      } finally {
        deps.dispatchRetry()
      }
    })().catch(() => { })
  }
}

/** Per-identity seen stamps (see utils/scopedSeen — the `:<orbitId>` suffix). */
const DM_SEEN_KEY = 'gmatch_dm_seen_v1';
const ROOM_SEEN_KEY = 'gmatch_room_seen_v1';
/** The self pfp and pfp cache are per identity: a global key let a second
 *  account inherit the first one's picture. The current orbit id is set on
 *  identity change; the key helpers read it so call sites never touch identity
 *  (which is narrowed to `never` in some closures). */
let currentOrbitId: string | null = null;
const LEGACY_PFP = 'orbit_pfp_url';
const LEGACY_PFPS = 'goonmatch_pfps';
const pfpUrlKey = () => (currentOrbitId ? `orbit_pfp_url:${currentOrbitId}` : LEGACY_PFP);
const pfpsKey = () => (currentOrbitId ? `goonmatch_pfps:${currentOrbitId}` : LEGACY_PFPS);
/** Which conversation to restore on boot (also identity-scoped). */

/**
 * Normalize one feed row: a multi-image post carries its images in `media`,
 * and the timeline needs them as `mediaUrls`.
 *
 * HOISTED ON PURPOSE. This used to be an inline arrow in the
 * `useFeedController(...)` call below, so it was a NEW function identity on
 * every render — and it is a dependency of the controller's projection memo.
 * The timeline was therefore re-projected on every render, `feedPosts` got a
 * new identity on every render, and App's profile effect (which depends on
 * `feedPosts`) re-ran, cleared a state array and re-rendered: an infinite
 * render loop that burned ~3 CPU cores at idle. A module-level function has
 * one identity forever, so the projection only recomputes when the DATA
 * changes.
 */
function normalizeFeedPost(p: FeedPost): FeedPost {
  const media = (p as any).media
  if (Array.isArray(media) && media.length > 1) {
    return { ...p, mediaUrls: media.map((m: any) => m.url).filter(Boolean) }
  }
  return p
}

export default function Home() {
  // One read of the active world, so every per-world store namespace is seeded
  // before any child effect reads it. Identity stays global.
  useActiveWorld();

  useEffect(() => {
    runMigrations();
  }, []);

  // Stale-API fix (all surfaces): drop a loopback API override pointing at a
  // DEAD sidecar — a stale `gmatch.api.url` would otherwise hammer dead
  // 127.0.0.1:8790 forever in the browser tab and Electron alike (the anon
  // tab, with no persisted key, was the only surface that still worked).
  // API_BASE is computed at import time, so clear + reload once when stale.
  // A healthy opt-in local sidecar (GMATCH_LOCAL_API=1) keeps its override.
  // A stored non-loopback node gets the same treatment when its /api/health
  // does not answer: a dead address is not a world, and the fallback is the
  // node on this machine (never a hosted host).
  useEffect(() => {
    let dead = false;
    // One-shot purge of feed/peer caches only. nameDirectory loads its map at
    // import time, so reuse the reload path below to hydrate the new maps.
    if (resetClientSocialCaches()) {
      window.location.reload();
      return;
    }
    void (async () => {
      try {
        // A HOST launch must use THIS machine's node. A stored non-loopback
        // `gmatch.api.url` (or onboarding marker) is a leftover client pointer
        // from an older run — it can still answer /api/health (a retired host
        // does), so reachability cannot decide. Provenance does: in host mode the
        // data base is this node, so drop the remote pointer and let API_BASE
        // fall through to the local sidecar (`http://127.0.0.1:8790`). A client
        // launch (`mode === 'client'`) keeps its pointer untouched.
        const st = await window.gmatch?.serverState?.().catch(() => null)
        const hosting = !st || st.mode === 'host'
        const isLoopback = (v: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(v)
        let purged = false
        if (hosting) {
          for (const key of ['gmatch.api.url', 'gmatch.onboarding.serverUrl']) {
            const v = localStorage.getItem(key)
            if (v && /^https?:\/\//i.test(v) && !isLoopback(v)) {
              localStorage.removeItem(key)
              purged = true
            }
          }
          // The dev proxy reads this cookie for /api. Dropping only the
          // localStorage override left a host-mode page dialing the old
          // client world through the cookie with no visible pointer anywhere.
          if (clearNonLoopbackServerCookie()) purged = true
        }
        // A retired directory host (the old fly.dev API) is never a valid base.
        for (const key of ['gmatch.central.url']) {
          const v = localStorage.getItem(key)
          if (v && /fly\.dev/i.test(v)) {
            localStorage.removeItem(key)
            purged = true
          }
        }
        // Stale snapshots were read from the retired host; drop them so the
        // timeline re-reads from this node instead of replaying dead rows.
        if (purged) {
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i)
            if (k?.startsWith('gmatch.feed.snapshot.v1:')) localStorage.removeItem(k)
          }
          if (!dead) window.location.reload()
          return
        }
        if (dead) return;
        const {
          clearDeadLoopbackApiBase,
          clearUnreachableApiBase,
          getApiBaseUrl,
          purgeCourierApiState,
        } = await import('./utils/api');
        if (dead) return;
        // Older builds auto-joined the central courier, which is a directory
        // node: it cannot serve lobby/feed/users at all. Purge that state and
        // reload once so API_BASE (computed at import) picks up the real node.
        if (purgeCourierApiState()) {
          if (!dead) window.location.reload();
          return;
        }
        if (await clearDeadLoopbackApiBase()) {
          if (!dead && /127\.0\.0\.1|localhost/.test(getApiBaseUrl())) window.location.reload();
          return;
        }
        if (await clearUnreachableApiBase()) {
          if (!dead) window.location.reload();
        }
      } catch { /* browser dev: no bridge */ }
    })();
    return () => { dead = true; };
  }, []);

  const { identity, isLoaded, createIdentity, exportIdentity, loginWithExportedId, clearIdentity } = useIdentity();
  const [myProfile, setMyProfile] = useState<{ displayName: string; tags: string[]; isAdmin: boolean; pfpUrl: string; bio?: string; website?: string }>(() => {
    if (typeof window === 'undefined') return { displayName: '', tags: [] as string[], isAdmin: false, pfpUrl: '', bio: '', website: '' }
    try {
      const localName = localStorage.getItem('orbit_display_name') || ''
      const localTags = JSON.parse(localStorage.getItem('orbit_tags') || '[]')
      // Read through the secure mirror first (DPAPI mode), falling back to
      // plaintext localStorage for pre-migration installs / browser dev.
      const localPfp = getSecureItem(pfpUrlKey()) || localStorage.getItem(pfpUrlKey()) || ''
      return {
        displayName: localName,
        tags: Array.isArray(localTags) ? localTags : [],
        isAdmin: false,
        pfpUrl: localPfp,
        bio: localStorage.getItem('orbit_bio') || '',
        website: localStorage.getItem('orbit_website') || '',
      }
    } catch {
      return { displayName: '', tags: [] as string[], isAdmin: false, pfpUrl: '', bio: '', website: '' }
    }
  });
  // Idle game loop (merged from gmatch App): load save, tick economy, autosave.
  // Wall-clock dt so a throttled/hidden window accrues honestly in one catch-up
  // tick instead of silently losing seconds to Chromium timer clamping.
  useEffect(() => {
    useIdleGame.getState().load();
    let lastBeat = Date.now()
    const beat = () => {
      const now = Date.now()
      const dt = now - lastBeat
      lastBeat = now
      if (document.hidden && dt < 60_000) return
      useIdleGame.getState().tick(Math.min(dt, 8 * 3600_000))
    }
    const t = setInterval(beat, 1000);
    const onVis = () => {
      if (!document.hidden) {
        beat()
      }
    }
    document.addEventListener('visibilitychange', onVis)
    const save = () => useIdleGame.getState().save();
    const ts = setInterval(save, 10_000);
    window.addEventListener('beforeunload', save);
    return () => {
      clearInterval(t);
      clearInterval(ts);
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('beforeunload', save);
    };
  }, []);
  // The idle save slot is identity-scoped (`gmatch.save.v1:<orbitId>`). Without
  // this, logging in mid-session kept the pre-login run in memory and the next
  // autosave silently wrote it into (or out of) another wallet's slot, which
  // read as "my keepsakes are gone". Re-key once the stored identity is known.
  useEffect(() => {
    if (!isLoaded) return;
    syncIdleSaveSlotToIdentity();
  }, [isLoaded, identity?.orbitId]);
  const { peers, roster, p2pItems, sendP2PItem, sendChatMessage, chatMessages, isWsConnected } = useP2P(identity);
  const { settings, update: updateSettings } = useSettings();
  useEffect(() => { setWatchDisplayName(myProfile.displayName || '') }, [myProfile.displayName]);
  // Watch-party rooms persist server-side (an emptied room is never deleted),
  // but the client's room list is a module singleton: without this a reload or
  // an app restart forgot every room, and a PRIVATE room you had left was
  // unreachable because the public listing omits private rooms. Re-join what
  // this device remembers, once per identity.
  useEffect(() => {
    if (!identity) return;
    void restoreRememberedParties(identity);
  }, [identity]);
  // Watch tab: the card is bounded by default; only an explicit browser
  // fullscreen on the player recesses the island and removes the bottom inset.
  const watchRoomOpen = useWatchParty().parties.length > 0;
  const [watchExplicitFullscreen, setWatchExplicitFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setWatchExplicitFullscreen(Boolean(
      document.fullscreenElement?.classList?.contains('watch-party-slot'),
    ));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const [users, setUsers] = useState<User[]>([]);

  // Name roster shared by every chat surface. /api/users is a CAPPED page, so
  // anyone outside it has no entry — which is exactly why each lane used to
  // render "Unknown User". Sealed DMs and rooms now carry the name in the
  // message, and this is the fallback for the lanes that do not (server PM,
  // groups, lobby) plus for threads written before the change.
  // The durable name directory, overlaid with the fresh /api/users page.
  // The page is authoritative but capped (100 rows, 24h-stale-filtered), so
  // anyone outside it used to have NO name and the UI invented one. Names we
  // have learned elsewhere — a sealed DM, a group roster, an earlier session —
  // fill those gaps instead, which is what makes a name "permanent".
  const nameRoster = useMemo(() => {
    const merged = nameRosterFromDirectory()
    for (const u of users) {
      if (u.id) merged.set(u.id, u)
    }
    return merged
  }, [users]);

  // Persist whatever the directory tells us, so a name learned once survives a
  // restart and a later query that does not happen to return that row.
  useEffect(() => {
    if (users.length > 0) rememberNames(users as never);
  }, [users]);

  // Panel opacity preference drives the glass chrome through a CSS variable.
  useEffect(() => {
    const alpha = Math.min(1, Math.max(0.35, settings.panelOpacity ?? 0.75));
    document.documentElement.style.setProperty('--panel-alpha', String(alpha));
  }, [settings.panelOpacity]);

  // Glass blur preference (Settings → Glass blur): 0 disables backdrop blur.
  useEffect(() => {
    const b = Math.min(1, Math.max(0, settings.glassBlur ?? 0.7));
    document.documentElement.style.setProperty('--glass-blur', String(b));
  }, [settings.glassBlur]);

  // Animated chrome toggle (paused by default — see globals.css perf gate).
  useEffect(() => {
    if (settings.animatedChrome) document.documentElement.setAttribute('data-motion', 'on');
    else document.documentElement.removeAttribute('data-motion');
  }, [settings.animatedChrome]);


  const lobby = useLobby({ identity, settings });
  const notifications = useNotifications(lobby.state);

  // Wrapped lobby functions that request notification permission on user gesture
  const toggleAutoQueue = useCallback(async (enabled: boolean) => {
    if (enabled) {
      await notifications.requestNotificationPermission();
    }
    return lobby.toggleAutoQueue(enabled);
  }, [lobby, notifications]);

  const sendInvite = useCallback(async (userId: string) => {
    await notifications.requestNotificationPermission();
    // A duel invite is minted on THIS node's DB. A peer visible only through
    // presence lives on another node and has no row here, so the server would
    // 409 "not online right now" and contradict the roster badge. Cross-node
    // duels ride the sealed-DM wager instead (commit/reveal over the mesh +
    // mailbox, works across nodes with no shared server): open that DM with
    // the stake picker ready — that IS the invite.
    if (isCrossNodePeer(userId, getApiBaseUrl())) {
      window.dispatchEvent(new CustomEvent('gmatch:open-duel-dm', { detail: { peerId: userId } }));
      return { ok: true };
    }
    return lobby.sendInvite(userId);
  }, [lobby, notifications]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [items, setItems] = useState<OrbitObject[]>([]);
  const [canonicalCards, setCanonicalCards] = useState<CanonicalCard[]>([]);
  const [sendCardTarget, setSendCardTarget] = useState<{ id: string; name: string } | null>(null);
  const [itemsLoading, setItemsLoading] = useState(true);
  // A committed world switch raises this: the loading screen stays up until the
  // new node answers health, then the app remounts into the new dataset.
  const [worldSwitch, setWorldSwitch] = useState<WorldSwitchTarget | null>(null);
  const [mainView, setMainView] = useState<MainViewType>(() => {
    if (typeof window === 'undefined') return 'servers'
    // Direct URL > last-visited persisted view > feed (see routing).
    return resolveInitialView(
      window.location.hash,
      localStorage.getItem('orbit_main_view'),
    )
  });
   const [showCreatePostModal, setShowCreatePostModal] = useState(false);
   const [notifOpen, setNotifOpen] = useState(false);
   const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [createPostInitialData, setCreatePostInitialData] = useState<{
    mediaList?: Array<{ id: string; previewUrl: string; isExternalUrl?: boolean; file?: File; kind?: 'video' | 'image'; mimeType?: string }>;
    tags?: string;
    caption?: string;
  } | null>(null);

  const openCreatePostWithMedia = useCallback((media: { url: string; tags?: string[]; name?: string; kind?: 'video' | 'image'; mimeType?: string }) => {
    setCreatePostInitialData({
      mediaList: [{
        id: 'repost_' + Math.random().toString(36).substring(2, 9),
        previewUrl: media.url,
        isExternalUrl: /^https?:\/\//i.test(media.url),
        kind: media.kind,
        mimeType: media.mimeType,
      }],
      tags: Array.isArray(media.tags) ? media.tags.slice(0, 5).join(' ') : '',
      caption: media.name ? `Repost: ${media.name}` : '',
    });
    setShowCreatePostModal(true);
  }, []);

  useEffect(() => {
    if (mainView === 'create') {
      setShowCreatePostModal(true);
      setMainView('feed');
    }
  }, [mainView]);
  const [dmMinimized, setDmMinimized] = useState(false);
  const [chatOpen, setChatOpen] = useState(() => desktopChatOnLoad());
  // Unified rooms chat: the active sealed room (dock preview + full page both
  // drive this), plus a per-room last-opened stamp for the unread cue.
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null)
  const [roomSeen, setRoomSeen] = useState<Record<string, number>>(() => loadSeen(ROOM_SEEN_KEY, null))
  // Courier DM threads: per-peer last-opened stamp for the unread cue.
  // (Server /api/pm unread endpoints are dead by directive — sealed local
  // DMs can only be counted client-side, same as rooms above.)
  //
  // Scoped per identity: the shared unscoped key let a second account inherit
  // the first account's read watermarks (its threads showed as already-read)
  // and reopen the other account's conversation. Legacy values migrate once.
  const [dmSeen, setDmSeen] = useState<Record<string, number>>(() => loadSeen(DM_SEEN_KEY, null))
  const seenScope = identity?.orbitId ?? null
  const seenScopeRef = useRef<string | null>(null)
  useEffect(() => {
    seenScopeRef.current = seenScope
    setDmSeen(loadSeen(DM_SEEN_KEY, seenScope))
    setRoomSeen(loadSeen(ROOM_SEEN_KEY, seenScope))
  }, [seenScope])
  const stampDmSeen = useCallback((peerId: string) => {
    setDmSeen((prev) => {
      const next = { ...prev, [peerId]: Date.now() };
      saveSeen(DM_SEEN_KEY, seenScopeRef.current, next)
      return next;
    });
  }, [])
  const [gamesSubTab, setGamesSubTab] = useState<'duel' | 'babecock' | 'ranks' | 'idle'>(() => {
    if (typeof window !== 'undefined' && viewFromHash(window.location.hash) === 'games') return 'duel'
    return 'idle'
  });
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const toggleModule = (key: string) => setCollapsedModules((prev) => ({ ...prev, [key]: !prev[key] }));
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [galleryFilter, setGalleryFilter] = useState<'all' | 'received' | 'sent' | 'starred'>(() => {
    if (typeof window === 'undefined') return 'all'
    const saved = localStorage.getItem('orbit_gallery_filter') as string | null
    const allowed: string[] = ['all', 'received', 'sent', 'starred']
    return saved && allowed.includes(saved) ? (saved as 'all' | 'received' | 'sent' | 'starred') : 'all'
  });

  const [activeHack, setActiveHack] = useState<ActiveHackSession | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('orbit_active_hack');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed.expiresAt > Date.now()) return parsed;
      return null;
    } catch {
      return null;
    }
  });

  const [cardSearch, setCardSearch] = useState('');
  const [cardTypeFilter, setCardTypeFilter] = useState<'all' | 'image' | 'video'>('all');

  useEffect(() => {
    if (!identity) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasSavedKey = localStorage.getItem('orbit_key_saved') === 'true';
      if (!hasSavedKey) {
        e.preventDefault();
        e.returnValue = 'Please remember to save or download your secret key before quitting so you do not lose account access!';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [identity]);

  useEffect(() => {
    try { localStorage.setItem('orbit_main_view', mainView) } catch { }
  }, [mainView]);

  useEffect(() => {
    try { localStorage.setItem('orbit_gallery_filter', galleryFilter) } catch { }
  }, [galleryFilter]);
  const [forwardedStashFile, setForwardedStashFile] = useState<File | null>(null)
  const [selectedGalleryIds, setSelectedGalleryIds] = useState<Set<string>>(new Set());
  const [attachmentModal, setAttachmentModal] = useState<{
    isOpen: boolean
    target: 'pm' | 'group' | 'lobby'
    peerId?: string
    groupId?: string
    replyToId?: string
    /** Pre-seeded from a chat paste: a copied image, or a pasted image link. */
    initialFiles?: File[]
    initialUrl?: string
  } | null>(null)
  const [groupPickerOpen, setGroupPickerOpen] = useState(false)
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null)
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [spectateViewerItems, setSpectateViewerItems] = useState<OrbitObject[] | null>(null);
  // ONE owner for closing the root viewer. Every close path (including the
  // ones owned by extracted views) routes through here, so the next open
  // cannot inherit the previous post's one-item array.
  const closeViewer = useCallback(
    () => clearViewerState(setExpandedItemId, setSpectateViewerItems),
    [],
  );
  // Views receive this instead of the raw setter: a `null` from any of them
  // is a close, never just "hide the current item".
  const setViewerItem = useCallback((id: string | null) => {
    if (id === null) closeViewer();
    else setExpandedItemId(id);
  }, [closeViewer]);
  // Clicking a post opens the fullscreen ImageViewer with JUST that post (not
  // the whole vault), named from the post's author.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string; authorName?: string; url?: string; contentHash?: string | null }>).detail;
      if (!d?.id) return;
      setSpectateViewerItems([{
        id: d.id,
        owner_id: '',
        content_url: d.url || '',
        display_name: d.authorName || '',
        size_bytes: 0,
        mime_type: '',
        created_at: '',
        // A peer-replicated post has no node row: the fullscreen viewer must
        // resolve its bytes by CONTENT (like the grid tile), or the signed
        // /api/objects fetch 404s and the picture reads "unavailable".
        content_hash: d.contentHash || null,
      } as OrbitObject]);
      setExpandedItemId(d.id);
    };
    window.addEventListener('gmatch-open-image', onOpen);
    return () => window.removeEventListener('gmatch-open-image', onOpen);
  }, []);
  const [storyViewerUserId, setStoryViewerUserId] = useState<string | null>(null);
  const [viewerMessage, setViewerMessage] = useState<ChatMessage | null>(null);
  const [friendsIds, setFriendsIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try {
      const raw = localStorage.getItem('goonmatch-friends')
      return raw ? JSON.parse(raw) : []
    } catch { return [] }
  })
  const syncedTagsRef = useRef<string[] | null>(null)
  const previousCountRef = useRef<number>(0)
  const mainScrollRef = useRef<HTMLDivElement>(null)
  const usersRef = useRef(users)
  const notifiedIdsRef = useRef(new Set<string>())
  const usersRequestRef = useRef(0)
  /** loadUsers is declared ~1100 lines below the first caller (toggleFollowUser),
   *  so early callers reach it through this ref instead of re-creating the
   *  callback with loadUsers in its dependency list. */
  const loadUsersRef = useRef<(() => void) | null>(null)
  /** forceRefreshFeed is declared ~800 lines below handleSetMainView; the nav
   *  callback reaches the LATEST one through this ref. */
  const forceRefreshFeedRef = useRef<(() => void) | null>(null)
  /** Profile → feed re-read is bounded: a fast back/forth must not storm the
   *  node. No new timer — this is one timestamp check on navigation. */
  const lastProfileFeedRefreshRef = useRef(0)

  useEffect(() => { usersRef.current = users }, [users])

  const handleSetMainView = useCallback((view: MainViewType) => {
    const targetView = view === 'messages' ? 'rooms' : view;
    if (targetView === 'rooms') {
      setDmMinimized(false);
      setChatOpen(false);
    }
    if (targetView === 'feed' && mainView === 'feed') {
      mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (targetView === 'feed' && mainView === 'profile') {
      const now = Date.now();
      if (now - lastProfileFeedRefreshRef.current > 5_000) {
        lastProfileFeedRefreshRef.current = now;
        // A shorter cached snapshot can replace the timeline, and a terminal
        // media miss leaves a row collapsed in the feed's local `deadPosts`.
        // Bypass the response cache AND re-arm media in the same guarded wave.
        void forceRefreshFeedRef.current?.();
        window.dispatchEvent(new Event(MEDIA_RETRY_EVENT));
      }
    }
    if (targetView === 'games') setGamesSubTab('duel');
    setMainView(targetView);
    // Keep the URL in sync (pushState so Back/Forward step through views;
    // never replaceState — that would erase the page we came from). A deep
    // link's ?post=&comment= survives a nav that stays on the same view.
    const want = hashForNavigation(targetView, window.location.hash);
    if (window.location.hash !== want) window.history.pushState(null, '', want);
  }, [mainView]);

  // Guided tour removed: first login now opens the Help modal once per
  // identity (see the effect near showHelpModal).

  // Browser back/forward -> view. pushState entries surface via popstate;
  // manual hash edits via hashchange. Listen to both.
  useEffect(() => {
    const onNav = () => {
      let v = viewFromHash(window.location.hash);
      if (v === 'messages') v = 'rooms';
      if (v === 'rooms') {
        setChatOpen(false);
        setDmMinimized(false);
      }
      if (v && v !== mainView) {
        setMainView(v);
        if (v === 'games') setGamesSubTab('duel');
      }
    };
    window.addEventListener('hashchange', onNav);
    window.addEventListener('popstate', onNav);
    return () => {
      window.removeEventListener('hashchange', onNav);
      window.removeEventListener('popstate', onNav);
    };
  }, [mainView]);

  const handleRespondBabecock = useCallback(async (id: string, accept: boolean) => {
    if (!identity) return;
    if (!accept) {
      await orbitFetch(`/api/babecock/invites/${id}/decline`, { method: 'POST' }, identity);
      await lobby.refreshNotifications();
    }
  }, [identity, lobby]);

  const [userDecks, setUserDecks] = useState<Deck[]>([]);
  const [activeDeckId, setActiveDeckId] = useState<string | null>(() => getStoredActiveDeckId());
  const [gallerySubTab, setGallerySubTab] = useState<'cards' | 'deck'>('cards');

  // Listen to active deck changes across components
  useEffect(() => {
    const handleDeckChange = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setActiveDeckId(detail?.deckId ?? getStoredActiveDeckId());
    };
    window.addEventListener('orbit-active-deck-changed', handleDeckChange);
    return () => window.removeEventListener('orbit-active-deck-changed', handleDeckChange);
  }, []);

  // Fetch decks on identity load, deck change, or any deck mutation.
  const loadUserDecks = useCallback(async () => {
    if (!identity) return;
    try {
      const r = await orbitFetch('/api/decks', {}, identity);
      if (!r.ok) return;
      const data = await r.json();
      const list: Deck[] = data.decks || [];
      setUserDecks((prev) =>
        prev.length === list.length &&
        prev.every((d, i) => d.id === list[i].id && d.cards.length === list[i].cards.length && d.updatedAt === list[i].updatedAt)
          ? prev
          : list);
    } catch { /* offline */ }
  }, [identity]);

  useEffect(() => { void loadUserDecks(); }, [identity, activeDeckId, loadUserDecks]);

  // DeckBuilder mutations land in its own state; without this the queue gate
  // (`hasActiveDeck`) keeps reading a stale `userDecks` forever.
  useEffect(() => {
    const handler = () => { invalidateCache('/api/decks'); void loadUserDecks(); };
    window.addEventListener('orbit-decks-changed', handler);
    return () => window.removeEventListener('orbit-decks-changed', handler);
  }, [loadUserDecks]);

  const allOwnedCards = useMemo(
    () => (identity ? mergeMyCards(items, canonicalCards, identity.orbitId, myProfile?.pfpUrl) : []),
    [items, canonicalCards, identity, myProfile?.pfpUrl],
  )
  // Duel pick-grid scope: active deck members only (see filterToActiveDeck).
  // DeckBuilder gets `allOwnedCards` directly — it must see cards NOT in the deck.
  const myCards = useMemo(() => {
    if (!identity) return []
    return filterToActiveDeck(allOwnedCards, userDecks.find((d) => d.id === activeDeckId) ?? null)
  }, [allOwnedCards, identity, activeDeckId, userDecks])

  // Queue gate: the server requires a registered deck of exactly
  // MIN_GAME_CARDS eligible cards (DeckService.getQueueEligibleDeck).
  const hasActiveDeck = useMemo(
    () => userDecks.some(d => d.id === activeDeckId && d.cards.length === MIN_GAME_CARDS),
    [userDecks, activeDeckId],
  )

  const navigateToDeckBuilder = useCallback(() => {
    setGallerySubTab('deck');
    handleSetMainView('gallery');
    // mount-once handler: handleSetMainView identity is stable enough here
  }, [handleSetMainView]);

  const openCreateCardModal = () => openForge({ needed: Math.max(0, MIN_GAME_CARDS - myCards.length) })

  const openCreateCardWithMedia = (media: { url: string; tags: string[]; name: string; clicker?: boolean; ticketId?: string }) => openForge({ prefill: media })

  // Resolve a gallery object to its canonical card id so card detail (and
  // cashout) opens for the user's own cards.
  const cardByMedia = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of canonicalCards) map.set(c.mediaObjectId, c.id)
    return map
  }, [canonicalCards])

  const [wallpaperBg, setWallpaperBg] = useState('')
  const [hideUiForWallpaper, setHideUiForWallpaper] = useState(false)
  const [spaceUiDimmed, setSpaceUiDimmed] = useState(false)
  const wallpaperBgRef = useRef('')
  const [settingsInitialTab] = useState<SettingsOpenTarget>('preferences')

  const handleSetWallpaper = (url: string, mime?: string) => {
    if (!url) return;
    setWallpaperBg(url);
    updateSettings('wallpaperUrl', url);
    updateSettings('wallpaperPreset', 'custom');
    const isVideo = mime?.startsWith('video/') || /\.(mp4|webm|ogv|mov)(\?|$)/i.test(url.split('?')[0]) || url.includes('/rg-media');
    updateSettings('wallpaperMime', isVideo ? 'video/mp4' : 'image/jpeg');
    toast('Desktop wallpaper background updated', 'success');
  }

  // OS-level wallpaper (Windows desktop, not just in-app). Resolves the URL
  // to bytes through the same ladder as the in-app background, then hands
  // them to the Electron wallpaper bridge. Images only; no-op in browser.
  const handleSetWallpaperTarget = (url: string, second?: string, third?: string) => {
    if (second === 'os') { void handleSetOsWallpaper(url); return }
    if (second === 'app') { handleSetWallpaper(url, third); return }
    handleSetWallpaper(url, second)
  }

  const handleSetOsWallpaper = async (url: string) => {
    if (!url) return;
    // Check the bridge BEFORE resolving the image. Fetching first meant a
    // signed object spent up to the full media timeout on the proxy before
    // discovering there was nothing to hand the bytes to — so on a slow or
    // unreachable media host the user waited ~15s and then got a confusing
    // "needs an image file" instead of the real reason.
    const bridge = window.gmatch?.wallpaperSetData;
    if (!bridge) {
      // Distinguish "no desktop bridge" (browser build) from "no OS support".
      // A macOS/Linux desktop user used to be told this was only available in
      // the desktop app while sitting in the desktop app.
      toast('OS wallpaper needs the gMatch desktop app', 'warning');
      return;
    }
    try {
      let blob: Blob | null = null;
      if (/^https?:/i.test(url) || url.startsWith('gmcache://')) {
        blob = await mediaUrlToCachedFile(url).catch(() => null);
      } else {
        const r = url.startsWith('data:') || url.startsWith('blob:')
          ? await fetch(url)
          : await orbitFetch(url, {}, identity);
        if (r.ok) blob = await r.blob();
      }
      if (!blob || !blob.type.startsWith('image/')) {
        toast('OS wallpaper needs an image file', 'warning');
        return;
      }
      const out = await bridge(await blob.arrayBuffer(), blob.type);
      if (out?.ok) toast('OS wallpaper updated', 'success');
      else if (out?.reason === 'unsupported-platform') toast('OS wallpaper needs Windows, or Linux with GNOME/KDE. Try "Set as app background" instead.', 'warning');
      else if (out?.reason === 'no-powershell') toast('OS wallpaper needs Windows PowerShell (not available)', 'error');
      else if (out?.reason === 'no-data') toast('OS wallpaper needs an image file', 'warning');
      else toast('Could not set OS wallpaper', 'error');
    } catch {
      toast('Could not set OS wallpaper', 'error');
    }
  }

  // Resolve a wallpaper source (remote API object / remote URL / blob / data)
  // into a renderable blob URL. `data:` URLs render directly.
  // Local-first for content-addressed object media (Priority 4 order):
  // vault bytes → swarm store → signed node fetch (utils/localMedia). A
  // wallpaper whose bytes we hold must not depend on the author's node being
  // reachable. The swarm ASK is deliberately not wired: a background
  // wallpaper is never a fetch priority, and the honest miss just keeps
  // whatever the settings already render.
  const resolveWallpaperUrl = useCallback((url: string): Promise<string> => {
    if (!url) return Promise.resolve('')
    if (url.startsWith('data:') || url.startsWith('blob:')) return Promise.resolve(url)
    // A `urn:sha256:<…>` descriptor is not a URL — the canonical object id
    // lives INSIDE it, so address the node's object route with it. This used
    // to carry its own UUID-only regex, so a 64-hex sha256 descriptor fell
    // through and fired `orbitFetch('urn:sha256:…')` — a doomed request
    // against a string that is not a path. utils/objectRef.ts owns the rule.
    const urnId = resolveObjectRefId(url)
    const objectUrl = urnId && /^urn:/i.test(url) ? `/api/objects/${urnId}` : url
    const localPromise = localHeldMediaUrl(url)
    if (/\.(mp4|webm|ogv|mov)(\?|$)/i.test(url.split('?')[0]) || url.includes('/rg-media')) {
      // Videos: a locally held copy (vault loopback URL is Range-capable, a
      // blob URL from the swarm store) finishes offline; otherwise the raw
      // rendezvous URL is the only stream we have.
      return localPromise.then((local) => {
        if (local) return local
        if (url.startsWith('vault://')) return vaultHttpUrl(url).then(http => http || url)
        const proxied = devFetchable(url)
        if (proxied) return proxied
        return url
      })
    }
    if (/^https?:/i.test(objectUrl) || objectUrl.startsWith('gmcache://') || objectUrl.startsWith('vault://')) {
      // Remote booru bytes: no ACAO there, so orbitFetch's signed headers
      // would preflight-block it. cacheMedia's ladder (gmcache bridge →
      // dev proxy → direct fetch) is the byte path for exactly this.
      return localPromise
        .then(local => local ?? mediaUrlToCachedFile(objectUrl).then(f => URL.createObjectURL(f)))
        .catch(() => objectUrl)
    }
    return localPromise.then((local) => {
      if (local) return local
      if (!identity) return objectUrl
      return orbitFetch(objectUrl, {}, identity)
        .then(r => r.ok ? r.blob() : null)
        .then(b => {
          if (!b) return objectUrl
          return URL.createObjectURL(b)
        })
        .catch(() => objectUrl)
    })
  }, [identity])

  useEffect(() => {
    if (!settings.wallpaperUrl) {
      if (wallpaperBgRef.current) { URL.revokeObjectURL(wallpaperBgRef.current); wallpaperBgRef.current = '' }
      setWallpaperBg('')
      return
    }
    const url = settings.wallpaperUrl
    let cancelled = false
    resolveWallpaperUrl(url).then(resolved => {
      if (cancelled) { if (resolved.startsWith('blob:')) URL.revokeObjectURL(resolved); return }
      if (wallpaperBgRef.current) URL.revokeObjectURL(wallpaperBgRef.current)
      wallpaperBgRef.current = resolved.startsWith('blob:') ? resolved : ''
      if (settings.wallpaperUrl === url) setWallpaperBg(resolved)
    })
    return () => {
      cancelled = true
    }
  }, [settings.wallpaperUrl, identity, resolveWallpaperUrl])

  // Slideshow: cycle through the user's own gallery cards (images only) as the
  // desktop background when enabled. Falls back to a single wallpaperUrl when
  // there are no renderable cards.
  useEffect(() => {
    if (!settings.wallpaperSlideshow) return
    const sources = myCards
      .filter((c) => c.content_url && !(c.mime_type || '').startsWith('video/'))
      .map((c) => c.content_url as string)
    if (sources.length === 0) return

    let index = 0
    let cancelled = false
    const applySlide = (i: number) => {
      const url = sources[i % sources.length]
      resolveWallpaperUrl(url).then(resolved => {
        if (cancelled) { if (resolved.startsWith('blob:')) URL.revokeObjectURL(resolved); return }
        if (wallpaperBgRef.current) URL.revokeObjectURL(wallpaperBgRef.current)
        wallpaperBgRef.current = resolved.startsWith('blob:') ? resolved : ''
        if (!cancelled) {
          setWallpaperBg(resolved)
          updateSettings('wallpaperMime', 'image/jpeg')
        }
      })
    }
    applySlide(0)
    const timer = setInterval(() => {
      index += 1
      applySlide(index)
    }, Math.max(3000, settings.wallpaperSlideshowInterval))
    return () => {
      cancelled = true
      clearInterval(timer)
      if (wallpaperBgRef.current) { URL.revokeObjectURL(wallpaperBgRef.current); wallpaperBgRef.current = '' }
    }
  }, [settings.wallpaperSlideshow, settings.wallpaperSlideshowInterval, myCards, resolveWallpaperUrl, updateSettings])

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Opens the shared right-click menu (see ContextOverlay below).
  const openContextMenu = useCallback((type: 'user' | 'item', data: any) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, type, data });
  }, []);

  // Global custom right-click context menu (media, input, selection, link, general)
  useEffect(() => {
    const handleGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;

      e.preventDefault();
      const target = e.target as HTMLElement | null;
      const x = e.clientX;
      const y = e.clientY;

      // 1. Input / textarea / editable
      const inputEl = target?.closest('input, textarea, [contenteditable="true"]') as HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
      if (inputEl && (inputEl.tagName === 'INPUT' || inputEl.tagName === 'TEXTAREA' || (inputEl as HTMLElement).isContentEditable)) {
        const inp = inputEl as HTMLInputElement | HTMLTextAreaElement;
        const start = inp.selectionStart ?? 0;
        const end = inp.selectionEnd ?? 0;
        const hasSelection = end > start;
        setContextMenu({
          x,
          y,
          type: 'input',
          data: {
            element: inp,
            hasSelection,
            value: inp.value,
          },
        });
        return;
      }

      // 2. Highlighted text
      const selection = window.getSelection()?.toString()?.trim();
      if (selection && selection.length > 0) {
        setContextMenu({
          x,
          y,
          type: 'selection',
          data: { text: selection },
        });
        return;
      }

      // 3. Image or video element (content only — avatars/icons opt out
      // via data-no-wallpaper and never offer background actions)
      const mediaEl = target?.closest('img, video, [data-media-url], [data-media-src]') as HTMLElement | null;
      if (mediaEl) {
        const videoEl = mediaEl.tagName === 'VIDEO' ? (mediaEl as HTMLVideoElement) : mediaEl.querySelector('video');
        const imgEl = mediaEl.tagName === 'IMG' ? (mediaEl as HTMLImageElement) : mediaEl.querySelector('img');
        const isVideo = Boolean(videoEl) || (mediaEl.tagName === 'VIDEO') || isMediaVideo((mediaEl as any).src || (mediaEl as any).currentSrc || mediaEl.getAttribute('data-media-url'));
        const src = (videoEl as any)?.currentSrc || (videoEl as any)?.src || (imgEl as any)?.currentSrc || (imgEl as any)?.src || (mediaEl as any).currentSrc || (mediaEl as any).src || mediaEl.getAttribute('data-media-url') || mediaEl.getAttribute('data-media-src');
        // Prefer the original content URL (data-media-url) over the rendered
        // src: signed objects render as transient blob: URLs that die on
        // reload, so persisting them would store a dead wallpaper.
        const originalUrl = mediaEl.getAttribute('data-media-url') || mediaEl.getAttribute('data-media-src') || src;
        if (src) {
          setContextMenu({
            x,
            y,
            type: 'media',
            data: {
              src,
              originalUrl,
              isVideo,
              noWallpaper: mediaEl.closest('[data-no-wallpaper]') ? true : undefined,
              videoEl: videoEl || undefined,
              // Keepsake tiles resolve local-only: the gallery owns opening.
              keepsakeId: mediaEl.getAttribute('data-keepsake-id') || undefined,
            },
          });
          return;
        }
      }

      // 4. Link element
      const linkEl = target?.closest('a') as HTMLAnchorElement | null;
      if (linkEl && linkEl.href) {
        setContextMenu({
          x,
          y,
          type: 'link',
          data: {
            href: linkEl.href,
            text: linkEl.innerText || linkEl.title || linkEl.href,
          },
        });
        return;
      }

      // 5. Default / general
      setContextMenu({
        x,
        y,
        type: 'general',
        data: {},
      });
    };

    window.addEventListener('contextmenu', handleGlobalContextMenu);
    return () => {
      window.removeEventListener('contextmenu', handleGlobalContextMenu);
    };
  }, []);

  const [blockedIds, setBlockedIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try {
      const raw = localStorage.getItem('goonmatch-blocked')
      return raw ? JSON.parse(raw) : []
    } catch { return [] }
  })

  const { toast } = useToast();
  const confirm = useConfirm();

  const toggleFriend = (id: string) => {
    setFriendsIds(prev => {
      const isAdded = !prev.includes(id)
      const next = isAdded ? [...prev, id] : prev.filter(f => f !== id)
      try { localStorage.setItem('goonmatch-friends', JSON.stringify(next)) } catch { }
      toast(isAdded ? 'Added to Contacts' : 'Removed from Contacts', 'info')
      return next
    })
  }

  const blockUser = (id: string) => {
    setBlockedIds(prev => {
      const next = prev.includes(id) ? prev : [...prev, id]
      try { localStorage.setItem('goonmatch-blocked', JSON.stringify(next)) } catch { }
      return next
    })
    toast('User blocked', 'info')
    if (identity) {
      orbitFetch(`/api/users/${id}/block`, { method: 'POST' }, identity).catch(() => { })
    }
  }

  const reportUser = (id: string, opts?: { reason?: string; category?: string; objectId?: string }) => {
    blockUser(id)
    toast('User reported and blocked', 'info')
    if (identity) {
      orbitFetch(`/api/users/${id}/report`, {
        method: 'POST',
        body: JSON.stringify({
          reason: opts?.reason || 'User reported via context menu',
          category: opts?.category,
          object_id: opts?.objectId,
        }),
      }, identity).catch(() => { })
    }
  }

  const openReportModal = (id: string, name: string, objectId?: string) => {
    setReportReason('')
    setReportCategory('inappropriate')
    setReportModal({ id, name, objectId })
  }

  const [reportModal, setReportModal] = useState<{ id: string; name: string; objectId?: string } | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportCategory, setReportCategory] = useState<'spam' | 'harassment' | 'inappropriate' | 'abuse'>('inappropriate');

  const submitReport = (id: string, opts?: { objectId?: string }) => {
    reportUser(id, {
      reason: reportReason.trim() || 'User reported',
      category: reportCategory,
      objectId: opts?.objectId,
    })
    setReportModal(null)
  }

  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showFlashModal, setShowFlashModal] = useState(false);
  const [announcements, setAnnouncements] = useState<{ id: string; message: string; created_at: string; created_by_name: string | null }[]>([])
  // Host mode at the SHELL level (ServersView keeps its own copy): the Admin
  // entry shows only when this machine hosts the node or the node says this
  // identity administers it. The PIN verify inside the panel is the boundary.
  const [shellServerMode, setShellServerMode] = useState<'host' | 'client' | null>(null);
  useEffect(() => {
    if (!identity) { setShellServerMode(null); return; }
    let dead = false;
    void orbitFetch('/api/servers/node', { method: 'GET' }, identity)
      .then(async (res) => {
        if (!res.ok || dead) return;
        const nj = await res.json().catch(() => null) as { isAdmin?: boolean; is_admin?: boolean; mode?: 'host' | 'client' } | null;
        if (dead || !nj) return;
        // The route answers camelCase `isAdmin` (the shell used to read
        // snake_case and silently never showed the door).
        if (nj.isAdmin || nj.is_admin || nj.mode === 'host') setShellServerMode('host');
        else if (nj.mode === 'client') setShellServerMode('client');
      }).catch(() => { /* offline: entry stays hidden; nothing breaks */ });
    return () => { dead = true; };
  }, [identity]);

  // The Admin door belongs to THIS install's first identity. Main writes the
  // owner once (sticky across account switches) and the node's verify-pin
  // reads the same file, so the UI gate and the server gate cannot disagree.
  const [nodeOwnerId, setNodeOwnerId] = useState<string | null>(null);
  useEffect(() => {
    if (!identity) { setNodeOwnerId(null); return; }
    let dead = false;
    void (async () => {
      try {
        await window.gmatch?.claimAdminOwner?.(identity.orbitId);
        const st = await window.gmatch?.serverState?.();
        if (!dead) setNodeOwnerId(st?.nodeOwnerId ?? null);
      } catch { /* no bridge (browser dev): fail closed, no Admin door */ }
    })();
    return () => { dead = true; };
  }, [identity?.orbitId]);

  // Help never auto-opens: it is one click away (? / Ctrl+H / menu) and the
  // What's New tab lives inside it. Marking seen stays so hasSeenHelp keeps
  // its meaning for any other first-run gate.
  useEffect(() => {
    if (!identity || !isLoaded) return;
    if (!isOnboardingComplete(readOnboardingState(identity.orbitId))) return;
    const key = `gmatch_help_seen_${identity.orbitId}`;
    try {
      if (localStorage.getItem(key) === '1') return;
      localStorage.setItem(key, '1');
    } catch { return; }
  }, [identity, isLoaded]);

  // Boot vault repair: sweep not-yet-verified keeps into durable local
  // storage once per session, whether or not the Vault view ever opens.
  // (It used to live behind the gallery's mount, which is why posts and
  // keepsakes only appeared after the user opened the Vault.)
  useEffect(() => {
    if (!identity || !isLoaded) return
    void import('./components/grid/IdleGalleryView')
      .then(({ repairKeepsakeVault }) => repairKeepsakeVault(useIdleGame.getState().gallery))
      .catch(() => { /* repair is best-effort; tiles keep their retry affordance */ })
  }, [identity, isLoaded]);
  const [identityModalMode, setIdentityModalMode] = useState<'export' | 'login' | 'logout' | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showThemeDrawer, setShowThemeDrawer] = useState(false);
  const [followersModalState, setFollowersModalState] = useState<{
    isOpen: boolean;
    initialTab: 'followers' | 'following';
    targetUserId?: string | null;
    targetName?: string | null;
  }>({ isOpen: false, initialTab: 'followers', targetUserId: null, targetName: null });

  // Active Server Hacking Debuffs
  const [activeHacks, setActiveHacks] = useState<ActiveHackDebuff[]>([]);

  // Poll Active Hack Debuffs every 8s
  useEffect(() => {
    if (!identity) return;
    let cancelled = false;

    const pollHacks = async () => {
      try {
        const res = await orbitFetch('/api/users/hacks/active', {}, identity);
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (Array.isArray(data?.active_hacks)) {
            setActiveHacks(data.active_hacks);
          }
        }
      } catch (err) {
        logger.warn('[App] GET /api/users/hacks/active failed', err)
      }
    };

    pollHacks();
    // DB read; the browser throttles hidden tabs, but be explicit (same law
    // as the App heartbeat/sync pollers): skip while nobody is looking.
    const interval = setInterval(() => { if (!document.hidden) pollHacks(); }, 8000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [identity]);

  // Perf: nowTick only feeds the hack-expiry memos below; ticking the whole
  // 4k-line App every 5s while no hack exists is pure waste. Gate it.
  useEffect(() => {
    if (!activeHacks.length) return;
    const id = setInterval(() => setNowTick(Date.now()), 5000);
    return () => clearInterval(id);
  }, [activeHacks.length]);

  // Check if current player is vision jammed (Deny hack)
  const isVisionJammed = useMemo(() => {
    if (!identity) return false;
    return activeHacks.some(
      (h) => h.type === 'deny' && h.target_id === identity.orbitId && h.expires_at > nowTick
    );
  }, [activeHacks, identity, nowTick]);

  // Check if current player is targeted by Mobile Virus takeover
  const activeVirusHack = useMemo(() => {
    if (!identity) return null;
    return activeHacks.find(
      (h) => h.type === 'mobile_virus' && h.target_id === identity.orbitId && h.expires_at > nowTick
    ) || null;
  }, [activeHacks, identity, nowTick]);

  const handleFullConfigDownload = async (): Promise<boolean> => {
    const payload = exportIdentity();
    if (!payload) {
      toast("No identity loaded to back up", "error");
      return false;
    }
    try {
      const bundle = await collectConfigBundle(payload);
      const blob = new Blob([bundleToString(bundle)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = configDownloadFilename(bundle);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return true;
    } catch (err) {
      logger.error("Failed to build config backup:", err);
      toast("Failed to build config backup", "error");
      return false;
    }
  };

  const handleFullConfigRestore = async (file: File): Promise<{ success: boolean; message: string }> => {
    try {
      const text = await file.text();
      const bundle = parseConfigBundle(text);
      if (!bundle) {
        return { success: false, message: "Not a valid .goon-config.json backup file" };
      }
      // Restore identity (keys + display name + tags).
      const idResult = loginWithExportedId(bundle.identity);
      if (!idResult.success) {
        return { success: false, message: idResult.error || "Failed to restore identity from backup" };
      }
      // Restore settings, cards/unlocks, friends.
      const { restored } = applyConfigBundle(bundle);
      // Restore stash into IndexedDB.
      const stashCount = await applyStashFromBundle(bundle.stash || []);
      return {
        success: true,
        message: `Config restored: ${restored.join(", ")}${stashCount > 0 ? ` + ${stashCount} stash item${stashCount === 1 ? "" : "s"}` : ""}`,
      };
    } catch (err) {
      logger.error("Failed to restore config backup:", err);
      return { success: false, message: "Failed to parse or restore config backup" };
    }
  };

  const lastSavedProfileRef = useRef<{ displayName: string; tags: string[] } | null>(null)
  const [lobbyLightboxUrl, setLobbyLightboxUrl] = useState<string | null>(null)
  const [selectedProfileUser, setSelectedProfileUser] = useState<User | null>(null)

  const { stories, setStories, storiesLoading, loadStories } = useStories(identity);
  const { batchDownloading, downloadAll } = useBatchDownload(identity, toast);

  // One overlay at a time: a profile opened from a post lightbox dismisses
  // the lightbox, so the two never stack (and the profile can sit on the
    // shared modal layer instead of floating above the whole app).
  useEffect(() => {
    if (selectedProfileUser) closeViewer()
  }, [selectedProfileUser, closeViewer])
  const [selectedProfilePosts, setSelectedProfilePosts] = useState<FeedPost[]>([])
  const [pmPeer, setPmPeer] = useState<ChatPeer | null>(null)
  /** Normalized partner id; '' when no conversation is open. */
  const pmPeerId = pmPeer?.id ?? ''
  // Drop-anywhere feedback + routing: dragging files over the window shows
  // one full-screen cue; releasing routes by context (chat surfaces to the
  // attachment modal, feed/profile to a new post with the media) and never
  // lets the browser navigate away. Drops landing on a DropZone still belong
  // to that zone — it stops propagation at its own onDrop.
  const [fileDragActive, setFileDragActive] = useState(false)
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const onEnter = (e: DragEvent) => { if (!hasFiles(e)) return; depth += 1; setFileDragActive(true) }
    const onLeave = (e: DragEvent) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (depth === 0) setFileDragActive(false) }
    const onOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setFileDragActive(false)
      const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))
      if (files.length === 0) return
      if (mainView === 'messages' || chatOpen) {
        setAttachmentModal({ isOpen: true, target: 'pm', peerId: pmPeerId || undefined, initialFiles: files })
      } else if (mainView === 'feed' || mainView === 'profile') {
        setCreatePostInitialData({
          mediaList: files.map((file) => ({
            id: `drop-${Date.now()}-${file.name}`,
            previewUrl: URL.createObjectURL(file),
            file,
            kind: file.type.startsWith('video/') ? 'video' as const : 'image' as const,
            mimeType: file.type,
          })),
        })
        setShowCreatePostModal(true)
      }
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [mainView, chatOpen, pmPeerId])
  // Cross-node duel invite (see sendInvite): open the peer's DM and prime
  // GMatchDMs to open its stake picker there.
  const [pendingWagerPeer, setPendingWagerPeer] = useState<string | null>(null)
  useEffect(() => {
    const onOpenDuelDm = (e: Event) => {
      const peerId = (e as CustomEvent<{ peerId?: string }>).detail?.peerId
      if (!peerId) return
      const found = findUserById(users, peerId)
      const peer = toChatPeer(found) || toChatPeer({ orbitId: peerId, name: generateFallbackName(peerId) })
      if (!peer) return
      setPmPeer(peer)
      setMainView('messages')
      setPendingWagerPeer(peer.id)
    }
    window.addEventListener('gmatch:open-duel-dm', onOpenDuelDm)
    return () => window.removeEventListener('gmatch:open-duel-dm', onOpenDuelDm)
  }, [users])
  // Open the Instagram-style profile popup for a user id (resolved from the
  // online roster when possible, otherwise a minimal fallback object).
  const openProfileById = useCallback((id: string) => {
    const target = findUserById(users, id)
    if (target) setSelectedProfileUser(target)
  }, [users])

  // Notification deep link. Every target names the exact destination:
  //  - a feed post (and, when the row names one, the comment inside it) via the
  //    feed's existing `#/feed?post=<id>` permalink;
  //  - the actor's profile when there is no subject (a follow);
  //  - a courier conversation / sealed room, handled by `openLocalNotification`.
  // A target that no longer resolves (post deleted, user gone) degrades to
  // "open the feed" / "open the profile list" rather than navigating nowhere.
  const handleOpenNotificationTarget = useCallback((target: NotificationTarget) => {
    if (target.postId) {
      setMainView('feed');
      // The comment travels in the permalink too, so a remount (cross-view
      // navigation) still lands on the exact reply, not just the photo.
      const want = `#/feed?post=${encodeURIComponent(target.postId)}${
        target.commentId ? `&comment=${encodeURIComponent(target.commentId)}` : ''
      }`;
      if (window.location.hash !== want) {
        window.history.pushState(null, '', want);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      }
      // Always dispatch: the event carries the comment id and re-opens the
      // inline expansion when the hash was already correct.
      window.dispatchEvent(new CustomEvent('gmatch-open-post', {
        detail: { postId: target.postId, ...(target.commentId ? { commentId: target.commentId } : {}) },
      }));
      return;
    }
    if (target.conversationId) {
      // A legacy `pm` row from a node that still hosts PMs. The courier lane is
      // the only DM surface, so land on the messages view (where the real
      // conversation lives, if one exists) rather than doing nothing.
      setMainView('messages');
      return;
    }
    if (target.userId) {
      openProfileById(target.userId);
      return;
    }
  }, [openProfileById])

  const [gallerySort, setGallerySort] = useState<'newest' | 'oldest' | 'likes' | 'score'>('newest');
  const [transferProgress, setTransferProgress] = useState<string | null>(null);
  const [showStoryModal, setShowStoryModal] = useState(false)
  const { isOpen: showCreateCardModal, needed: createCardNeeded, prefill: cardPrefill, file: forgeFile, openForge, closeForge, updateForge } = useCardForge()

  // The clicker's Edit path registers a one-shot callback here. If the creator
  // closes WITHOUT creating a card, that callback releases the ticket's busy
  // flag so Accept/Decline work again. A created card consumes the registration
  // instead and is announced with the ticket id it came from.
  const forgeCloseHandlerRef = useRef<(() => void) | null>(null)
  const registerForgeClose = useCallback((onClosed: () => void) => {
    forgeCloseHandlerRef.current = onClosed
    return () => {
      if (forgeCloseHandlerRef.current === onClosed) forgeCloseHandlerRef.current = null
    }
  }, [])
  const handleCreateCardModalClose = useCallback(() => {
    const onClosed = forgeCloseHandlerRef.current
    forgeCloseHandlerRef.current = null
    closeForge()
    onClosed?.()
  }, [closeForge])

  // The app-level overlays that have no Escape owner of their own (kit modals
  // keep theirs). ONE document-bubble listener closes only the top layer and
  // gives focus back to whatever opened it; the underlying view is never left
  // inert. Kit's window-capture owner wins first, so Escape never closes two.
  useGlobalOverlayEscape(notifOpen, () => setNotifOpen(false));
  useGlobalOverlayEscape(adminModalOpen, () => setAdminModalOpen(false));
  useGlobalOverlayEscape(Boolean(lobbyLightboxUrl), () => setLobbyLightboxUrl(null));
  useGlobalOverlayEscape(showCreatePostModal, () => setShowCreatePostModal(false));
  useGlobalOverlayEscape(showStoryModal, () => setShowStoryModal(false));
  const [dragAnchorId, setDragAnchorId] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  // Root card-detail host (plan §12): any view dispatches 'gmatch:open-card'
  // with a canonical card id and this single modal opens.
  const [globalCardId, setGlobalCardId] = useState<string | null>(null)
  useEffect(() => {
    const onOpenCard = (e: Event) => {
      const id = (e as CustomEvent<{ cardId?: string }>).detail?.cardId
      if (typeof id === 'string' && id) setGlobalCardId(id)
    }
    window.addEventListener('gmatch:open-card', onOpenCard)
    return () => window.removeEventListener('gmatch:open-card', onOpenCard)
  }, [])
  // Drag an image/video anywhere onto the app -> open the Card Forge with it.
  // Drops that already landed on a DropZone are defaultPrevented there; skip
  // those so the two handlers never both eat one drop.
  useEffect(() => {
    const allow = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    const onDrop = (e: DragEvent) => {
      if (e.defaultPrevented) return
      const f = e.dataTransfer?.files?.[0]
      if (!f || !(/^image\//.test(f.type) || /^video\//.test(f.type))) return
      e.preventDefault()
      openForge({ file: f })
      playPress(820)
    }
    window.addEventListener('dragover', allow)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', allow)
      window.removeEventListener('drop', onDrop)
    }
  }, [])
  const [profilePics, setProfilePics] = useState<Record<string, string>>(() => {
    if (typeof window === 'undefined') return {}
    try { return JSON.parse(getSecureItem(pfpsKey()) || '{}') } catch { return {} }
  })
  // The pfp caches are per identity (scoped key). Set the current id and read
  // the scoped self pfp so a new account never shows the previous one's picture.
  const prevIdentityRef = useRef<string | null>(null)
  useEffect(() => {
    const id = identity?.orbitId ?? null
    currentOrbitId = id
    if (prevIdentityRef.current !== null && prevIdentityRef.current !== id) {
      // A different account: drop the previous profile so it is not inherited.
      setProfilePics({})
      setMyProfile({ displayName: '', tags: [], isAdmin: false, pfpUrl: '', bio: '', website: '' })
      try {
        for (const k of [
          'orbit_display_name', 'orbit_tags', 'orbit_bio', 'orbit_website',
          'orbit_p2p_gallery', 'orbit_chat_messages', 'orbit_p2p_known_peers',
          'goonmatch-friends', 'goonmatch-blocked', 'goonmatch-relationships',
          'orbit_unlocked_stories', 'orbit_read_dms', 'orbit_active_hack', 'orbit_key_saved',
        ]) localStorage.removeItem(k)
      } catch { /* private mode */ }
    }
    prevIdentityRef.current = id
    if (!id) return
    // Hydrate the profile fields from the (per-device) local mirror.
    try {
      setMyProfile({
        displayName: localStorage.getItem('orbit_display_name') || '',
        tags: JSON.parse(localStorage.getItem('orbit_tags') || '[]'),
        isAdmin: false,
        pfpUrl: getSecureItem(pfpUrlKey()) || '',
        bio: localStorage.getItem('orbit_bio') || '',
        website: localStorage.getItem('orbit_website') || '',
      })
    } catch { /* private mode */ }
  }, [identity?.orbitId])
  const [repostedPosts, setRepostedPosts] = useState<FeedPost[]>([])
  const [archivedPostIds, setArchivedPostIds] = useState<Set<string>>(() => new Set())
  const [deletedPostIds, setDeletedPostIds] = useState<Set<string>>(() => readDeletedPostIds())
  /** The post whose caption is being edited (the modal is root-level). */
  const [editingPost, setEditingPost] = useState<FeedPost | null>(null)
  const [editingPostSaving, setEditingPostSaving] = useState(false)
  const [pmMessagesByPeer, setPmMessagesByPeer] = useState<Record<string, ChatMessage[]>>({})

  const [feedSort, setFeedSort] = useState<FeedSort>(() => {
    // v2 key: the pre-v2 default was 'trending' persisted for everyone, so
    // existing installs would keep For You forever. v2 starts everyone on
    // Latest (the new default); the picker still owns the choice after.
    try { const s = localStorage.getItem('orbit_feed_sort_v2'); return isFeedSort(s) ? s : DEFAULT_FEED_SORT } catch { return DEFAULT_FEED_SORT }
  })
  useEffect(() => {
    try { localStorage.setItem('orbit_feed_sort_v2', feedSort) } catch { }
  }, [feedSort])

  // Feed (timeline projection + snapshot repository) lives in
  // features/feed/. The controller owns the request sequence, the WS push
  // memory, the pinned deep-link row and the outbox tick; the merge itself
  // is pure (features/feed/feedProjection.ts).
  const feed = useFeedController({
    identity,
    users,
    profilePics,
    myProfile,
    items,
    itemsHydrated: !itemsLoading,
    deletedPostIds,
    archivedPostIds,
    feedSort,
    normalizePost: normalizeFeedPost,
  })
  const {
    posts: feedPosts, status: feedStatus, restoredFromCache, hasMore: hasMoreFeed,
    loadingMore: isLoadingMoreFeed, load: loadServerFeed, refresh: forceRefreshFeed,
    loadMore: loadMoreFeedPosts, resolvePostById, setServerPosts, setOptimisticPosts,
    setMyProfilePosts, myProfilePosts: myProfilePostRows,
    pushPost: rememberPushedPost, reset: resetFeed,
  } = feed

  // The feed loader changes with identity/sort, but the world-switch listener
  // below is installed once. Read the current loader through a ref so a switch
  // re-reads the NEW node instead of capturing the first one forever.
  const loadServerFeedRef = useRef(loadServerFeed)
  useEffect(() => { loadServerFeedRef.current = loadServerFeed }, [loadServerFeed])

  // The profile→feed nav refresh above reads whatever cache-bypassing refresh
  // is current; a world/sort switch must not leave it pointing at the old node.
  useEffect(() => { forceRefreshFeedRef.current = forceRefreshFeed }, [forceRefreshFeed])

  // Which rows the node actually serves. A delete that cannot reach the node
  // must not claim success for one of these: it used to vanish from the list
  // and come straight back on the next refresh ("can't delete anything").
  const nodePostIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    nodePostIdsRef.current = new Set([
      ...feed.serverPosts.map((post) => post.id),
      ...myProfilePostRows.map((post) => post.id),
    ])
  }, [feed.serverPosts, myProfilePostRows])

  const feedPostsRef = useRef<FeedPost[]>(feedPosts)
  useEffect(() => { feedPostsRef.current = feedPosts }, [feedPosts])

  /**
   * The posts this player saved — the profile "Saved" tab.
   *
   * It used to be `feedPosts.filter((p) => p.is_saved)`: the 50-row timeline
   * snapshot. A post saved yesterday that fell out of the feed was therefore
   * invisible, and "saving posts" looked broken. The node is the authority, so
   * this is its own query (`?saved=1`), independent of what the feed happens to
   * be showing.
   */
  const loadSavedPostsRef = useRef<() => Promise<void>>(async () => {})
  const [serverSavedPosts, setServerSavedPosts] = useState<FeedPost[]>([])
  const loadSavedPosts = useCallback(async () => {
    if (!identity) { setServerSavedPosts([]); return }
    try {
      const res = await orbitFetch('/api/posts?saved=1&limit=200&sort=latest', {}, identity)
      if (!res.ok) return
      const data = await res.json().catch(() => null)
      if (Array.isArray(data?.posts)) setServerSavedPosts(data.posts as FeedPost[])
    } catch { /* node unreachable: the tab keeps what it had */ }
  }, [identity])
  useEffect(() => { loadSavedPostsRef.current = loadSavedPosts }, [loadSavedPosts])

  /**
   * The profile "Saved" tab: node saves PLUS the local bookmarks of
   * peer-replicated posts. The node query stays authoritative for node rows (a
   * post saved yesterday still lists after it falls out of the 50-row window);
   * a peer post has no node row at all, so its bookmark comes from this
   * device's store, already folded into `feed.peerPosts` (`is_saved`).
   */
  const savedPosts = useMemo(() => {
    const seen = new Set(serverSavedPosts.map((p) => p.id))
    const localSaved = feed.peerPosts.filter((p) => p.is_saved && !seen.has(p.id))
    return localSaved.length === 0 ? serverSavedPosts : [...localSaved, ...serverSavedPosts]
  }, [serverSavedPosts, feed.peerPosts])

  // Load them when the profile opens, so the tab is populated on arrival.
  useEffect(() => {
    if (mainView !== 'profile') return
    void loadSavedPosts()
  }, [mainView, loadSavedPosts])


  // Another player's profile: their own rows, with the timeline as a fallback
  // while the node answers.
  //
  // BOTH branches keep the state value IDENTITY-STABLE. `setState([])` with a
  // fresh array is a NEW value, so it re-renders the app even when the list
  // did not change — and this effect used to depend on `feedPosts`, whose
  // identity changed on every render (an inline `normalizePost` made the
  // controller re-project the timeline every render). The clear then
  // re-rendered the app, which re-projected the timeline, which re-ran this
  // effect: an infinite render loop that burned ~3 CPU cores at idle.
  useEffect(() => {
    if (!selectedProfileUser) {
      setSelectedProfilePosts((prev) => (prev.length === 0 ? prev : []))
      return
    }

    let cancelled = false
    // A peer's rows can be projected from the durable operation log even when
    // the 50-row timeline has not caught up (and its node has no row at all),
    // so seed from BOTH rather than reading only the current projection.
    const fallbackPosts = profilePostsForAuthor(selectedProfileUser.id, feedPosts, feed.peerPosts)
    setSelectedProfilePosts((prev) => (
      prev.length === fallbackPosts.length && prev.every((post, i) => post === fallbackPosts[i])
        ? prev
        : fallbackPosts
    ))

    if (!identity) return () => { cancelled = true }

    orbitFetch(`/api/posts?author_id=${encodeURIComponent(selectedProfileUser.id)}&limit=200&sort=latest`, {}, identity)
      .then(async (res) => {
        if (!res.ok || cancelled) return
        const data = await res.json().catch(() => null)
        if (!cancelled && Array.isArray(data?.posts) && data.posts.length > 0) {
          // Merge, never replace: a cross-node author's peer-projected posts
          // have no node row, and a node subset replacing them erased every
          // post the node did not carry. Node rows win per id.
          const byId = new Map(fallbackPosts.map((p) => [p.id, p]))
          for (const p of data.posts as FeedPost[]) byId.set(p.id, p)
          const merged = [...byId.values()]
          setSelectedProfilePosts((prev) => (
            prev.length === merged.length && prev.every((post, i) => post === merged[i]) ? prev : merged
          ))
        }
      })
      .catch(() => { })

    return () => { cancelled = true }
  }, [selectedProfileUser, identity, feedPosts, feed.peerPosts])

  // Own profile: load the player's posts explicitly so they always appear on
  // the own profile even when they fall out of the general 50-row feed
  // snapshot. A peer's profile uses the selectedProfileUser branch above.
  //
  // The fallback reads the CURRENT feed through a ref, never through the
  // `feedPosts` dependency: `feedPosts` already contains `myProfileVisible`,
  // which is derived from this very state. Depending on it made this effect
  // feed its own output back into the memo, and React tore the whole tree
  // down with "Maximum update depth exceeded" — the feed froze on
  // "Loading media..." forever. The ref breaks that cycle: one render lag is
  // irrelevant for a fallback, and the authoritative answer comes from the
  // author_id query below.
  useEffect(() => {
    // Only sign-out clears this state. Opening ANOTHER player's profile used to
    // clear it too, and coming back left the feed with none of my own posts: the
    // author_id fallback had nothing to read until the network answered (and a
    // timed-out /api/posts request left the timeline empty). The other player's
    // view uses selectedProfilePosts, so this state is not needed while their
    // profile is open — but it must SURVIVE until we return.
    if (!identity) {
      setMyProfilePosts([])
      return
    }
    if (selectedProfileUser) return

    let cancelled = false
    const fallbackPosts = feedPostsRef.current.filter((post) => post.author_id === identity.orbitId)
    setMyProfilePosts(fallbackPosts)

    orbitFetch(`/api/posts?author_id=${encodeURIComponent(identity.orbitId)}&limit=200&sort=latest`, {}, identity)
      .then(async (res) => {
        if (!res.ok || cancelled) return
        const data = await res.json().catch(() => null)
        if (!cancelled && Array.isArray(data?.posts)) {
          // Merge with the projection fallback (peer/outbox posts have no
          // node row yet): replacing erased them from profile AND feed.
          const byId = new Map(fallbackPosts.map((p) => [p.id, p]))
          for (const p of data.posts as FeedPost[]) byId.set(p.id, p)
          setMyProfilePosts([...byId.values()])
        }
      })
      .catch(() => { })

    return () => { cancelled = true }
  }, [identity, selectedProfileUser])


  /**
   * Targeted read for a deep link whose post is not in the current snapshot
   * (permalink, notification target, notification for an old reply). One
   * signed request, validated against the id we asked for; a node that does
   * not host the route (blind courier, P2P-only post) simply 404s and the
   * deep link keeps the local/P2P copy as its fallback.
   */

  // Retrieve-by-force: drop cached/inflight feed responses, then reload. A
  // plain reload inside the 3s GET cache (or a stuck inflight request) would
  // otherwise keep serving the stale snapshot that hides fresh posts.

  /**
   * A peer coming online is the only signal this client gets that (a) a full
   * node may now list posts written while we were alone, and (b) P2P bytes that
   * failed earlier can be retried. One bounded, event-driven reconcile — never
   * a poll: at most one refresh per 15s, even while the window is hidden.
   */
  useEffect(() => {
    if (!identity || typeof window === 'undefined') return
    let last = 0
    const onPeerOnline = () => {
      const now = Date.now()
      if (now - last < 15_000) return
      last = now
      void forceRefreshFeed()
    }
    window.addEventListener(PEER_ONLINE_EVENT, onPeerOnline)
    return () => window.removeEventListener(PEER_ONLINE_EVENT, onPeerOnline)
  }, [identity, forceRefreshFeed])

  /**
   * Background sync. A hidden window used to skip every reconcile, so posts
   * published while the app sat in the background only appeared after a manual
   * refresh. Now: refresh on return to focus/visibility, and a slow (60s) poll
   * while hidden so the feed and its unread badge are already warm.
   *
   * Both paths are bounded — one request per 15s on return, one per minute in
   * the background — and reuse the same force-refresh (cache invalidation) path
   * as the header button.
   */
  useEffect(() => {
    if (!identity || typeof window === 'undefined') return
    let last = 0
    const refresh = (minGapMs: number) => {
      const now = Date.now()
      if (now - last < minGapMs) return
      last = now
      void forceRefreshFeed()
    }
    let lastRosterPull = 0
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refresh(15_000)
        // The bundled sidecar may have restarted while the window sat idle; pull
        // the roster again so the profile has data instead of a stale/empty list —
        // but at most once per 15s, so tab switching cannot pile up reads.
        const now = Date.now()
        if (now - lastRosterPull > 15_000) {
          lastRosterPull = now
          void loadUsersRef.current?.()
        }
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') refresh(60_000)
    }, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      clearInterval(timer)
    }
  }, [identity, forceRefreshFeed])

  /**
   * A publish just succeeded. Show it immediately and reconcile with the node
   * in the background. The old path was `loadServerFeed()` with no cache
   * invalidation and no optimistic row: the 3s GET cache returned the
   * pre-upload snapshot, and the row was indexed a moment later, so a
   * successful upload looked like a post that never appeared.
   */
  const handlePostCreated = useCallback((created: unknown) => {
    const post = created && typeof created === 'object' ? (created as FeedPost) : null
    const id = post?.id ? String(post.id) : ''
    if (post) {
      setOptimisticPosts((prev) => [post, ...prev.filter((p) => p.id !== post.id)].slice(0, 12))
    }
    void (async () => {
      const visible = await reconcilePublishedPost({ id, refresh: forceRefreshFeed })
      // The node agrees: the optimistic copy is redundant. Not visible after the
      // bounded retries: keep it — the bytes are durable locally and the row is
      // only pending indexation, not lost.
      if (visible && id) setOptimisticPosts((prev) => prev.filter((p) => p.id !== id))
    })()
  }, [forceRefreshFeed])


  // ─── Instagram-style follows ───
  /**
   * The node's own following list. It is NOT the whole answer: a follow is a
   * signed operation, so a follow made while the node was unreachable is
   * durable off-node while this list still comes back empty (or stale) on the
   * next launch. `followingIds` below merges the two.
   */
  const [serverFollowingIds, setServerFollowingIds] = useState<string[]>([])
  const peerFollows = usePeerFollows(identity?.orbitId)
  /**
   * Who this player follows: the node's rows UNION the follows carried by their
   * own signed operations, MINUS the ones an operation unfollowed (the node's
   * bookkeeping row can lag, or the unfollow may never have reached it).
   */
  const followingIds = useMemo(
    () => mergeFollowing(serverFollowingIds, peerFollows),
    [serverFollowingIds, peerFollows],
  )
  const loadFollowing = useCallback(() => {
    if (!identity) return Promise.resolve()
    return orbitFetch(`/api/users/${identity.orbitId}/following`, {}, identity)
      .then(async (res) => {
        if (!res.ok) return
        const data = await res.json()
        if (Array.isArray(data)) setServerFollowingIds(data.map((u: any) => u.id).filter(Boolean))
      })
      .catch(() => { })
  }, [identity])

  const toggleFollowUser = useCallback(async (userId: string) => {
    if (!identity || userId === identity.orbitId) return
    const wasFollowing = followingIds.includes(userId)
    setServerFollowingIds(prev => wasFollowing ? prev.filter(id => id !== userId) : [...prev, userId])
    const rollback = () => setServerFollowingIds(prev => wasFollowing ? [...prev, userId] : prev.filter(id => id !== userId))

    // 1. The PEER graph: a follow is a signed operation, so the peers know
    // who I follow even when no node is reachable. This is the source of
    // truth off-node; the node's own row is bookkeeping.
    let opOk = false
    try {
      const { sharedSocialOperationLog } = await import('./services/socialOperationLog')
      const { publishFollow, publishUnfollow, activeFollowOperationId } = await import('./services/socialInteraction')
      const log = sharedSocialOperationLog()
      if (wasFollowing) {
        const entries = await log.listAllOperations()
        const opId = activeFollowOperationId(entries, identity.orbitId, userId)
        if (opId) {
          await publishUnfollow(identity, opId, log)
          opOk = true
        }
      } else {
        await publishFollow(identity, userId, log)
        opOk = true
      }
    } catch {
      opOk = false
    }

    // 2. The NODE's world (its follower counts) — best effort.
    try {
      const res = await orbitFetch(`/api/users/${userId}/follow`, { method: wasFollowing ? 'DELETE' : 'POST' }, identity)
      if (!res.ok) {
        if (!opOk) rollback()
      } else {
        // Invalidate BEFORE refetching. A bare loadUsers() (what this used to
        // dispatch) was served by orbitFetch's 3s response cache, so the
        // roster came back with the PRE-follow counts and the profile tab
        // number never moved.
        invalidateCache('/api/users')
        invalidateCache(`/api/users/${userId}/followers`)
        invalidateCache(`/api/users/${userId}/following`)
        invalidateCache(`/api/users/${identity.orbitId}/following`)
        void loadUsersRef.current?.()
        window.dispatchEvent(new CustomEvent('orbit-profilesync'))
      }
    } catch {
      // The node is unreachable: the operation still carries the follow.
      if (!opOk) rollback()
    }
  }, [identity, followingIds])

  // ─── Attention ping ───
  // The node keeps a 30-second "attention" flag on the CALLER: while it is
  // set, the directory floats that player to the top of the roster. It is a
  // self-ping ("I am here, look at me"), not a message to somebody else —
  // there is no route that pings another player.
  const pingAttention = useCallback(async () => {
    if (!identity) return
    try {
      const res = await orbitFetch('/api/users/attention', { method: 'POST' }, identity)
      const data: any = await res.json().catch(() => null)
      if (res.ok) {
        invalidateCache('/api/users')
        void loadUsersRef.current?.()
        toast('Pinged — you are at the top of the roster for 30s', 'success')
        return
      }
      if (res.status === 429) {
        toast(`Ping cooldown — ${Number(data?.cooldown_remaining || 0)}s left`, 'warning')
        return
      }
      toast(data?.error || 'Could not ping', 'error')
    } catch {
      toast('Could not ping — the node is unreachable', 'error')
    }
  }, [identity, toast])

  const openUserNetwork = useCallback((userId: string, tab: 'followers' | 'following' = 'followers') => {
    // No `(u as any).orbitId` check here: OrbitId is a string alias and nothing
    // ever sets a separate `.orbitId` property, so it could only ever match the
    // wrong row.
    const target = findUserById(users, userId)
    setFollowersModalState({
      isOpen: true,
      initialTab: tab,
      targetUserId: userId,
      targetName: target?.display_name || null,
    })
  }, [users])

  // ─── Post engagement persistence (like/save/comment/report/delete) ───
  // Throws on transport failure or non-OK status so callers can roll back
  // optimistic state; returns undefined only when there is no identity or the
  // response carries no count (keep the optimistic value, don't roll back).
  const persistLike = useCallback(async (postId: string, liked: boolean): Promise<number | undefined> => {
    if (!identity) return undefined
    // A peer-replicated post has no server row to like: the like is a SIGNED
    // operation in the durable log (L5.2), replicated to peers like every
    // other operation. Server posts keep the node path.
    const post = feedPostsRef.current.find((p) => p.id === postId)
    const { likePersistenceRoute, persistPeerLike } = await import('./services/socialInteraction')
    if (likePersistenceRoute(post) === 'peer-operation') {
      const { sharedSocialOperationLog } = await import('./services/socialOperationLog')
      await persistPeerLike(identity, { targetType: 'post', targetId: postId }, liked, sharedSocialOperationLog())
      // The count comes from the local projection, not from a node.
      return undefined
    }
    const res = await orbitFetch(`/api/posts/${postId}/like`, { method: liked ? 'POST' : 'DELETE' }, identity)
    if (!res.ok) throw new Error(`like failed: ${res.status}`)
    const data = await res.json()
    return typeof data?.like_count === 'number' ? data.like_count : undefined
  }, [identity])

  const persistSave = useCallback((postId: string, saved: boolean) => {
    if (!identity) return
    // A peer-replicated post has no node row, so `POST /api/posts/:id/save`
    // answers 404 and the save used to vanish. A bookmark is the reader's own
    // private intent (unlike a like's public count), so it is NOT gossiped: it
    // is kept in this device's durable, identity-scoped store and the peer
    // projection folds it back in. Server posts keep the node path.
    void import('./services/socialInteraction').then(async ({ savePersistenceRoute }) => {
      if (savePersistenceRoute(feedPostsRef.current.find((p) => p.id === postId)) === 'local-store') {
        const { setPeerSaved } = await import('./utils/peerSaves')
        setPeerSaved(identity.orbitId, postId, saved)
        return
      }
      const res = await orbitFetch(`/api/posts/${postId}/save`, { method: saved ? 'POST' : 'DELETE' }, identity)
      // Re-read the snapshot so `is_saved` lands, and re-read the saved list so
      // the profile "Saved" tab (which reads the node with ?saved=1) updates
      // without a manual reload.
      if (res.ok) { invalidateCache('/api/posts'); loadServerFeed(); void loadSavedPosts() }
    }).catch(() => { /* offline node: the tab keeps what it had */ })
  }, [identity, loadServerFeed, loadSavedPosts])

  const persistComment = useCallback(async (postId: string, text: string, parentCommentId?: string | null) => {
    if (!identity) return null
    // A peer-replicated post has no node row to comment on: the comment is a
    // SIGNED operation in the durable log (L5.2), replicated to peers like
    // every other operation. Node posts keep the node path.
    const post = feedPostsRef.current.find((p) => p.id === postId)
    const { commentPersistenceRoute, persistPeerComment } = await import('./services/socialInteraction')
    if (commentPersistenceRoute(post) === 'peer-operation') {
      try {
        const { sharedSocialOperationLog } = await import('./services/socialOperationLog')
        // A stable, protocol-legal id: the optimistic row and the projected
        // row must be the same row, not two of them.
        const commentId = `c_${identity.orbitId.slice(0, 8)}_${Date.now().toString(36)}`
        await persistPeerComment(identity, {
          postId,
          parentCommentId: parentCommentId ?? null,
          body: text,
          commentId,
        }, sharedSocialOperationLog())
        return {
          id: commentId,
          author_id: identity.orbitId,
          author_name: myProfile.displayName || 'You',
          author_avatar: profilePics[identity.orbitId] || null,
          text,
          created_at: new Date().toISOString(),
          like_count: 0,
          is_liked: false,
          ...(parentCommentId ? { parent_comment_id: String(parentCommentId) } : {}),
        }
      } catch {
        return null
      }
    }
    try {
      const res = await orbitFetch(`/api/posts/${postId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: text, ...(parentCommentId ? { parent_comment_id: parentCommentId } : {}) }),
      }, identity)
      // Returns null on failure, which the caller surfaces as "not saved" and
      // rolls its optimistic row back — previously the row survived forever.
      if (!res.ok) return null
      const data = await res.json()
      // The feed's comment_count is stale the moment a comment lands, and the
      // 3s response cache would serve the pre-comment list to any refetch.
      invalidateCache(`/api/posts/${postId}/comments`)
      invalidateCache('/api/posts')
      return {
        id: data?.id || `c_${Date.now()}`,
        author_id: identity.orbitId,
        author_name: myProfile.displayName || 'You',
        author_avatar: profilePics[identity.orbitId] || null,
        text,
        // The server's own timestamp, not the literal "Just now" that used to sit
        // next to rows formatted as "2026-09-28 12:34:56".
        created_at: typeof data?.created_at === 'string' ? data.created_at : new Date().toISOString(),
        like_count: 0,
        is_liked: false,
        // The server validates the parent (it must be a live comment on THIS
        // post) and echoes back null when it refused, so the nested render
        // matches what was actually stored.
        ...(data?.parent_comment_id ? { parent_comment_id: String(data.parent_comment_id) } : {}),
      }
    } catch {
      return null
    }
  }, [identity, myProfile.displayName, profilePics])

  const persistReport = useCallback((postId: string, reason: string) => {
    if (!identity) return
    orbitFetch(`/api/posts/${postId}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'inappropriate', reason }),
    }, identity).catch(() => { })
  }, [identity])

  // Unified report for any content type. Reporting hides the item instantly.
  const reportTarget = useCallback((targetType: string, targetId: string, reason?: string) => {
    if (!identity) return
    // A peer-replicated post has no node row to moderate: the report travels
    // as a signed operation and reaches the AUTHOR through the mesh. There is
    // no admin in a mesh — the author is the one who can act on it.
    const peerPost = feedPostsRef.current.find((p) => p.id === targetId)
    if (peerPost?.origin === 'peer') {
      void (async () => {
        try {
          const { sharedSocialOperationLog } = await import('./services/socialOperationLog')
          const { publishReport } = await import('./services/socialInteraction')
          await publishReport(identity, { targetType: 'post', targetId }, reason || '', sharedSocialOperationLog())
          toast('Reported. The author sees it — in a mesh there is no admin but the author.', 'info')
        } catch {
          toast('Could not send the report.', 'error')
        }
      })()
      return
    }
    toast('Reported. Content hidden until an admin reviews it.', 'info')
    orbitFetch('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_type: targetType, target_id: targetId, category: 'inappropriate', reason: reason || '' }),
    }, identity).catch(() => { })
  }, [identity, toast])

  /**
   * Delete a post, and say what actually happened.
   *
   * Three outcomes, because a post can be in three places:
   *  - `deleted`  the node confirmed the delete (or the row was already gone:
   *               a 404 IS the goal state, not a failure)
   *  - `local`    the node could not be reached and the post was never on one
   *               (a local/P2P post): removing it here IS the delete
   *  - `failed`   the node refused, or the transport failed for a post the node
   *               serves — the row stays and the user is told the truth
   *
   * The node is ALWAYS asked, whatever the local outbox says. An outbox entry
   * can read `pending` while its row is already on the node (the flush
   * registered it a moment before the local state advanced), and treating that
   * as "local only" left the row on the node — so the next snapshot brought the
   * post back. One request covers every case: 404 means "not on a node", which
   * is the goal state for a local post.
   *
   * This used to return a bare boolean, so a local-only post reported a failure
   * and the profile toasted "Could not delete the post" for something that had
   * actually been removed.
   */
  const deletePostOnServer = useCallback(async (postId: string): Promise<'deleted' | 'local' | 'failed'> => {
    if (!identity) return 'failed'
    // Purge every DURABLE local copy too. Removing only the React row is what
    // made a deleted post "come back on every restart": the stale feed snapshot
    // (`gmatch.feed.snapshot.v1:*`), the P2P gallery mirror and IndexedDB still
    // held it, so the next boot re-hydrated it.
    const purgeLocal = () => {
      try {
        const snap = readCachedFeed(identity.orbitId);
        if (snap) writeCachedFeed(identity.orbitId, snap.posts.filter((p) => p.id !== postId));
      } catch { /* cache unavailable */ }
      try {
        const g = JSON.parse(localStorage.getItem('orbit_p2p_gallery') || '[]');
        if (Array.isArray(g)) {
          localStorage.setItem('orbit_p2p_gallery', JSON.stringify(g.filter((x: any) => x?.id !== postId)));
        }
      } catch { /* private mode */ }
      void deleteObject(postId).catch(() => { /* not in IndexedDB */ });
    };
    // Tombstone the post in durable storage AND in the React copy of the
    // tombstone set, in ONE place. The feed projection takes that set as a
    // plain argument (so it stays pure), and this callback is where every
    // delete routes through — so the row is dropped from the timeline AND the
    // profile immediately, and the tombstone survives the next launch.
    const forget = (id: string) => {
      tombstonePost(id);
      setDeletedPostIds(prev => new Set(prev).add(id));
      // The node snapshot changed, so every cached GET of the posts
      // collection is stale. Without this the 3s response cache still served
      // the deleted row: the tombstone masked it in the UI, but the next
      // refresh re-seeded `serverPosts`/`myProfilePosts` with a post the
      // node had already removed.
      invalidateCache('/api/posts');
    };
    // The local outbox row must never be registered again, so it goes first.
    // It is NOT a reason to skip the node: the flush can have registered the
    // post on the node a moment before the local state advanced to
    // 'replicated', and a `pending`/`local` entry whose row IS on the node is
    // exactly how a deleted post came back on the next snapshot.
    try {
      const { removeOutboxEntry } = await import('./services/postOutbox')
      removeOutboxEntry(postId)
    } catch { /* outbox unavailable (private mode): the node call below still runs */ }
    try {
      const nodeBacked = nodePostIdsRef.current.has(postId)
      let res = await orbitFetch(`/api/posts/${postId}`, { method: 'DELETE' }, identity)
      // A busy/waking node can answer 503/408/425/429 on a delete that would
      // otherwise succeed: retry once before reporting failure.
      if ([503, 408, 425, 429].includes(res.status)) {
        await new Promise((r) => setTimeout(r, 300))
        res = await orbitFetch(`/api/posts/${postId}`, { method: 'DELETE' }, identity)
      }
      const outcome = deleteOutcomeForStatus(res.status, { nodeBacked })
      logger.warn(`[App] DELETE /api/posts/${postId} -> ${res.status} ${outcome} (nodeBacked=${nodeBacked})`)
      if (outcome === 'failed') {
        // The node never confirmed: keep the row so the user sees the truth
        // instead of a tile that reappears on the next refresh.
        return 'failed'
      }
      if (outcome === 'local') {
        logger.warn('[App] DELETE /api/posts/:id unreachable; treating local post as removed', res.status)
      }
      setServerPosts(prev => prev.filter(p => p.id !== postId))
      purgeLocal()
      forget(postId)
      return outcome
    } catch (err) {
      // The node could not be reached at all (no status to map). Same rule as
      // a 503: a post this node does not serve has no row to wait for, so it
      // IS deleted here; a post the node serves keeps its row and the user is
      // told the truth.
      const nodeBacked = nodePostIdsRef.current.has(postId)
      logger.warn('[App] DELETE /api/posts/:id threw', err)
      if (nodeBacked) return 'failed'
      setServerPosts(prev => prev.filter(p => p.id !== postId))
      purgeLocal()
      forget(postId)
      return 'local'
    }
  }, [identity])

  // ─── Publish media (camera snapshots / in-feed creator) as a public post ───
  const publishPost = useCallback(async (mediaDataUrls: string[], caption: string, tags: string[]): Promise<boolean> => {
    if (!identity || mediaDataUrls.length === 0) return false
    try {
      let uploadedAny = false
      // One shared group key turns every uploaded image into a single
      // multi-image post (the server groups them in the feed).
      const postGroup = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `pg_${Date.now()}_${Math.random().toString(36).slice(2)}`
      const mediaUrls: string[] = []
      const mediaIds: string[] = []
      const mediaMimes: string[] = []
      let localPreviewUrl: string | null = null
      for (const dataUrl of mediaDataUrls) {
        const blob = dataUrlToBlob(dataUrl)
        const mime = blob.type || 'image/jpeg'
        const ext = (() => {
          if (mime.includes('video/mp4')) return 'mp4'
          if (mime.includes('video/webm')) return 'webm'
          if (mime.includes('video/ogg')) return 'ogv'
          if (mime.includes('video/quicktime')) return 'mov'
          if (mime.includes('image/png')) return 'png'
          if (mime.includes('image/gif')) return 'gif'
          if (mime.includes('image/webp')) return 'webp'
          return 'jpg'
        })()
        const file = new File([blob], `post_${Date.now()}.${ext}`, { type: mime })
        const { forgeMediaLocally } = await import('./services/mediaForge')
        const forged = await forgeMediaLocally(file, identity, {
          caption: caption.trim() || undefined,
          postCaption: caption.trim() || undefined,
          tags: tags.join(','),
          isPublic: true,
          postGroup,
          authorName: myProfile.displayName || undefined,
          durable: true,
        })
        if (forged?.id) {
          uploadedAny = true
          mediaIds.push(forged.id)
          mediaUrls.push(`/api/objects/${forged.id}`)
          mediaMimes.push(mime)
          // Instant tile: the blob URL renders with zero fetch while the
          // server row + swarm catch up. Session-local only.
          if (!localPreviewUrl && forged.localUrl) localPreviewUrl = forged.localUrl
        }
      }
      if (uploadedAny) {
        const primaryUrl = mediaUrls[0]
        // The id MUST be the real objectId the node registered, not a
        // synthetic `group_<uuid>`. The durable outbox rebuilds this same post
        // by objectId (localFeedPosts), so a synthetic id made the optimistic
        // tile and the rebuilt one two rows for one post — the duplicate that
        // appeared on every reload.
        const primaryId = mediaIds[0]
        const newPost: FeedPost = {
          id: primaryId,
          author_id: identity.orbitId,
          author_name: myProfile.displayName || 'You',
          author_avatar: profilePics[identity.orbitId] || null,
          url: primaryUrl,
          mime_type: mediaMimes[0] || 'image/jpeg',
          mediaUrls: mediaUrls.length > 1 ? mediaUrls : undefined,
          localPreviewUrl,
          caption: caption.trim() || undefined,
          tags: tags.map((t) => t.replace(/^#/, '').toLowerCase()).filter(Boolean),
          created_at: new Date().toISOString(),
          like_count: 0,
          comment_count: 0,
          sync_state: outboxStatesByGroup()[postGroup] || 'local',
        }
        // Prepend immediately so the new post appears on Latest with its
        // entrance animation, then reconcile with the authoritative feed.
        setServerPosts((prev) => {
          const seen = new Set(prev.map((p) => p.id))
          const fresh = newPost.id && !seen.has(newPost.id) ? [newPost] : []
          return [...fresh, ...prev]
        })
        // Bust the feed cache so reconciliation fetches the committed row
        // instead of re-serving the pre-publish snapshot over our prepend.
        invalidateCache('/api/posts')
        loadServerFeed()
        window.dispatchEvent(new CustomEvent('orbit-score-refresh'))
      }
      return uploadedAny
    } catch {
      return false
    }
  }, [identity, loadServerFeed, myProfile.displayName, profilePics])

  // ─── Server-side private messages (1:1 DMs) ───
  // Phase 3 durable publish: drive the persisted post outbox on boot and
  // whenever connectivity returns, so locally committed posts that never
  // reached the server (offline publish, timeout) replicate without user
  // action. Flush is idempotent (client objectId) and refreshes the feed once
  // something actually moved.
  useEffect(() => {
    if (!identity) return
    let cancelled = false
    const flush = async () => {
      const { flushPostOutbox, rearmMissingReplicated } = await import('./services/postOutbox')
      // A post replicated to a retired host is not on THIS node: re-arm it so
      // the flush registers it here instead of skipping it as replicated.
      await rearmMissingReplicated(identity).catch(() => { })
      const summary = await flushPostOutbox(identity).catch(() => null)
      if (cancelled || !summary) return
      if (summary.registered > 0 || summary.replicated > 0) {
        invalidateCache('/api/posts')
        loadServerFeed()
      }
    }
    void flush()
    window.addEventListener('online', flush)
    return () => {
      cancelled = true
      window.removeEventListener('online', flush)
    }
  }, [identity, loadServerFeed])

  // Sync badge: reflect each optimistic own-post's outbox state (local /
  // pending / replicated) without re-fetching. Reconciled server rows carry
  // no sync_state, so the badge disappears once the post is authoritative.
  //
  // Keyed by the outbox entry (objectId, or its group), not by a synthetic
  // `group_` id prefix: an optimistic tile now carries the real objectId so it
  // reconciles with the server row instead of being duplicated by it, and the
  // badge has to follow that same id.
  useEffect(() => {
    const apply = () => {
      const states = outboxStatesByGroup()
      setServerPosts((prev) =>
        prev.map((p) => {
          const own = states[p.id]
          if (own) return { ...p, sync_state: own }
          const g = (p as { postGroup?: string | null }).postGroup
          const gs = g ? states[g] : undefined
          return gs ? { ...p, sync_state: gs } : p
        }),
      )
    }
    apply()
    window.addEventListener('gmatch:post-outbox-changed', apply)
    return () => window.removeEventListener('gmatch:post-outbox-changed', apply)
  }, [])

  const [pmThreads, setPmThreads] = useState<{
    peer_id: string;
    peer_name?: string | null;
    last_id?: string;
    last_body?: string;
    last_sender_id?: string;
    last_created_at?: string;
  }[]>([])
  const [pmUnreadCount, setPmUnreadCount] = useState(0)

  // Arena badge: live players in queue + in match (presence — tracks live,
  // never "clears"). Rides the existing lobby poll, no new fetching.
  const gamesOnlineCount = useMemo(() => {
    const waiting = lobby.state?.waiting_count ?? 0;
    const inMatch = (lobby.liveMatches?.length ?? 0) * 2;
    return waiting + inMatch;
  }, [lobby.state?.waiting_count, lobby.liveMatches]);

  // Watch badge: people watching in public rooms (same list the room browser
  // polls; 60s is plenty for a "N watching" pill count).
  const [watchWatchingCount, setWatchWatchingCount] = useState(0);
  useEffect(() => {
    if (!identity || !settings.watchPartyEnabled) { setWatchWatchingCount(0); return }
    let dead = false
    const load = () => orbitFetch('/api/watchparty', {}, identity)
      .then((r) => (r.ok ? r.json() : null))
      .then((b: any) => {
        if (!dead && Array.isArray(b?.parties))
          setWatchWatchingCount(b.parties.reduce((s: number, p: any) => s + (Number(p.members) || 0), 0))
      })
      .catch(() => {})
    load()
    const t = setInterval(load, 60_000)
    return () => { dead = true; clearInterval(t) }
  }, [identity, settings.watchPartyEnabled])

  // Feed badge: posts created after the last feed visit (sync poll already
  // refreshes serverPosts off-tab). Baseline starts at the newest post of
  // this session's first visit — a reload must not flag the whole backlog.
  const [feedBaseline, setFeedBaseline] = useState<number | null>(null)
  useEffect(() => {
    if (mainView !== 'feed' && feedBaseline !== null) return
    const newest = feed.serverPosts.reduce((m, p) => {
      const t = Date.parse(String((p as any).created_at || ''))
      return Number.isFinite(t) && t > m ? t : m
    }, feedBaseline ?? 0)
    if (newest !== (feedBaseline ?? 0)) setFeedBaseline(newest)
  }, [mainView, feed.serverPosts, feedBaseline])
  const feedNewPostsCount = useMemo(() => {
    if (mainView === 'feed' || feedBaseline === null) return 0
    return feed.serverPosts.filter((p) => {
      const t = Date.parse(String((p as any).created_at || ''))
      return Number.isFinite(t) && t > feedBaseline
    }).length
  }, [mainView, feed.serverPosts, feedBaseline])

  // Blind-courier DM path (plan P3.3): inert on full nodes (legacy inbox),
  // active only when the API 404s /api/pm (official SITE).
  useServerHeartbeat(identity ?? null);
  // Presence, fed once here for the whole app. Mounted at the root rather than
  // inside a surface so the feed exists even when no list is on screen — a
  // profile opened from the arena used to have nothing to read and silently
  // fell back to whatever record the opener had. The hook is reference
  // counted, so a surface may also mount it without adding a second poll.
  usePresencePoll(identity ?? null);

  // Mesh reachability feeds the SAME presence store. A blind courier keeps no
  // roster, so "online" for a peer we hold a live channel to has to come from
  // the transport. Ingested as a fresh sighting; it decays by the store's own
  // 60s rule once the peer goes quiet.
  // Boot timeline: the mesh is a phase (the node answers, the socket is up).
  const meshReadyRef = useRef(false)
  useEffect(() => {
    if (!isWsConnected || meshReadyRef.current) return
    meshReadyRef.current = true
    window.gmatch?.bootMark?.('mesh:ready')
  }, [isWsConnected])
  const peerPresenceKey = peers.map((p) => p.id).filter(Boolean).join(',')
  useEffect(() => {
    if (!peerPresenceKey) return
    const seenAt = new Date().toISOString()
    ingestSnapshot(
      peers.filter((p) => p.id).map((p) => ({
        id: p.id,
        display_name: p.display_name,
        online: true,
        last_seen: seenAt,
      })),
    )
    // Intentional: keyed on the reachable id set, not the array identity.
  }, [peerPresenceKey])

  // A blind courier 404s every stateful route, so a game invite cannot be
  // minted there. Probe once: the action is disabled with the reason instead
  // of letting the click fail as a bare 404 toast.
  const [statefulNode, setStatefulNode] = useState<boolean | null>(null)
  useEffect(() => {
    // The probe is signed when an identity exists (a full node answers 200 and
    // the console stays clean; unsigned it answers 401 = mounted, which still
    // proves the route). Until the keypair hydrates, state stays null —
    // invites stay enabled and a click falls back to the honest toast.
    if (!identity) return
    let alive = true
    void hasStatefulRoutes(getApiBaseUrl(), identity).then((v) => { if (alive) setStatefulNode(v) })
    return () => { alive = false }
  }, [identity])
  const inviteUnavailableReason = statefulNode === false
    ? 'This node only relays sealed mail — game invites need a node that hosts matches.'
    : null
  usePendingJoinVerify(identity, toast);
  usePendingServerHost(identity ?? null, toast);
  // Global update toasts: the portable self-update runs whether or not the
  // Settings modal is open — nudge the user toward Install & Restart.
  useEffect(() => {
    const off = window.gmatch?.onUpdateStatus?.((s) => {
      if (s.phase === 'available' && s.version) toast(`gMatch ${s.version} is downloading. Finish it in Settings → Updates.`, 'info');
      else if (s.phase === 'ready' && s.version) toast(`gMatch ${s.version} is ready. Install & Restart in Settings → Updates.`, 'success');
    });
    return () => { off?.() };
  }, [toast]);

  // ─── Chat lane (extracted to hooks/useAppChat.ts) ───
  const {
    courier,
    courierIsTyping,
    meshSend,
    peerAddressable,
    groupMessagesByGroup,
    chatGroups,
    groupTransport,
    loadPmThreads,
    chatRooms,
    chatRoomMessages,
    openRoomChat,
    chatUnreadCount,
    dmUnreadByPeer,
    dmMentionByPeer,
    notificationCenter,
    openLocalNotification,
    markLocalNotificationsRead,
    markAllChatRead,
    loadPmMessages,
    sendPm,
    reportPmMessage,
    reportPmUser,
    deletePmMessage,
    deletePmForEveryone,
    editPmMessage,
    reactPmMessage,
    notifyPmTyping,
    deleteThread,
    loadPmHistory,
    previewRows,
    loadGroupMembers,
    loadGroupMessages,
    addGroupMembers,
    createGroup,
    sendGroupMessage,
    openAttachmentModal,
    closeAttachmentModal,
    handleAttachmentSuccess,
    handleGroupPickerSelect,
    leaveGroup,
  } = useAppChat({
    identity,
    settings,
    toast,
    notifications,
    users,
    usersRef,
    peers,
    nameRoster,
    myProfile,
    chatOpen,
    mainView,
    handleSetMainView,
    roomSeen,
    setRoomSeen,
    dmSeen,
    setDmSeen,
    seenScopeRef,
    stampDmSeen,
    pmPeer,
    setPmPeer,
    pmPeerId,
    pmMessagesByPeer,
    setPmMessagesByPeer,
    pmThreads,
    setPmThreads,
    pmUnreadCount,
    setPmUnreadCount,
    attachmentModal,
    setAttachmentModal,
    groupPickerOpen,
    setGroupPickerOpen,
    activeGroupId,
    setActiveGroupId,
    activeRoomId,
    setActiveRoomId,
    chatMessages,
    lobby,
    sendChatMessage,
  })

  const { isIdle } = useIdle(settings.idleTimeout, settings.idleEnabled);

  const sendPanelRef = useRef<SendPanelHandle>(null)
  const storyFileInputRef = useRef<HTMLInputElement>(null)

  

  

  const p2pItemsRef = useRef(p2pItems);
  const settingsRef = useRef(settings);
  const peersRef = useRef(peers);

  // Keep "latest value" refs in sync after commit (read only in async
  // handlers/effects, never during render).
  useEffect(() => {
    p2pItemsRef.current = p2pItems;
    settingsRef.current = settings;
    peersRef.current = peers;
  }, [p2pItems, settings, peers]);

  const loadUsers = useCallback(() => {
    if (!identity) return Promise.resolve();
    const currentPeers = peersRef.current;
    const seq = ++usersRequestRef.current;
    return orbitFetch('/api/users', {}, identity)
      .then(r => r.ok ? r.json() : [])
      .then((serverUsers: User[]) => {
        // Drop stale responses: a newer loadUsers() may have been issued while
        // this fetch was in flight — only the newest result may land.
        if (seq !== usersRequestRef.current) return;
        if (!Array.isArray(serverUsers)) serverUsers = [];
        const mergedMap = new Map<string, User>();
        for (const u of serverUsers) {
          mergedMap.set(u.id, u);
        }
        if (currentPeers && currentPeers.length > 0) {
          // Presence authority is the server: P2P sightings must never revive
          // or freeze a peer's online flag (stale swarm entries used to pin
          // leavers online forever). Swarm-only peers (heartbeat not yet
          // processed server-side) are admitted only while their sighting is
          // fresh, so they decay instead of lingering as ghosts.
          const now = Date.now();
          for (const p of currentPeers) {
            if (mergedMap.has(p.id)) continue;
            const seen = p.last_seen ? new Date(p.last_seen).getTime() : 0;
            if (seen > 0 && now - seen < 90_000) {
              mergedMap.set(p.id, { ...p, online: true });
            }
          }
        }
        if (identity) {
          let localName = ''
          try { localName = localStorage.getItem('orbit_display_name') || '' } catch { }
          const selfEntry = mergedMap.get(identity.orbitId);
          if (selfEntry) {
            selfEntry.online = true;
          } else {
            // Synthetic self-entry (the server's 100-row directory can omit
            // you). It is built from scratch every poll, so anything not seeded
            // here reads as NaN/0 in the top bar and the Store — and, worse,
            // "now created" is itself an unstable field. Carry the last known
            // balance/score forward instead of inventing them.
            const prior = findUserById(users, identity.orbitId);
            mergedMap.set(identity.orbitId, {
              id: identity.orbitId,
              publicKey: identity.publicKeyHex,
              encryptionPubKey: identity.encryptionPubHex,
              createdAt: prior?.createdAt || new Date().toISOString(),
              display_name: localName || prior?.display_name,
              online: true,
              last_seen: new Date().toISOString(),
              pfp_url: prior?.pfp_url,
              balance: prior?.balance ?? 0,
              score: prior?.score ?? 0,
              reputation: prior?.reputation ?? 0,
              // Follow counts too: without them the profile tab falls through
              // to a hardcoded 0 (or, worse, to likes_received) and never moves
              // for anyone outside the server's capped directory.
              followers_count: prior?.followers_count ?? 0,
              following_count: prior?.following_count ?? 0,
              posts_count: prior?.posts_count ?? 0,
              likes_received: prior?.likes_received ?? 0,
            } as User);
          }
        }
        const userList = Array.from(mergedMap.values());
        setUsers(prev => areUsersStructurallyEqual(prev, userList) ? prev : userList);

        setProfilePics(prev => {
          let updated = false
          const next = { ...prev }
          for (const u of userList) {
            if (u.pfp_url && next[u.id] !== u.pfp_url) {
              next[u.id] = u.pfp_url
              updated = true
            }
          }
          if (updated) {
            const capped = Object.fromEntries(Object.entries(next).slice(-MAX_PROFILE_PICS_IN_MEMORY))
            try { setSecureItem(pfpsKey(), JSON.stringify(capped)) } catch { }
            return capped
          }
          return prev
        })

        if (identity) {
          const selfUser = userList.find(u => u.id === identity.orbitId);
          let localName = '';
          try { localName = localStorage.getItem('orbit_display_name') || ''; } catch { }
          let localTags: string[] = [];
          try { localTags = JSON.parse(localStorage.getItem('orbit_tags') || '[]'); } catch { }
          if (!Array.isArray(localTags)) localTags = [];
          const serverName = selfUser?.display_name || '';
          const serverTags = selfUser?.tags || [];
          const lastSaved = lastSavedProfileRef.current;
          const localIsFresh = lastSaved !== null
            && lastSaved.displayName === localName;
          const serverDiffers = serverName !== localName || JSON.stringify(serverTags) !== JSON.stringify(localTags);

          let displayName: string;
          let tags: string[];
          let adoptedServer = false;
          if (!serverDiffers) {
            displayName = localName || serverName;
            tags = localTags.length > 0 ? localTags : serverTags;
          } else if (localIsFresh) {
            displayName = localName;
            tags = localTags;
          } else if (serverName) {
            displayName = serverName;
            tags = serverTags.length > 0 ? serverTags : localTags;
            adoptedServer = true;
          } else {
            displayName = localName || serverName;
            tags = localTags.length > 0 ? localTags : serverTags;
            if (localName) {
              saveUserProfile(identity, { display_name: localName, tags: localTags }).catch(() => { });
            }
          }

          if (adoptedServer && displayName && (displayName !== localName || JSON.stringify(tags) !== JSON.stringify(localTags))) {
            try {
              localStorage.setItem('orbit_display_name', displayName);
              localStorage.setItem('orbit_tags', JSON.stringify(tags));
            } catch { }
            try {
              window.dispatchEvent(new CustomEvent('orbit_profile_updated', { detail: { displayName, tags, source: 'sync' } }));
            } catch { }
          }
          const isAdmin = Boolean((selfUser as { is_admin?: boolean } | null)?.is_admin);
          // Server is truth for the avatar: adopt selfUser.pfp_url into
          // myProfile (previously prev.pfpUrl was kept forever, so a pfp
          // set on another device — or repaired server-side — never showed,
          // and a locally-cached data: URL survived after the server moved on).
          const serverPfp = typeof selfUser?.pfp_url === 'string' ? selfUser.pfp_url : '';
          if (serverPfp) {
            try {
              const cached = getSecureItem(pfpUrlKey()) || (() => { try { return localStorage.getItem(pfpUrlKey()) || '' } catch { return '' } })();
              if (cached !== serverPfp) {
                try { setSecureItem(pfpUrlKey(), serverPfp) } catch { }
                try { localStorage.setItem(pfpUrlKey(), serverPfp) } catch { }
              }
            } catch { /* best effort */ }
          }
          setMyProfile(prev => {
            const nextPfp = serverPfp || prev.pfpUrl;
            if (prev.displayName === displayName && JSON.stringify(prev.tags) === JSON.stringify(tags) && prev.isAdmin === isAdmin && prev.pfpUrl === nextPfp) return prev;
            return { displayName, tags, isAdmin, pfpUrl: nextPfp };
          });
        }
      })
      .catch(() => {
        const currentPeers = peersRef.current;
        if (currentPeers && currentPeers.length > 0) {
          setUsers(prev => areUsersStructurallyEqual(prev, currentPeers) ? prev : currentPeers);
        }
      });
  }, [identity]);

  // Publish loadUsers for the callbacks declared above it (toggleFollowUser).
  useEffect(() => { loadUsersRef.current = loadUsers; }, [loadUsers]);

  // Seamless world switch: the commit already invalidated caches and
  // re-dialed transports. Re-pull EVERY server-owned collection for the new
  // world and drop the old world's rows first — invalidating the HTTP cache
  // alone left the previous node's timeline, saved list and announcements on
  // screen until (or forever after) a new snapshot arrived. The feed
  // controller clears its own rows in its subscription (registered before
  // this one); local-first stores (identity, gallery, IndexedDB) are untouched.
  // loadUsers/loadSavedPosts carry their own stale-response guards.
  useEffect(() => subscribeApiBase(() => {
    invalidateCache();
    setServerSavedPosts([]);
    setAnnouncements([]);
    loadUsersRef.current?.();
    void loadServerFeedRef.current?.();
    void loadSavedPostsRef.current?.();
  }), []);

  // A follow event just landed (live WS broadcast from users.ts). My follower
  // count is a roster field, so refresh it instead of waiting for the 60-120s
  // poll. Also notifies UserProfileModal, which re-reads its own counts.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ follower_id?: string; followee_id?: string }>).detail;
      if (detail?.followee_id !== identity?.orbitId) return;
      invalidateCache('/api/users')
      loadUsers()
      window.dispatchEvent(new CustomEvent('orbit-profilesync'))
    }
    window.addEventListener('orbit-follow-event', handler)
    return () => window.removeEventListener('orbit-follow-event', handler)
  }, [loadUsers, identity?.orbitId])

  // Opening the profile tab must not show a count that is up to 120s stale.
  useEffect(() => {
    if (mainView !== 'profile' || !identity) return
    invalidateCache('/api/users')
    loadUsers()
  }, [mainView, identity?.orbitId])

  // New admin grant -> refresh /api/users so myProfile.isAdmin (Admin button) updates now.
  useEffect(() => {
    const handler = () => { invalidateCache('/api/users'); loadUsers(); };
    window.addEventListener('gmatch-admin-granted', handler);
    return () => window.removeEventListener('gmatch-admin-granted', handler);
  }, [loadUsers]);

  useEffect(() => {
    const onProfileUpdated = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.source === 'sync') return;
      const displayName = typeof detail?.displayName === 'string' ? detail.displayName : null;
      const tags = Array.isArray(detail?.tags) ? detail.tags : null;
      if (displayName === null || tags === null) return;
      lastSavedProfileRef.current = { displayName, tags };
    };
    const onProfileSync = () => { loadUsers(); };
    window.addEventListener('orbit_profile_updated', onProfileUpdated);
    window.addEventListener('orbit-profilesync', onProfileSync);
    return () => {
      window.removeEventListener('orbit_profile_updated', onProfileUpdated);
      window.removeEventListener('orbit-profilesync', onProfileSync);
    };
  }, [loadUsers]);

  // Profile tags auto-sync: the tags the user creates on their own posts
  // (in-game) are the live source of truth. Whenever they drift from the
  // stored profile tags, push the derived union back to the server so the
  // profile always reflects what the player actually uses in-game.
  useEffect(() => {
    if (!identity) return;
    const ownPosts = feed.serverPosts.filter(p => p.author_id === identity.orbitId);
    const derived = deriveProfileTags(ownPosts, myProfile.tags);
    if (JSON.stringify(derived) === JSON.stringify(syncedTagsRef.current)) return;
    syncedTagsRef.current = derived;
    if (JSON.stringify(derived) === JSON.stringify(myProfile.tags)) return;
    setMyProfile(prev => (JSON.stringify(prev.tags) === JSON.stringify(derived) ? prev : { ...prev, tags: derived }));
    saveUserProfile(identity, {
      display_name: myProfile?.displayName || identity.orbitId.slice(0, 8),
      tags: derived,
    }).catch(() => { });
  }, [feed.serverPosts, identity, myProfile.tags]);

  useEffect(() => {
    const onFeedNew = (e: Event) => {
      const post = (e as CustomEvent).detail as FeedPost;
      if (!post || !post.id) return;
      // A snapshot request may already be on the wire; remember the push so its
      // (older) response cannot swallow the post.
      rememberPushedPost(post);
      setServerPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        if (seen.has(post.id)) return prev;
        return [post, ...prev];
      });
      // Reconcile with the node so deletions and edits land too. The push is
      // remembered above, so an older snapshot cannot swallow the new post.
      forceRefreshFeed();
    };
    window.addEventListener('orbit-feed-new', onFeedNew);
    return () => window.removeEventListener('orbit-feed-new', onFeedNew);
  }, [forceRefreshFeed, rememberPushedPost]);

  useEffect(() => {
    const onScoreRefresh = () => { loadUsers(); };
    window.addEventListener('orbit-score-refresh', onScoreRefresh);
    return () => window.removeEventListener('orbit-score-refresh', onScoreRefresh);
  }, [loadUsers]);

  useEffect(() => {
    if (p2pItems && p2pItems.length > 0) {
      setItems((prev) => {
        const prevIds = new Set(prev.map(i => i.id))
        const itemMap = new Map<string, OrbitObject>();
        for (const item of prev) itemMap.set(item.id, item);
        for (const item of p2pItems) {
          const existing = itemMap.get(item.id);
          if (existing && !item.content_url && existing.content_url) {
            itemMap.set(item.id, { ...item, content_url: existing.content_url });
          } else {
            itemMap.set(item.id, item);
          }
          if (!prevIds.has(item.id) && item.owner_id !== identity?.orbitId) {
            notifiedIdsRef.current.add(item.id)
          }
        }
        const merged = Array.from(itemMap.values()).sort((a, b) => {
          const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
          const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
          return bTime - aTime;
        }).slice(0, MAX_GALLERY_ITEMS_IN_MEMORY);
        return areItemsStructurallyEqual(prev, merged) ? prev : merged;
      });
      setItemsLoading(false);
    }
  }, [p2pItems]);

  const loadGallery = useCallback(() => {
    if (!identity) return Promise.resolve();
    const currentP2pItems = p2pItemsRef.current || [];
    const currentSettings = settingsRef.current;

    return Promise.all([
      orbitFetch('/api/inbox', {}, identity).then(r => r.ok ? r.json() : []).catch(() => []),
      getAllObjects().catch(() => []),
    ]).then(([inboxItems, dbObjects]) => {
      const currentSettings = settingsRef.current
      const merged = mergeGalleryRows({
        inbox: Array.isArray(inboxItems) ? inboxItems : [],
        dbObjects,
        p2pItems: p2pItemsRef.current || [],
        canonicalCardMediaIds: new Set(canonicalCards.map((c) => c.mediaObjectId)),
        selfId: identity.orbitId,
        selfDisplayName: myProfile.displayName,
        directory: usersRef.current,
      })
      // Orphans (a p2p-obj- row no card references) are removed from IndexedDB;
      // legacy descriptor rows are re-saved so the recovered link persists.
      for (const id of merged.orphanIds) void deleteObject(id)
      for (const row of merged.recoveredRows) void saveObject(row).catch(() => { })
      const payloadList = merged.items

      setItems(prev => areItemsStructurallyEqual(prev, payloadList) ? prev : payloadList);
      setItemsLoading(false);

      if (previousCountRef.current > 0 && payloadList.length > previousCountRef.current) {
        const newest = payloadList[0];
        if (newest && newest.owner_id !== identity.orbitId) {
          const alreadyNotified = notifiedIdsRef.current.has(newest.id)
          if (!alreadyNotified) {
            if (currentSettings.autoOpenImages && typeof document !== 'undefined' && document.hidden) {
              // Only auto-open when the user is away at arrival so it never
              // hijacks active navigation.
              setExpandedItemId(newest.id);
            }
          }
        }
      }
      previousCountRef.current = payloadList.length;

      // Check for remote wallpaper updates if enabled in settings
      if (currentSettings.allowRemoteWallpaper && payloadList.length > 0) {
        const wallpaperItem = payloadList.find(i => i.owner_id !== identity?.orbitId && (i.mime_type === 'image/wallpaper' || (i as { is_wallpaper?: boolean }).is_wallpaper));
        if (wallpaperItem) {
          const itemUrl = wallpaperItem.content_url || `/api/objects/${wallpaperItem.id}`;
          if (itemUrl !== currentSettings.wallpaperUrl) {
            updateSettings('wallpaperUrl', itemUrl);
            updateSettings('wallpaperPreset', 'remote');
            updateSettings('wallpaperSlideshow', false);
            updateSettings('wallpaperMime', wallpaperItem.mime_type === 'image/wallpaper' ? 'image/jpeg' : (wallpaperItem.mime_type || 'image/jpeg'));
          }
        }
      }
    })
      .catch((err) => {
        logger.warn('Error 477a', err);
        const payloadList = p2pItemsRef.current || [];
        setItems(prev => areItemsStructurallyEqual(prev, payloadList) ? prev : payloadList);
        setItemsLoading(false);
      });
  }, [identity, updateSettings, toast, myProfile.displayName]);



  const loadCards = useCallback(() => {
    if (!identity) return Promise.resolve()
    return orbitFetch('/api/cards', {}, identity)
      .then(async res => {
        if (!res.ok) throw new Error(await res.text())
        return res.json()
      })
      .then((data: { cards?: CanonicalCard[] }) => {
        const list = Array.isArray(data?.cards) ? data.cards : []
        setCanonicalCards(prev => (prev.length === list.length && prev.every((c, i) => c.id === list[i].id && c.updatedAt === list[i].updatedAt) ? prev : list))
      })
      .catch((err) => {
        logger.warn('Error 478a', err)
      })
  }, [identity])

  useEffect(() => {
    const onCardsRefresh = () => {
      loadCards();
      loadGallery();
    };
    window.addEventListener('orbit-cards-refresh', onCardsRefresh);
    return () => window.removeEventListener('orbit-cards-refresh', onCardsRefresh);
  }, [loadCards, loadGallery]);

  // A keepsake that lands (from a KO persist, a retry, or a save action) carries
  // its bytes into the IndexedDB object store. The feed and profile local rows
  // are built from that store via loadGallery(), so without this listener a new
  // keep only appeared after an unrelated gallery refresh — typically the user
  // visiting the Vault tab. Reload on the event so posts appear immediately.
  useEffect(() => {
    const onKeep = () => { void loadGallery() };
    window.addEventListener('orbit-keepsake-updated', onKeep);
    return () => window.removeEventListener('orbit-keepsake-updated', onKeep);
  }, [loadGallery]);

  // Retry keeps whose first persist failed even when the Vault tab is never
  // opened. The Vault view owns its own mount-time sweep; this is the app-level
  // backstop, once per session per keep, on boot + focus. A keep that stays
  // failed (source gone) is left honest — no fabricated "persisted" badge.
  const failedKeepRetried = useRef(new Set<string>())
  useEffect(() => {
    if (!identity) return
    let cancelled = false
    const sweep = () => {
      const pending = useIdleGame.getState().gallery.filter(
        (g) => g.url && (g.saveState === 'failed' || g.saveState === 'downloading') && !failedKeepRetried.current.has(g.id),
      )
      if (!pending.length) return
      void import('./components/grid/IdleGalleryView').then(({ retryKeepsake }) => {
        if (cancelled) return
        let i = 0
        const next = () => {
          const g = pending[i++]
          if (!g) return
          failedKeepRetried.current.add(g.id)
          void retryKeepsake(g).finally(next)
        }
        next()
      }).catch(() => {})
    }
    sweep()
    window.addEventListener('focus', sweep)
    return () => { cancelled = true; window.removeEventListener('focus', sweep) }
  }, [identity])

  // Peer-online / foreground reconcile: re-pull the feed, re-arm media that
  // failed while no seeder was around, and hand this install's OWN posts to the
  // swarm. One bounded wave per 15s per identity (autoReplicateOwnPosts), via
  // the SAME outbox flush and operation log the publish path uses — no second
  // sender, no storm, no claim that a hand-off was delivered.
  useEffect(() => {
    if (!identity) return
    const reconcile = createBackgroundReconcile({
      identity,
      now: () => Date.now(),
      hidden: () => typeof document !== 'undefined' && document.hidden,
      dispatchRetry: () => window.dispatchEvent(new Event(MEDIA_RETRY_EVENT)),
      refreshFeed: () => { void forceRefreshFeed() },
      loadCards,
    })
    window.addEventListener(PEER_ONLINE_EVENT, reconcile)
    window.addEventListener('focus', reconcile)
    document.addEventListener('visibilitychange', reconcile)
    const interval = window.setInterval(reconcile, 60_000)
    return () => {
      window.removeEventListener(PEER_ONLINE_EVENT, reconcile)
      window.removeEventListener('focus', reconcile)
      document.removeEventListener('visibilitychange', reconcile)
      window.clearInterval(interval)
    }
  }, [identity, forceRefreshFeed, loadCards])

  // Local vault backfill (opt-in): pin gallery keeps + card media to disk in
  // the background whenever the vault is on. Session-idempotent — only new
  // URLs hit the network; lookups never write.
  const idleGallery = useIdleGame((s) => s.gallery);
  // Clicker layout pill lives on the bar (was a toolbar row in GoonPanel).
  const idleViewMode = useIdleGame((s) => s.viewMode);
  const setIdleViewMode = useIdleGame((s) => s.setViewMode);
  useEffect(() => {
    if (!settings.localVault) return;
    const urls = new Set<string>();
    // Prioritize newest keepsakes first so recently collected images pin immediately
    for (let i = idleGallery.length - 1; i >= 0; i--) {
      const g = idleGallery[i];
      if (g.url) urls.add(g.url);
    }
    for (const c of myCards) if (c.content_url) urls.add(c.content_url);
    // Feed media too: the backfill used to cover only gallery keeps + cards,
    // so feed posts (and their videos) were never pinned and stayed missing
    // from the vault. vaultPin is session-idempotent, so re-running on feed
    // updates costs nothing.
    // Resolve FIRST: feed media arrives as a relative /api/objects/<id>
    // (and lobby endpoints), so the old /^https?:/ test silently dropped
    // every server-hosted post — images and videos never reached the vault.
    // resolveMediaUrl turns those into absolute URLs; public objects
    // (is_public=1) are readable anonymously, which is what the vault
    // fetcher does. Direct http(s) URLs pass through unchanged.
    for (const p of feedPosts) {
      const u = resolveMediaUrl(p.url);
      if (/^https?:/i.test(u)) urls.add(u);
      for (const m of p.media || []) {
        const mu = resolveMediaUrl(m.url);
        if (/^https?:/i.test(mu)) urls.add(mu);
      }
    }
    // Stories & profile avatars too: ensure offline access
    for (const s of stories) {
      if (s.content_url) {
        const su = resolveMediaUrl(s.content_url);
        if (/^https?:/i.test(su)) urls.add(su);
      }
      if (s.pfp_url) {
        const pu = resolveMediaUrl(s.pfp_url);
        if (/^https?:/i.test(pu)) urls.add(pu);
      }
    }
    for (const u of users) {
      if (u.pfp_url) {
        const pu = resolveMediaUrl(u.pfp_url);
        if (/^https?:/i.test(pu)) urls.add(pu);
      }
    }
    if (urls.size === 0) return;
    void mapLimit([...urls], 3, (u) => vaultPin(u).then(() => undefined));
  }, [settings.localVault, idleGallery, myCards, feedPosts, stories, users]);

  // Story preload: warm the media for the stories the user is about to tap.
  // Opening the tray used to start a cold signed fetch + decrypt per story, so
  // the first tap always paid the full latency (and a 6s unavailability
  // watchdog could outlast a 5s story). prefetchObject runs the exact same
  // resolution + LRU path as a real mount and dedupes against it, so a
  // prefetched story costs nothing extra when it renders.
  useEffect(() => {
    if (!identity || stories.length === 0) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    // Only the head of the tray: these are the ones a tap can reach instantly.
    //
    // The key is subtle, because a story's media can live in three places:
    //  1. /api/objects/<id>  -> prefetch that (normalizeCardId maps it onto the
    //     same cache key the viewer uses, so the prefetch dedupes for real).
    //  2. a magnet:/urn: descriptor (zero-media P2P) or nothing at all -> the
    //     bytes are fetched BY s.id. Never by content_url: a magnet in a path
    //     is truncated at its `?`, so the node was asked for the id "magnet:",
    //     404'd, and the story died.
    //  3. an external http(s)/data: URL -> the viewer loads it directly and
    //     there is nothing to warm. Prefetching s.id here 404s on an object
    //     that never existed, and the 404 handler prunes the story row.
    const warm = stories
      .slice(0, STORY_PREFETCH_COUNT)
      .map((s) => {
        const url = s.content_url || '';
        if (/^(https?:|data:|blob:)/i.test(url)) return null;
        if (url.startsWith('/api/objects/')) return url;
        return s.id;
      })
      .filter((v): v is string => typeof v === 'string' && v.length > 0);
    if (warm.length === 0) return;
    // mapLimit paces the signed fetches so a 200-row tray cannot stampede the
    // node (nor blow the RAM tripwires in perf.spec.ts).
    void mapLimit(warm, STORY_PREFETCH_CONCURRENCY, async (target) => {
      prefetchObject(target, identity)
      // Yield so the concurrency cap is real work, not just N queued calls.
      await new Promise((r) => setTimeout(r, 0))
    });
  }, [identity, stories]);


  // Prune dead 404 content when notified
  useEffect(() => {
    const handle404 = (e: Event) => {
      const customEvent = e as CustomEvent<{ cardId?: string }>
      const id = customEvent.detail?.cardId
      if (!id) return
      // Only a real id can name a row we own. A descriptor (magnet/urn/URL)
      // compares unequal to every story/item id anyway, but it would still
      // fire a delete against a key that never existed.
      if (!isRequestableObjectId(id)) return
      setItems(prev => prev.filter(item => item.id !== id))
      setStories(prev => prev.filter(story => story.id !== id))
      deleteObject(id).catch(() => { })
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('orbit-object-404', handle404)
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('orbit-object-404', handle404)
      }
    }
  }, [])

  // Stories self-purge: prune expired stories from state so they vanish from the
  // UI even before the next server refetch (8h TTL).
  useEffect(() => {
    if (stories.length === 0) return
    const id = setInterval(() => {
      setStories(prev => {
        const pruned = prev.filter(s => {
          if (!s.expires_at) return true
          const exp = new Date(s.expires_at).getTime()
          return Number.isFinite(exp) && exp > Date.now()
        })
        return pruned.length === prev.length ? prev : pruned
      })
    }, 30000)
    return () => clearInterval(id)
  }, [stories.length])

  const handleAddStory = async (file: File) => {
    try {
      const { forgeMediaLocally } = await import('./services/mediaForge')
      const forged = await forgeMediaLocally(file, identity!, {
        isPublic: false,
        isStory: true,
      })
      if (!forged?.id) {
        toast('Story upload failed. Try again.', 'error')
        return
      }
      loadStories()
      setShowStoryModal(false)
      loadUsers()
      loadGallery()
    } catch (err) {
      logger.error(err)
      toast('Story upload failed. Try again.', 'error')
    }
  }

  // Share media (either from an API object or direct URL) to story or feed.
  const shareMediaAs = useCallback(async (media: { url: string; tags?: string[]; name?: string }, mode: 'story' | 'repost') => {
    if (!identity) return
    if (mode === 'repost') {
      openCreatePostWithMedia(media)
      return
    }
    try {
      let blob: Blob
      if (media.url.startsWith('data:')) {
        blob = dataUrlToBlob(media.url)
      } else {
        const res = media.url.startsWith('/api/')
          ? await orbitFetch(media.url, {}, identity)
          : await fetch(media.url)
        if (!res.ok) {
          toast('Could not load the image', 'error')
          return
        }
        blob = await res.blob()
      }
      const mime = blob.type || 'image/jpeg'
      const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : mime.includes('mp4') ? 'mp4' : 'jpg'
      await handleAddStory(new File([blob], `story_${Date.now()}.${ext}`, { type: mime }))
      toast('Added to your story', 'success')
    } catch {
      toast('Story upload failed', 'error')
    }
  }, [identity, toast, handleAddStory, openCreatePostWithMedia])

  // Gallery quick actions from the context menu: pull the object's bytes
  // once, then reuse the existing story/post upload paths.
  const shareObjectAs = useCallback((item: { id: string }, mode: 'story' | 'repost') => {
    if (mode === 'repost') {
      openCreatePostWithMedia({ url: `/api/objects/${item.id}`, tags: (item as any).tags })
      return
    }
    return shareMediaAs({ url: `/api/objects/${item.id}`, tags: (item as any).tags }, mode)
  }, [shareMediaAs, openCreatePostWithMedia])

  const fetchAnnouncements = useCallback(() => {
    if (!identity) return Promise.resolve()
    return orbitFetch('/api/announcements', {}, identity)
      .then(r => r.ok ? r.json() : [])
      .then((data: { id: string; message: string; created_at: string; created_by_name: string | null }[]) => {
        const list = Array.isArray(data) ? data : []
        setAnnouncements(prev => areAnnouncementsStructurallyEqual(prev, list) ? prev : list)
      })
      .catch(() => { })
  }, [identity])

  /** The node serves the NEWEST active announcement only. */
  const announcement = announcements[0] ?? null;

  // Identity-scoped caches drop their contents when the identity CHANGES: a
  // snapshot read for account A must never render under account B. The first
  // resolution is not a switch — resetting then bumped the request sequence and
  // cancelled the controller's just-started boot load, which is why the feed
  // only populated after a navigation/focus triggered another read.
  const feedIdentityRef = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    const previous = feedIdentityRef.current
    feedIdentityRef.current = identity?.orbitId
    // No previous identity means the store has only just resolved (or we were
    // signed out): there is no old timeline to drop, so leave the boot read —
    // and the cached rows it may already be revalidating — alone.
    if (previous == null || previous === identity?.orbitId) return
    resetFeed()
  }, [identity?.orbitId, resetFeed])

  // Initial mount effect - show skeletons only once
  useEffect(() => {
    if (!identity) return
    let cancelled = false
    setItemsLoading(true)
      ; (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (cancelled) return
          try {
            await Promise.all([
              loadUsers().catch(() => { }),
              loadGallery().catch(() => { }),
              loadCards().catch(() => { }),
              warmStoreData(identity).catch(() => { }),
              loadStories().catch(() => { }),
              fetchAnnouncements().catch(() => { }),
            ])
            return
          } catch {
            if (attempt < 2) await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)))
          }
        }
      })()
    return () => { cancelled = true }
  }, [identity, loadUsers, loadGallery, loadCards, loadStories, fetchAnnouncements]);

  // The first read and its boot retries live in useFeedController (one loader,
  // keyed on identity/sort). This block used to double-fire here and then stop
  // after one failed read: a repeated failure causes no state re-render, so an
  // effect keyed on status/feedPosts never scheduled the next retry.

  // ONE boot screen. The static `#boot` cover (index.html) stays up until the
  // app has something real to show, then lifts — exactly once. This is what
  // removes the old duplicate: the cover used to be torn down two frames after
  // mount regardless, so the feed's own "Loading the feed…" (or an empty,
  // not-yet-loaded timeline) flashed as a SECOND, different loading screen.
  // Now the brand splash carries the live status (node → identity → feed) and
  // hands straight over to a feed that is ready, offline or genuinely empty.
  // A first run / signed-out identity has no feed to await, so it lifts as soon
  // as the identity is known (the age gate / onboarding is the app itself).
  useEffect(() => {
    if (!isLoaded) return
    if (!identity) { markBootReady(); return }
    if (feedStatus === 'ready' || feedStatus === 'offline' || feedStatus === 'error') {
      markBootReady()
    }
  }, [isLoaded, identity, feedStatus]);

  useEffect(() => {
    if (!identity) return
    void loadFollowing()
  }, [identity, loadFollowing]);

  // Open shared-image links (`/?view=<id>`) in the lightbox once items load
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const viewId = params.get('view')
    if (!viewId) return
    let tries = 0
    const t = setInterval(() => {
      tries++
      if (items.some(i => i.id === viewId)) {
        clearInterval(t)
        setExpandedItemId(viewId)
      } else if (tries > 30) {
        clearInterval(t)
      }
    }, 300)
    return () => clearInterval(t)
  }, [items])

  // Event-driven & background sync effect
  useEffect(() => {
    if (!identity) return
    orbitFetch('/api/users/heartbeat', { method: 'POST' }, identity).catch(() => { })

    if (isWsConnected) {
      logger.log('[ORBIT Sync] WebSocket connected. Running silent background sync...')
      loadUsers()
      loadGallery()
      loadStories()
      fetchAnnouncements()
      loadServerFeed()
      loadFollowing()
    }

    const checkWebRTCOffers = async () => {
      try {
        const offers = await pollOffers(identity)
        // Only process the first 3 offers at a time to avoid RTCPeerConnection exhaustion
        const limited = offers.slice(0, 3)
        for (const offer of limited) {
          logger.log('[ORBIT WebRTC] Found pending WebRTC offer signal from:', offer.sender_id, 'Offer ID:', offer.id)
          const peer = new OrbitPeer()
          // Watchdog: close if no progress for 5 minutes
          let watchdog: ReturnType<typeof setTimeout> | null = setTimeout(() => {
            logger.warn('[ORBIT WebRTC] Transfer watchdog expired, closing peer', offer.id)
            peer.close()
          }, 300_000)
          const resetWatchdog = () => {
            if (watchdog) clearTimeout(watchdog)
            watchdog = setTimeout(() => {
              logger.warn('[ORBIT WebRTC] Transfer watchdog expired, closing peer', offer.id)
              peer.close()
            }, 300_000)
          }
          peer.onProgress = (received, total) => {
            resetWatchdog()
            const pct = total > 0 ? Math.round((received / total) * 100) : 0
            setTransferProgress(`Receiving via P2P: ${pct}%`)
          }
          peer.onComplete = async (blob, meta) => {
            if (watchdog) clearTimeout(watchdog)
            setTransferProgress(null)
            logger.log('[ORBIT WebRTC] WebRTC file transfer complete:', meta.name, 'Size:', meta.size_bytes)
            const buffer = await blob.arrayBuffer()
            const reader = new FileReader()
            reader.readAsDataURL(blob)
            reader.onloadend = () => {
              const dataUrl = reader.result as string
              const newItem: OrbitObject = {
                id: `p2p-wrtc-${Date.now()}`,
                owner_id: offer.sender_id,
                size_bytes: meta.size_bytes,
                mime_type: meta.mime_type || 'image/jpeg',
                created_at: new Date().toISOString(),
                content_url: dataUrl,
                display_name: usersRef.current.find((u) => u.id === offer.sender_id)?.display_name?.trim() || generateFallbackName(offer.sender_id),
                sender_pubkey: meta.sender_pubkey,
                sender_enc_pubkey: meta.sender_enc_pubkey,
              }
              saveObject({
                id: newItem.id,
                name: meta.name,
                mime_type: meta.mime_type,
                size_bytes: meta.size_bytes,
                owner_id: offer.sender_id,
                sender_pubkey: meta.sender_pubkey,
                sender_enc_pubkey: meta.sender_enc_pubkey,
                created_at: newItem.created_at,
                data: buffer,
                is_public: 0,
                is_story: 0,
                is_chat: 0,
              }).catch(() => {
                toast('Failed to save to local storage', 'error')
              })

              setItems(prev => [newItem, ...prev])
              peer.close()
            }
          }
          peer.onError = (err) => {
            if (watchdog) clearTimeout(watchdog)
            logger.warn('[ORBIT WebRTC] Peer error, closing:', err)
            peer.close()
          }
          try {
            await peer.acceptOffer(offer.id, identity)
          } catch (err) {
            if (watchdog) clearTimeout(watchdog)
            logger.warn('[ORBIT WebRTC] Failed to accept offer:', err)
            peer.close()
          }
        }
      } catch { }
    }

    const syncIntervalMs = isWsConnected ? 120_000 : 60_000
    const heartbeatIntervalMs = isWsConnected ? 30_000 : 20_000
    // Skip DB-heavy pollers while the tab is hidden; timers are also throttled
    // by the browser, so this removes the remaining background read load.
    const pageHidden = () => document.visibilityState === 'hidden'

    const heartbeatInt = setInterval(() => {
      if (pageHidden()) return
      orbitFetch('/api/users/heartbeat', { method: 'POST' }, identity).catch(() => { })
    }, heartbeatIntervalMs)

    const syncInt = setInterval(() => {
      if (pageHidden()) return
      loadUsers()
      loadGallery()
      loadStories()
      fetchAnnouncements()
      loadServerFeed()
      loadFollowing()
    }, syncIntervalMs)

    const offersInt = setInterval(() => {
      if (pageHidden()) return
      checkWebRTCOffers()
    }, isWsConnected ? 60_000 : 15_000)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        // Foreground burst: the heartbeat interval skips while hidden, so
        // announce immediately instead of sitting ghost-offline. loadUsers
        // follows to pick up who left/joined while away.
        orbitFetch('/api/users/heartbeat', { method: 'POST' }, identity).catch(() => { })
        loadUsers()
        loadGallery()
        loadStories()
        fetchAnnouncements()
        loadServerFeed()
        loadFollowing()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      clearInterval(heartbeatInt)
      clearInterval(syncInt)
      clearInterval(offersInt)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [identity, isWsConnected, loadUsers, loadGallery, loadStories, fetchAnnouncements, loadServerFeed, loadFollowing, toast])

  const visibleUsers = useMemo(() => {
    return users.filter(u => !blockedIds.includes(u.id))
  }, [users, blockedIds])

  // Single source of truth for the player count shown in the Header, the
  // Players Sidebar badge, and the floating right-edge trigger. Strict
  // `u.online` only — the API sets this to true when last_seen is within
  // 60s (apps/api/src/routes/users.ts:120). Drop the prior 15-min fallback
  // so the count never lists stale/idle users as "online".
  

  // Current node name for the Servers sidebar group. The API always answers
  // /api/servers/dashboard from whichever node this client is attached to.
  const [,setServerName] = useState('gmatch')
  useEffect(() => {
    if (!identity) return
    let alive = true
    orbitFetch('/api/servers/dashboard', { method: 'GET' }, identity)
      .then(async (res) => (res.ok ? res.json() : null))
      .then((d: any) => {
        if (alive && typeof d?.name === 'string' && d.name.trim()) setServerName(d.name.trim())
      })
      .catch(() => {})
    return () => { alive = false }
  }, [identity])

  // Hold Space to fade the interface while keeping the wallpaper visible.
  // Editable controls keep their native spacebar behavior.
  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      return target instanceof HTMLInputElement
        || target instanceof HTMLTextAreaElement
        || target instanceof HTMLSelectElement
        || target.isContentEditable
    }

    const clearDimmedState = () => setSpaceUiDimmed(false)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || isEditableTarget(event.target)) return
      event.preventDefault()
      setSpaceUiDimmed(true)
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') clearDimmedState()
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', clearDimmedState)
    document.addEventListener('visibilitychange', clearDimmedState)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', clearDimmedState)
      document.removeEventListener('visibilitychange', clearDimmedState)
    }
  }, [])

  const selectRandomUser = useCallback(() => {
    const candidates = visibleUsers.filter(u => !blockedIds.includes(u.id))
    if (candidates.length === 0) return
    const pick = candidates[Math.floor(Math.random() * candidates.length)]
    setSelectedIds(new Set([pick.id]))
    toast(`Selected ${pick.display_name?.trim() || 'Unknown User'}`, 'info')
  }, [visibleUsers, blockedIds])

  useKeyboardShortcuts({
    '?': () => setShowHelpModal(prev => !prev),
    'g': () => {
      const el = document.getElementById('gallery-section') || document.getElementById('workspace-gallery')
      el?.scrollIntoView({ behavior: 'smooth' })
    },
    'u': () => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('orbit-focus-user-search'))
      }
    },
    'r': () => { setItemsLoading(true); loadGallery(); toast('Refreshed gallery', 'info') },
    'n': selectRandomUser,
    'Ctrl+R': () => { setItemsLoading(true); loadGallery(); toast('Refreshed gallery', 'info') },
    'Ctrl+H': () => setShowHelpModal(prev => !prev),
    'Ctrl+Shift+C': () => {
      if (identity) {
        navigator.clipboard.writeText(identity.orbitId)
        toast('GMatch ID copied to clipboard', 'info')
      }
    },
  });

  const ITEMS_PER_PAGE = 18

  const filteredItems = useMemo(() => {
    // Canonical membership once (Phase 1): the cards grid renders MINTED
    // media only — unminted rows never reach the collection count or tiles.
    const canonicalMediaIds = new Set(canonicalCards.map((c) => c.mediaObjectId))
    const rawList = items.filter(item => galleryItemVisible(item, {
      canonicalMediaIds,
      blockedIds,
      galleryFilter,
      identityOrbitId: identity?.orbitId,
    }))

    const q = cardSearch.trim().toLowerCase()
    const typeFiltered = rawList.filter((item) => {
      if (cardTypeFilter === 'image') return !(item.mime_type || '').startsWith('video/')
      if (cardTypeFilter === 'video') return (item.mime_type || '').startsWith('video/')
      return true
    })
    const searchFiltered = q
      ? typeFiltered.filter((item) => {
        const caption = ((item as any).caption || '').toLowerCase()
        const name = ((item as any).name || '').toLowerCase()
        const id = (item.id || '').toLowerCase()
        return caption.includes(q) || name.includes(q) || id.includes(q)
      })
      : typeFiltered

    const seen = new Set<string>()
    const deduped = searchFiltered.filter(item => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })

    const canonicalMap = new Map<string, CanonicalCard>()
    for (const c of canonicalCards) {
      canonicalMap.set(c.mediaObjectId, c)
    }

    const mapped = deduped.map((item: any) => applyCanonicalCard(item, canonicalMap.get(item.id)))

    return mapped.sort((a: any, b: any) => {
      if (gallerySort === 'oldest') {
        return (new Date(a.created_at || 0).getTime()) - (new Date(b.created_at || 0).getTime())
      }
      if (gallerySort === 'likes') {
        return (Number(b.likes_count || 0)) - (Number(a.likes_count || 0))
      }
      if (gallerySort === 'score') {
        const v = (x: any) => Math.max(0, x.value ?? x.score ?? x.gacha_downloads_count ?? 0)
        return v(b) - v(a)
      }
      return (new Date(b.created_at || 0).getTime()) - (new Date(a.created_at || 0).getTime())
    })
  }, [items, canonicalCards, galleryFilter, gallerySort, cardSearch, cardTypeFilter, identity?.orbitId, blockedIds])

  const allViewerItems = useMemo(() => {
    const map = new Map<string, OrbitObject>()
    for (const item of items) {
      if (item?.id) map.set(item.id, item)
    }
    for (const story of stories) {
      if (story?.id) map.set(story.id, story)
    }
    for (const img of lobby.images) {
      if (!img?.id || !img.content_url) continue
      map.set(img.id, {
        id: img.id,
        owner_id: img.owner_id,
        size_bytes: 0,
        mime_type: img.mime_type || 'image/jpeg',
        created_at: img.created_at,
        caption: img.caption,
        content_url: img.content_url,
        display_name: img.owner_id === identity?.orbitId
          ? (myProfile.displayName || 'You')
          : (findUserById(users, img.owner_id)?.display_name?.trim() || 'Unknown User'),
        expires_at: img.expires_at,
      } as OrbitObject)
    }
    return Array.from(map.values())
  }, [items, stories, lobby.images, users, identity?.orbitId, myProfile.displayName])

  const myUser = useMemo(() => {
    return findUserById(users, identity?.orbitId)
  }, [users, identity?.orbitId])

  // Buy-me-a-coffee gate: accumulate in-match playtime locally + read the
  // server matchesTotal. Trigger when playtime ≥ 60min OR matches ≥ 12, with
  // a 30-day quiet period after "Maybe later" and a permanent suppression
  // after "Never ask again". The popup is fflushed to a single dismiss per
  // session via the gate's sessionRef so a moving target doesn't re-pop it.
  const inMatch = Boolean(lobby.state?.match)
  const matchesTotal = myUser?.matches_total ?? 0
  const { playtimeMs } = usePlaytime({ inMatch, matchesTotal, identityId: identity?.orbitId ?? null })
  const { showCoffee, triggerReason, dismiss: dismissCoffee } = useCoffeeGate(playtimeMs, matchesTotal)
  const [manualCoffeeOpen, setManualCoffeeOpen] = useState(false)

  const { page: galleryPage, setPage: setGalleryPage, totalPages, pageItems: paginatedItems } = usePagination(
    filteredItems,
    ITEMS_PER_PAGE,
    galleryFilter,
  )

  

  

  

  const handleBatchDownload = async () => {
    if (selectedGalleryIds.size === 0) return
    const targets = items.filter(i => selectedGalleryIds.has(i.id))
    toast(`Downloading ${targets.length} items…`, 'info')
    for (const item of targets) {
      try {
        const res = await orbitFetch(`/api/objects/${item.id}`, {}, identity!)
        if (res.ok) {
          const blob = await res.blob()
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `${item.id.substring(0, 8)}.jpg`
          a.click()
          URL.revokeObjectURL(url)
        }
      } catch (err) {
        logger.warn('[App] GET /api/objects/:id failed', err)
      }
    }
  }

  const toggleFavorite = useCallback(async (item: OrbitObject) => {
    if (!identity) return false
    const res = await orbitFetch(`/api/inbox/${item.id}/favorite`, { method: 'POST' }, identity)
    if (!res.ok) return false
    setItems(prev => prev.map(i => i.id === item.id ? { ...i, is_favorited: i.is_favorited === 1 ? 0 : 1 } : i))
    return true
  }, [identity])

  

  const handleBatchDelete = async () => {
    if (selectedGalleryIds.size === 0) return
    const targets = items.filter(i => selectedGalleryIds.has(i.id))
    if (targets.length === 0) return
    const owned = targets.filter(i => i.owner_id === identity?.orbitId)
    const received = targets.filter(i => i.owner_id !== identity?.orbitId)
    let msg = ''
    if (owned.length > 0 && received.length > 0) msg = `Delete ${owned.length} owned permanently and remove ${received.length} received from inbox?`
    else if (owned.length > 0) msg = `Delete ${owned.length} owned items permanently?`
    else msg = `Remove ${received.length} received items from your inbox?`
    if (!await confirm({
      title: "Confirm bulk delete",
      description: msg,
      confirmLabel: "Delete",
      tone: "danger",
    })) return
    let count = 0
    for (const item of owned) {
      try { await orbitFetch(`/api/objects/${item.id}`, { method: 'DELETE' }, identity!); count++ } catch { }
    }
    for (const item of received) {
      try { await orbitFetch(`/api/inbox/${item.id}/remove`, { method: 'POST' }, identity!); count++ } catch { }
    }
    setSelectedGalleryIds(new Set())
    toast(`Removed ${count} item(s)`, 'success')
    loadGallery()
  }

  

  const handleDelete = useCallback(async (item: OrbitObject) => {
    if (!await confirm({
      title: "Delete this payload permanently?",
      description: "The blob and any recipient entries will be removed. This cannot be undone.",
      confirmLabel: "Delete",
      tone: "danger",
    })) return
    if (!identity) return
    try {
      await deleteObject(item.id).catch(() => {});
      await orbitFetch(`/api/objects/${item.id}`, { method: 'DELETE' }, identity).catch(() => null);
      setItems(prev => prev.filter(i => i.id !== item.id))
      toast('Card deleted', 'success')
      loadGallery()
    } catch (err) {
      logger.error('Delete failed', err)
      toast('Failed to delete card', 'error')
    }
  }, [identity, toast, loadGallery])

  // A fresh array on every render is a fresh prop: the timeline would re-render
  // even when no group changed. The shape is the one the picker reads.
  const shareGroups = useMemo(
    () => chatGroups.map((g) => ({ id: g.id, name: g.name, member_count: g.member_count })),
    [chatGroups],
  );

  const onOpenNetwork = useStableCallback((userId: string) => openUserNetwork(userId));
  // Stable identities for everything the memoized timeline receives. An inline
  // arrow is a new reference on every App render, which makes `memo` on the
  // feed decorative: the whole column re-rendered for nothing. These read the
  // latest closure at call time, so there is no dependency array to drift.
  const onPingAttention = useStableCallback(() => { void pingAttention(); });
  const onAddStory = useStableCallback(() => setShowStoryModal(true));
  const onOpenStory = useStableCallback((userId: string) => {
    closeViewer();
    setMainView('feed');
    setStoryViewerUserId(userId);
  });
  const onActiveStoryClose = useStableCallback(() => setStoryViewerUserId(null));
  const onOpenPostCreator = useStableCallback(() => setShowCreatePostModal(true));
  const onFollowSuggestion = useStableCallback((id: string) => { void toggleFollowUser(id); });
  const onSelectUser = useStableCallback((uId: string) => {
    const target = findUserById(users, uId);
    if (target) {
      setSelectedProfileUser(target);
      return;
    }
    // Same silent no-op GamesView had: the roster is capped (100 rows
    // server-side) and a fresh peer may not be in it yet, so clicking a post
    // author's avatar did NOTHING. Fetch the row.
    if (!identity) return;
    void orbitFetch(`/api/users/${encodeURIComponent(uId)}`, {}, identity)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user?.id) setSelectedProfileUser(data.user as User);
      })
      .catch(() => { });
  });
  const onStartPm = useStableCallback((user: { id: string; display_name?: string }) => {
    const target = findUserById(users, user.id);
    setPmPeer(toChatPeer(target) || toChatPeer(user));
    handleSetMainView('messages');
  });
  const onOpenGameAd = useStableCallback((mode: string) => {
    // `mode` is one of the tab ids the card passes; the setter is the narrow
    // authority, so it casts once here instead of the prop lying.
    if (mode === 'coffee') {
      setManualCoffeeOpen(true);
    } else if (mode === 'store') {
      handleSetMainView('store');
    } else if (mode !== 'discord') {
      setGamesSubTab(mode as Parameters<typeof setGamesSubTab>[0]);
      setMainView('games');
    }
  });
  const onReportComment = useStableCallback((commentId: string) => reportTarget('post_comment', commentId));
  const onUserContext = useStableCallback((e: React.MouseEvent, userId: string, displayName: string) => {
    const u = findUserById(users, userId);
    openContextMenu('user', u || { id: userId, display_name: displayName })(e);
  });
  const onArchivePost = useStableCallback(async (id: string) => {
    if (!identity) return;
    try {
      const res = await orbitFetch(`/api/objects/${id}/archive`, { method: 'POST' }, identity);
      if (!res.ok) throw new Error(String(res.status));
      const { is_archived } = await res.json();
      setArchivedPostIds((prev) => {
        const next = new Set(prev);
        if (is_archived) next.add(id); else next.delete(id);
        return next;
      });
      toast(is_archived ? 'Post archived' : 'Post unarchived', 'info');
    } catch {
      toast('Archive failed. Try again.', 'error');
    }
  });
  const onDeletePost = useStableCallback(async (id: string) => {
    // One funnel for feed deletes. It used to fire deletePostOnServer without
    // awaiting it and toast success unconditionally, so a local-only or failed
    // delete still claimed "Post deleted". GMatchFeed also called the raw
    // deletePostOnServer alongside this, issuing the request twice.
    const result = await deletePostOnServer(id);
    if (result === 'failed') {
      toast('Could not delete the post', 'error');
      return;
    }
    setDeletedPostIds((prev) => new Set(prev).add(id));
    toast(result === 'local' ? 'Post removed from this device' : 'Post deleted', 'success');
  });
  const onRepostPost = useStableCallback((post: FeedPost) => {
    setRepostedPosts((prev) => [
      {
        ...post,
        id: `repost_${post.id}_${Date.now()}`,
        is_reposted: true,
        reposted_by: myProfile.displayName || 'You',
      },
      ...prev,
    ]);
  });

  /**
   * Edit a post's caption.
   *
   * The post lives in one of two places, and the route follows the post:
   *  - a NODE post is edited on the node (`PATCH /api/posts/:id`, owner-only);
   *  - a PEER-replicated post has no node row, so the edit is a signed
   *    `post.edit` operation in the durable log, replicated to peers.
   *
   * The caption is applied to the local lists on success, so the row updates
   * at once instead of waiting for the next refresh.
   */
  const onEditPost = useStableCallback((post: FeedPost) => {
    setEditingPost(post);
  });

  const onSavePostEdit = useStableCallback(async (caption: string) => {
    const post = editingPost;
    if (!post || !identity) return;
    setEditingPostSaving(true);
    try {
      const { postEditRoute, editPostCaptionOnNode, editPostCaptionAsOperation } = await import('./services/postEdit');
      let result;
      if (postEditRoute(post) === 'peer-operation') {
        const { sharedSocialOperationLog } = await import('./services/socialOperationLog');
        result = await editPostCaptionAsOperation(identity, post.id, caption, sharedSocialOperationLog());
      } else {
        result = await editPostCaptionOnNode(identity, post.id, caption);
      }
      if (!result.ok) {
        toast(result.error || 'Could not edit the post.', 'error');
        return;
      }
      const next = result.caption ?? '';
      setServerPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, caption: next } : p)));
      setMyProfilePosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, caption: next } : p)));
      // The local outbox copy of the post still carries the old caption. It is
      // what the tile renders BEFORE the node echoes the row back, and a
      // re-register would push that old text to the node — so it is synced
      // here, in the same place the node's copy is applied.
      try {
        const { updateOutboxCaption } = await import('./services/postOutbox');
        updateOutboxCaption(post.id, next);
      } catch { /* the outbox is best-effort: the node already has the edit */ }
      setEditingPost(null);
      toast('Post updated.', 'success');
    } catch {
      toast('Could not edit the post.', 'error');
    } finally {
      setEditingPostSaving(false);
    }
  });
  const onFeedSortChange = useStableCallback((mode: FeedSort) => {
    // The feed effect is keyed on `feedSort`; loading from here would close
    // over the OLD sort and re-fetch the previous ranking.
    setFeedSort(mode);
  });
  const onFeedLayoutChange = useStableCallback((layout: 'grid' | 'list') =>
    updateSettings('feedLayout', layout),
  );

  useMediaqSetup();

  if (!isLoaded) return <PageSkeleton />;

  const myPostTags = identity ? deriveProfileTags(feed.serverPosts.filter(p => p.author_id === identity.orbitId), []) : []

  // The dock is loose only while the Watch theater owns the whole viewport:
  // CSS drops --dock-h to 0 there and the island reuses its recessed reveal.
  // No new state — one derivation drives both the reservation and the pill.
  const dockLoose = mainView === 'watch' && watchExplicitFullscreen;

  return (
    <main id="main-content" data-dock-mode={dockLoose ? 'loose' : 'pinned'} className="h-[100dvh] max-h-[100dvh] min-h-0 w-full flex flex-col items-center justify-start relative overflow-hidden">
      <WallpaperBackground
        wallpaperBg={wallpaperBg}
        wallpaperFit={settings.wallpaperFit}
        wallpaperMime={settings.wallpaperMime}
        hideUiForWallpaper={hideUiForWallpaper}
        onRestore={() => setHideUiForWallpaper(false)}
      />

      {/* OfflineWarningBanner removed: the 3-day account-deletion policy it
          warned about no longer exists (data-integrity milestone). */}

      {/* Guided tour removed: first login opens the Help modal once. */}

      <div data-gmatch-underlay className={hideUiForWallpaper ? "opacity-0 pointer-events-none transition-opacity duration-150 w-full h-full min-h-0 flex flex-col items-center" : spaceUiDimmed ? "opacity-[0.15] pointer-events-none transition-opacity duration-150 w-full h-full min-h-0 flex flex-col items-center" : "transition-opacity duration-150 w-full h-full min-h-0 flex flex-col items-center"}>
        {!identity ? (
          <ErrorBoundary>
            <OnboardingFlow
              identity={null}
              initialProfile={myProfile}
              ensureIdentity={() => createIdentity()}

              tagSuggestions={myPostTags}
              toast={toast}
              onLogin={async (name, tags, customKey, pfpUrl) => {
                if (!customKey) throw new Error('Missing secret key');
                const res = loginWithExportedId(customKey);
                if (!res.success) throw new Error(res.error || 'Invalid secret key');
                if (typeof window !== 'undefined') {
                  const storedDisplayName = localStorage.getItem('orbit_display_name');
                  const effectiveName = (name && name.trim()) ? name.trim() : (storedDisplayName || '');
                  if (effectiveName) localStorage.setItem('orbit_display_name', effectiveName);
                  if (tags) localStorage.setItem('orbit_tags', JSON.stringify(tags.split(',').map(t => t.trim()).filter(Boolean)));
                  if (pfpUrl && res.identity?.orbitId) {
                    const targetId = res.identity.orbitId;
                    setProfilePics((prev) => {
                      const next = { ...prev, [targetId]: pfpUrl };
                      try { setSecureItem(pfpsKey(), JSON.stringify(next)) } catch { }
                      return next;
                    });
                    try { setSecureItem(pfpUrlKey(), pfpUrl) } catch { }
                    try { localStorage.setItem(pfpUrlKey(), pfpUrl); } catch { }
                    // Also sync to server
                    await saveUserProfile(res.identity, { pfp_url: pfpUrl }).catch(() => { });
                  }
                  setMyProfile({ displayName: effectiveName, tags: tags ? tags.split(',').map(t => t.trim()).filter(Boolean) : [], isAdmin: false, pfpUrl: pfpUrl || '' });
                }
                toast('Logged in.', 'success');
                loadUsers();
                loadGallery();
              }}
              onCreateAccount={async (name, tags, pfpUrl) => {
                const newId = await createIdentity();
                if (typeof window !== 'undefined') {
                  localStorage.setItem('orbit_display_name', name);
                  if (tags) localStorage.setItem('orbit_tags', JSON.stringify(tags.split(',').map(t => t.trim()).filter(Boolean)));
                  if (pfpUrl && newId?.orbitId) {
                    const targetId = newId.orbitId;
                    setProfilePics((prev) => {
                      const next = { ...prev, [targetId]: pfpUrl };
                      try { setSecureItem(pfpsKey(), JSON.stringify(next)) } catch { }
                      return next;
                    });
                    try { setSecureItem(pfpUrlKey(), pfpUrl) } catch { }
                    try { localStorage.setItem(pfpUrlKey(), pfpUrl); } catch { }
                  }
                  setMyProfile({ displayName: name, tags: tags ? tags.split(',').map(t => t.trim()).filter(Boolean) : [], isAdmin: false, pfpUrl: pfpUrl || '' });
                }
                if (newId) {
                  await saveUserProfile(
                    newId,
                    {
                      display_name: name,
                      tags: tags ? tags.split(',').map(t => t.trim()).filter(Boolean) : [],
                      bio: '',
                      pfp_url: pfpUrl || undefined,
                    },
                  );
                }
                // First login is silent: the shell appearing IS the feedback
                // (tonal toasts during first login were noise, B2).
                loadUsers();
                loadGallery();
              }}
              onProfileUpdated={(profile) => {
                setMyProfile((prev) => ({ ...prev, displayName: profile.displayName, tags: profile.tags, pfpUrl: profile.pfpUrl || prev.pfpUrl }));
              }}
              onComplete={() => {
                // Silent: first-login feedback is the app itself, not a toast.
              }}
            />
          </ErrorBoundary>
        ) : (
          <ErrorBoundary>
            <div className="app-glass relative z-10 w-full h-full min-h-0 bg-transparent text-retro-fg shadow-2xl flex flex-col overflow-hidden">
              <NativeHeaderBar />
              <NotificationSidebar
                open={notifOpen}
                onClose={() => setNotifOpen(false)}
                notifications={{
                  notifications: lobby.notifications,
                  invites: lobby.invites,
                  localItems: notificationCenter.localItems,
                  peerItems: notificationCenter.peerItems,
                  unreadCount: notificationCenter.unreadCount,
                  unreadByType: notificationCenter.unreadByType,
                  latestTitle: notificationCenter.latest?.title,
                  onMarkAllRead: () => { void lobby.markNotificationsRead(); },
                  onMarkRead: (ids) => { void lobby.markNotificationsRead(ids); },
                  onOpenTarget: handleOpenNotificationTarget,
                  onOpenLocalTarget: openLocalNotification,
                  onMarkLocalRead: markLocalNotificationsRead,
                  onRespondInvite: (id, accept) => { void lobby.respondToInvite(id, accept); },
                  onRespondBabecock: handleRespondBabecock,
                  onOpenBabecock: () => { setGamesSubTab('babecock'); setMainView('games'); },
                }}
              />
              <div className="flex-1 min-w-0 min-h-0 flex flex-row overflow-hidden relative">

                  <div ref={mainScrollRef} className="mobile-app-scroll flex-1 min-w-0 min-h-0 w-full flex flex-col relative z-10 overflow-y-auto styled-scrollbar pb-24">
                    <h1 className="sr-only">{`gMatch - ${typeof mainView === 'string' ? mainView.charAt(0).toUpperCase() + mainView.slice(1) : 'Home'}`}</h1>

                    {/* Modals & Config */}
                  {isIdle && settings.idleEnabled && (
                    <IdleOverlay items={items} identity={identity} onExit={() => { }} />
                  )}

                  {mainView !== 'game' && transferProgress && (
                    <div className="bg-retro-panel border border-retro-warning p-3 text-center text-xs text-retro-warning flex items-center justify-center gap-2">
                      <span className="w-2 h-2 bg-retro-warning flex-shrink-0" />
                      {transferProgress}
                    </div>
                  )}

                  {/* gMatch Main Feed View */}
                  {/* Guided tour removed: Help modal covers first-login guidance. */}
                  {mainView === 'feed' && (
                    <div className={isVisionJammed ? "relative" : ""}>
                      {isVisionJammed && (
                        <div className="mb-3 p-3 bg-danger/90 border border-danger/50 rounded-xl text-center text-xs font-bold text-danger-fg uppercase tracking-wider flex items-center justify-center gap-2">
                          <span>Your images are blurred &mdash; someone paid for a vision jam. It expires shortly.</span>
                        </div>
                      )}
                      <div className={isVisionJammed ? "blur-md select-none pointer-events-none transition duration-300" : ""}>
                        <div className="w-full max-w-6xl mx-auto px-3 sm:px-4 pt-3 sm:pt-4 flex flex-col gap-4 pb-[calc(var(--island-clearance)+1.25rem)]">
                          <AnnouncementBanner announcement={announcement} />

                          {/* ── Feed ── */}
                          <section className="module module-primary module-glass overflow-visible order-1">
                            {collapsedModules.feed && (
                              <div className="module-header flex items-center justify-between sticky top-0 z-20">
                                <span className="module-title">Timeline</span>
                                <button
                                  type="button"
                                  onClick={() => toggleModule('feed')}
                                  aria-label="Expand Timeline"
                                  className="p-1.5 rounded-lg text-retro-muted hover:text-retro-fg hover:bg-surface-interactive transition-colors cursor-pointer"
                                >
                                  <ChevronRight className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                            {!collapsedModules.feed && (
                              <GMatchFeed
                                identity={identity}
                                onPingAttention={onPingAttention}
                                posts={feedPosts}
                                stories={stories}
                                storiesLoading={storiesLoading}
                                followingIds={followingIds}
                                profilePics={profilePics}
                                onSendDm={sendPm}
                                onAddStory={onAddStory}
                                onOpenStory={onOpenStory}
                                activeStoryUserId={storyViewerUserId}
                                onActiveStoryClose={onActiveStoryClose}
                                onOpenPostCreator={onOpenPostCreator}
                                shareGroups={shareGroups}
                                onFollowSuggestion={onFollowSuggestion}
                                myProfileTags={myProfile.tags}
                                onSelectUser={onSelectUser}
                                users={users}
                                onStartPm={onStartPm}
                                onOpenGameAd={onOpenGameAd}
                                onPersistLike={persistLike}
                                onPersistSave={persistSave}
                                onPersistComment={persistComment}
                                onPersistReport={persistReport}
                                onReportComment={onReportComment}
                                onPublishPost={publishPost}
                                onForceRefresh={forceRefreshFeed}
                                feedStatus={feedStatus}
                                restoredFromCache={restoredFromCache}
                                onResolveMissingPost={resolvePostById}
                                onOpenNetwork={onOpenNetwork}
                                onUserContext={onUserContext}
                                onArchivePost={onArchivePost}
                                onDeletePost={onDeletePost}
                                onRepostPost={onRepostPost}
                                onEditPost={onEditPost}
                                onLoadMore={loadMoreFeedPosts}
                                isLoadingMore={isLoadingMoreFeed}
                                hasMore={hasMoreFeed}
                                feedSort={feedSort}
                                onFeedSortChange={onFeedSortChange}
                                feedLayout={settings.feedLayout}
                                onFeedLayoutChange={onFeedLayoutChange}
                              />
                            )}
                          </section>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* gMatch Direct Messages View: the desktop inline page is
                      the unified rooms chat (block above); the minimized
                      bubble remains for the mobile drawer path. */}
                  {mainView === 'messages' && !chatOpen && dmMinimized && (
                    <DmMinimizedView pmPeer={pmPeer} profilePics={profilePics} />
                  )}

                  {/* gMatch Profile View */}
                  {mainView === 'profile' && (
                    <ProfileView
                      identity={identity}
                      myUser={myUser}
                      profilePics={profilePics}
                      feedPosts={feedPosts}
                      savedPosts={savedPosts}
                      myCards={myCards}
                      repostedPosts={repostedPosts}
                      followingIds={followingIds}
                      myProfile={myProfile}
                      toast={toast}
                      setShowSettingsModal={setShowSettingsModal}
                      setFollowersModalState={setFollowersModalState}
                      setExpandedItemId={setViewerItem}
                      setMyProfile={setMyProfile}
                      setProfilePics={setProfilePics}
                      loadUsers={loadUsers}
                      setArchivedPostIds={setArchivedPostIds}
                      setDeletedPostIds={setDeletedPostIds}
                      deletePostOnServer={deletePostOnServer}
                      users={users}
                      onSendDm={sendPm}
                      onPersistLike={persistLike}
                      onPersistSave={persistSave}
                      onPersistComment={persistComment}
                      onRepostPost={onRepostPost}
                      onSelectUser={(uId) => {
                        const target = findUserById(users, uId);
                        if (target) setSelectedProfileUser(target);
                      }}
                      onOpenNetwork={(userId) => openUserNetwork(userId)}
                      shareGroups={chatGroups.map((g) => ({ id: g.id, name: g.name, member_count: g.member_count }))}
                      onEditPost={onEditPost}
                    />
                  )}

                  {/* gMatch Games & Arcade Hub */}
                  {mainView === 'games' && (
                    <GamesView
                      gamesSubTab={gamesSubTab}
                      setGamesSubTab={setGamesSubTab}
                      identity={identity}
                      myCards={myCards}
                      hasActiveDeck={hasActiveDeck}
                      users={visibleUsers}
                      profilePics={profilePics}
                      lobby={lobby}
                      toggleAutoQueue={toggleAutoQueue}
                      sendInvite={sendInvite}
                      soundEnabled={settings.soundEffects}
                      toast={toast}
                      setSelectedProfileUser={setSelectedProfileUser}
                      setLobbyLightboxUrl={setLobbyLightboxUrl}
                      setExpandedItemId={setViewerItem}
                      setPmPeer={setPmPeer}
                      setDmMinimized={setDmMinimized}
                      setMainView={setMainView}
                      setSpectateViewerItems={setSpectateViewerItems}
                      openCreateCardModal={openCreateCardModal}
                      navigateToDeckBuilder={navigateToDeckBuilder}
                      handleSetMainView={handleSetMainView}
                      onRepostImage={openCreatePostWithMedia}
                      onAddToStory={(m) => void shareMediaAs(m, 'story')}
                      onCreateCard={openCreateCardWithMedia}
                      onSetWallpaper={handleSetWallpaperTarget}
                    />
                  )}

                  {mainView === 'servers' && (
                    <div className="flex-1 min-h-0 w-full overflow-hidden">
                      {identity ? (
                        <ServersView
                          identity={identity as never}
                          toast={toast}
                          p2pPeers={peers}
                          roster={roster}
                          onSelectUser={(u) => {
                            const full = findUserById(users, u.id)
                            setSelectedProfileUser(full || u)
                          }}
                          profilePics={profilePics}
                          onServerJoined={() => { loadUsersRef.current?.(); }}
                          onWorldSwitch={(t) => setWorldSwitch(t)}
                        />
                      ) : (
                        <div className="p-6 text-xs text-retro-muted">Sign in to browse servers.</div>
                      )}
                      {worldSwitch && (
                        <WorldSwitchOverlay
                          target={worldSwitch}
                          onSettled={() => { setWorldSwitch(null); window.location.reload(); }}
                          onFail={async (reason) => {
                            setWorldSwitch(null);
                            // The committed switch's node never came up: put every
                            // pointer back on the world we left (host is never here).
                            try { await rollbackLastClientSwitch(); } catch { /* already back */ }
                            toast(reason, 'error');
                          }}
                        />
                      )}
                    </div>
                  )}

                  {/* Unified Rooms chat: sealed E2EE rooms + server groups +
                      lobby/queue/DMs in ONE surface (courier rooms only show
                      when courier mode is active). */}
                  {(mainView === 'rooms' || (mainView === 'messages' && !chatOpen && !dmMinimized)) && (
                    <div className="p-2 sm:p-4 h-full flex-1 flex flex-col min-h-0 overflow-hidden">
                      <div className="solid-panel flex-1 min-h-0 h-full w-full overflow-hidden flex flex-col rounded-xl shadow-2xl">
                        <GMatchDMs
                          identity={identity}
                          chatMessages={chatMessages}
                          pmMessages={pmPeer ? pmMessagesByPeer[pmPeerId] || [] : []}
                          activePmPeer={pmPeer ? { orbitId: pmPeerId, name: pmPeer.name || 'User' } : null}
                          // No `|| 'User'` fallback: a placeholder name is not a
                          // name, and resolveDisplayName treats it as such and
                          // falls through to the real sources.
                          peers={users.map((u) => ({ orbitId: u.id, name: u.display_name }))}
                          users={users}
                          threads={pmThreads}
                          profilePics={profilePics}
                          myDisplayName={myProfile.displayName || 'You'}
                          roster={roster}
                          groups={chatGroups.map((g) => ({ ...g, transport: groupTransport[g.id] }))}
                          groupMessages={groupMessagesByGroup}
                          activeGroupId={activeGroupId}
                          rooms={chatRooms}
                          activeRoomId={activeRoomId}
                          onSelectRoom={openRoomChat}
                          onCreateRoom={(name) => {
                            const r = courier.createRoom(name)
                            return r ? { id: r.id, name: r.name, ownerId: r.ownerId, members: r.members, epoch: r.epoch } : null
                          }}
                          onInviteRoom={courier.inviteToRoom}
                          onSayRoom={(roomId, text) => { void courier.sayInRoom(roomId, text) }}
                          onLeaveRoom={(roomId) => { courier.leaveRoom(roomId); if (activeRoomId === roomId) openRoomChat(null) }}
                          getRoomMessages={chatRoomMessages}
                          onSendMessage={sendChatMessage}
                          onSendPm={(peerId, text, replyToId, attachment, card) => { void sendPm(peerId, text, replyToId, attachment, card) }}
                          onSelectPeer={(p) => {
                            if (p) {
                              const found = findUserById(users, p.orbitId)
                              setPmPeer(toChatPeer(found) || toChatPeer({ orbitId: p.orbitId, name: p.name }))
                              if (p.orbitId !== 'global_lobby' && p.orbitId !== 'card_queue') loadPmMessages(p.orbitId)
                            } else {
                              setPmPeer(null)
                            }
                          }}
                          openWagerForPeerId={pendingWagerPeer}
                          onOpenWagerConsumed={() => setPendingWagerPeer(null)}
                          onReportMessage={reportPmMessage}
                          onReportUser={reportPmUser}
                          onDeleteMessage={(messageId, peerId) => { if (peerId) void deletePmMessage(messageId, peerId) }}
                          onDeleteForEveryone={deletePmForEveryone}
                          onEditMessage={editPmMessage}
                          onReactMessage={reactPmMessage}
                          onTyping={notifyPmTyping}
                          peerTyping={!!pmPeerId && courierIsTyping(pmPeerId)}
                          seenByPeer={dmSeen}
                          unreadByPeer={dmUnreadByPeer}
                          mentionByPeer={dmMentionByPeer}
                          inviteUnavailableReason={inviteUnavailableReason}
                          serverLaneReason={statefulNode === false
                            ? 'This node only relays sealed mail — lobby, queue and group chat need a node that hosts them. Direct messages and sealed rooms still work.'
                            : null}
                          onInviteToGame={(userId) => {
                            void (async () => {
                              const result = await sendInvite(userId)
                              if (result.ok) {
                                toast('Game invite sent', 'success')
                                return
                              }
                              const raw = result.error || 'Could not send the invite'
                              toast(
                                /404|not found/i.test(raw)
                                  ? 'This node does not host matches — the invite was not delivered.'
                                  : raw,
                                'error',
                              )
                            })()
                          }}
                          onCreateGroup={createGroup}
                          onOpenAttachment={openAttachmentModal}
                          onSendGroupMessage={(groupId, text, replyToId, attachment) => { void sendGroupMessage(groupId, text, replyToId, attachment) }}
                          onLeaveGroup={leaveGroup}
                          onLoadGroupMessages={loadGroupMessages}
                          onLoadGroupMembers={loadGroupMembers}
                          onAddGroupMembers={addGroupMembers}
                          onSelectGroup={setActiveGroupId}
                          onOpenProfile={(userId, userObj) => {
                            const t = findUserById(users, userId)
                            // Prefer the FRESHER sighting. The chat hub builds
                            // userObj from a 30s dashboard poll, while the roster
                            // entry's last_seen only moves when the roster poll
                            // commits — taking `t` unconditionally threw that
                            // fresher data away and produced the "online in the
                            // list, offline in the profile" split.
                            setSelectedProfileUser(fresherPresence(userObj, t) || ({ id: userId, display_name: generateFallbackName(userId) } as User))
                          }}
                          onOpenImage={(msg) => setViewerMessage(msg)}
                          onUserContext={(e, peerId, name) => {
                            const u = findUserById(users, peerId)
                            openContextMenu('user', u || { id: peerId, display_name: name })(e)
                          }}
                          onDeleteThread={deleteThread}
                          onBackToThreads={() => { setPmPeer(null); loadPmThreads() }}
                          onLoadHistory={loadPmHistory}
                        />
                      </div>
                    </div>
                  )}
                  {/* Babecock · Idle — gMatch workspace (plan D2/D5) */}
                  {mainView === 'grid' && (
                    <div className="flex-1 min-h-0 w-full">
                      <GridWorkspace
                        onRepostImage={openCreatePostWithMedia}
                        onAddToStory={(m) => void shareMediaAs(m, 'story')}
                        onCreateCard={openCreateCardWithMedia}
                        onSetWallpaper={handleSetWallpaperTarget}
                        onCloseForge={registerForgeClose}
                      />
                    </div>
                  )}



                  {/* Fullscreen Store (mirrors the game store as an independent view) */}
                  {mainView === 'store' && (
                    <StoreView
                      myUser={myUser}
                      identity={identity}
                      users={users}
                      profilePics={profilePics}
                      toast={toast}
                      onSetMainView={handleSetMainView}
                      onOpenFlash={() => setShowFlashModal(true)}
                      onSelectUser={openProfileById}
                      setActiveHack={setActiveHack}
                    />
                  )}

                  {/* Leaderboard & Babecock moved into Games Hub subtabs (removed as standalone views) */}

                  {/* Gallery Full-Width Grid View */}
                  {mainView === 'gallery' && (
                    <GalleryTabView
                      filteredItems={filteredItems}
                      itemsLoading={itemsLoading}
                      galleryFilter={galleryFilter}
                      setGalleryFilter={setGalleryFilter}
                      gallerySort={gallerySort}
                      setGallerySort={setGallerySort}
                      cardSearch={cardSearch}
                      setCardSearch={setCardSearch}
                      cardTypeFilter={cardTypeFilter}
                      setCardTypeFilter={setCardTypeFilter}
                      galleryPage={galleryPage}
                      setGalleryPage={setGalleryPage}
                      selectedGalleryIds={selectedGalleryIds}
                      setSelectedGalleryIds={setSelectedGalleryIds}
                      totalPages={totalPages}
                      paginatedItems={paginatedItems}
                      batchDownloading={batchDownloading}
                      handleDownloadAll={() => downloadAll(filteredItems)}
                      handleBatchDownload={handleBatchDownload}
                      handleBatchDelete={handleBatchDelete}
                      dragActive={dragActive}
                      setDragActive={setDragActive}
                      dragAnchorId={dragAnchorId}
                      setDragAnchorId={setDragAnchorId}
                      onOpenCreateCard={openCreateCardModal}
                      onCreateCardFromMedia={openCreateCardWithMedia}
                      onItemContextMenu={(e, item) => openContextMenu('item', item)(e)}
                      onSetWallpaper={handleSetWallpaperTarget}
                      users={users}
                      identity={identity!}
                      setExpandedItemId={setViewerItem}
                      posts={feedPosts}
                      toast={toast}
                      cardByMedia={cardByMedia}
                      onOpenOwnerProfile={openProfileById}
                      allOwnedCards={allOwnedCards as any}
                      subTab={gallerySubTab}
                      setSubTab={setGallerySubTab}
                      onEnterArena={() => { setGamesSubTab('duel'); setMainView('games'); }}
                      onRepostGalleryImage={(media) => openCreatePostWithMedia(media)}
                      onAddGalleryImageToStory={(media) => void shareMediaAs(media, 'story')}
                    />
                  )}

                  {/* Watch theater mounts as an app-shell overlay (below). */}

                  {/* Game View (Matchmaking Lobby) */}
                  {mainView === 'game' && (
                    <GameView
                      lobby={lobby}
                      toggleAutoQueue={toggleAutoQueue}
                      sendInvite={sendInvite}
                      identity={identity}
                      myCards={myCards}
                      hasActiveDeck={hasActiveDeck}
                      soundEnabled={settings.soundEffects}
                      users={users}
                      profilePics={profilePics}
                      selectedIds={selectedIds}
                      setSelectedIds={setSelectedIds}
                      sendPanelRef={sendPanelRef}
                      forwardedStashFile={forwardedStashFile}
                      setForwardedStashFile={setForwardedStashFile}
                      setTransferProgress={setTransferProgress}
                      toast={toast}
                      loadGallery={loadGallery}
                      loadUsers={loadUsers}
                      sendP2PItem={sendP2PItem}
                      setLobbyLightboxUrl={setLobbyLightboxUrl}
                      setExpandedItemId={setViewerItem}
                      setSelectedProfileUser={setSelectedProfileUser}
                      setSpectateViewerItems={setSpectateViewerItems}
                      openCreateCardModal={openCreateCardModal}
                      navigateToDeckBuilder={navigateToDeckBuilder}
                    />
                  )}

                  {/* PC Domination Control Panel (fused cyber hacks live here) */}
                  {mainView === 'pc_domination' && (
                    <PCDominationView
                      identity={identity}
                      users={users}
                      profilePics={profilePics}
                      points={myUser?.balance ?? 0}
                      toast={toast}
                      activeHack={activeHack}
                      setActiveHack={setActiveHack}
                      onOpenFlash={() => setShowFlashModal(true)}
                      mesh={{ peerKnown: peerAddressable, send: meshSend }}
                    />
                  )}

                  {/* Stories & Store live inside the feed tray and Games Hub — removed as standalone views */}

                  {/* Decision Overlay deactivated — matching cards are shown directly inside the match tab */}
                </div>

                {/* Watch Party lives on the Watch tab only (one entry point;
                    the feed dock/edge tabs duplicated it). */}

                {/* Desktop messages dock: right side panel sibling */}
                <MessagesRail open={chatOpen}>
                  <RoomsPreview
                    rows={previewRows}
                    onOpenRow={(row) => {
                      const open = () => {
                        setChatOpen(false)
                        setDmMinimized(false)
                        setMainView('rooms')
                        const want = hashForView('rooms')
                        if (window.location.hash !== want) window.history.pushState(null, '', want)
                      }
                      if (row.kind === 'room') {
                        setActiveGroupId(null); setPmPeer(null); openRoomChat(row.id); open(); return
                      }
                      if (row.kind === 'group') {
                        openRoomChat(null); setActiveGroupId(row.id); setPmPeer(null); void loadGroupMessages(row.id); open(); return
                      }
                      openRoomChat(null)
                      setActiveGroupId(null)
                      if (row.kind === 'lobby' || row.kind === 'queue') {
                        setPmPeer(toChatPeer(row.kind === 'lobby'
                          ? { id: 'global_lobby', name: 'Lobby Lounge (Everyone)' }
                          : { id: 'card_queue', name: 'Card Game Queue' }))
                      } else {
                        const found = findUserById(users, row.id)
                        setPmPeer(toChatPeer(found) || toChatPeer({ id: row.id, name: row.name }))
                        loadPmMessages(row.id)
                      }
                      open()
                    }}
                    onOpenAll={() => {
                      setChatOpen(false)
                      setDmMinimized(false)
                      setMainView('rooms')
                      const want = hashForView('rooms')
                      if (window.location.hash !== want) window.history.pushState(null, '', want)
                    }}
                  />
                </MessagesRail>

                {/* Root-Level Lightbox & Profile Overlays */}
                {expandedItemId && (
                  <ImageViewer
                    itemId={expandedItemId}
                    items={viewerItemsFor(expandedItemId, spectateViewerItems, allViewerItems)}
                    identity={identity}
                    onClose={closeViewer}
                    onNavigate={(id) => setExpandedItemId(id)}
                    onDelete={handleDelete}
                    onSetWallpaper={handleSetWallpaperTarget}
                    onToggleFavorite={toggleFavorite}
                  />
                )}

                {/* Chat attachment viewer (PM + group) */}
                {viewerMessage && identity && (
                  <ImageViewer
                    itemId={viewerMessage.attachmentId || viewerMessage.id}
                    items={[
                      {
                        id: viewerMessage.attachmentId || viewerMessage.id,
                        owner_id: viewerMessage.senderId,
                        size_bytes: 0,
                        mime_type: viewerMessage.attachmentMime || 'image/jpeg',
                        created_at: new Date(viewerMessage.timestamp).toISOString(),
                        content_url: viewerMessage.attachmentUrl || '',
                        display_name: viewerMessage.senderName,
                      } as OrbitObject,
                    ]}
                    identity={identity}
                    onClose={() => setViewerMessage(null)}
                    onNavigate={() => { }}
                    onSetWallpaper={handleSetWallpaperTarget}
                  />
                )}

                {/* Lobby Image Fallback Lightbox */}
                {lobbyLightboxUrl && !expandedItemId && (
                  <div
                    className="fixed inset-0 z-[var(--z-system)] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 cursor-pointer animate-orbit-fade-in"
                    onClick={() => setLobbyLightboxUrl(null)}
                  >
                    <div className="relative max-w-4xl max-h-(--max-h-dialog) flex items-center justify-center" onClick={e => e.stopPropagation()}>
                      { }
                      <img
                        src={lobbyLightboxUrl}
                        alt="Lobby image"
                        className="max-w-full max-h-(--max-h-dialog-sm) object-contain rounded-lg border-2 border-edge shadow-2xl"
                      />
                      <button
                        type="button"
                        onClick={() => setLobbyLightboxUrl(null)}
                        className="absolute top-2 right-2 bg-retro-panel border border-edge text-retro-muted hover:text-retro-fg p-1.5 transition-colors cursor-pointer"
                        aria-label="Close image"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                      </button>
                    </div>
                  </div>
                )}

                {/* Notifications live in the header centre now — the mobile
                    duplicate modal was removed with the footer bell. */}

                {/* Root-Level User Profile Modal */}
                {selectedProfileUser && (
                  <UserProfileModal
                    user={selectedProfileUser}
                    profilePic={profilePics[selectedProfileUser.id] || selectedProfileUser.pfp_url}
                    isContact={friendsIds.includes(selectedProfileUser.id)}
                    stories={stories}
                    cards={selectedProfileUser.id === identity?.orbitId
                      ? allOwnedCards
                      : mergeMyCards(items, canonicalCards, selectedProfileUser.id, profilePics[selectedProfileUser.id] || selectedProfileUser.pfp_url)}
                    posts={selectedProfilePosts}
                    identity={identity}
                    onClose={() => setSelectedProfileUser(null)}
                    onOpenStories={(userId) => {
                      setSelectedProfileUser(null);
                      closeViewer();
                      setMainView('feed');
                      setStoryViewerUserId(userId);
                    }}
                    onSendCard={selectedProfileUser.id === identity?.orbitId ? undefined : (userId) => {
                      const target = selectedProfileUser;
                      setSendCardTarget({ id: userId, name: target?.display_name || nameFor(userId) || UNKNOWN_NAME });
                    }}
                    onStartPm={selectedProfileUser.id === identity?.orbitId ? undefined : (u) => {
                      const targetUser = findUserById(users, u.id) ?? u;
                      setPmPeer(toChatPeer(targetUser));
                      handleSetMainView('messages');
                    }}
                    onInviteToGame={selectedProfileUser.id === identity?.orbitId ? undefined : (userId) => {
                      void (async () => {
                        const result = await sendInvite(userId);
                        if (result.ok) {
                          toast('Game invitation sent', 'success');
                          setSelectedProfileUser(null);
                        } else {
                          toast(result.error || 'Could not send game invitation', 'error');
                        }
                      })();
                    }}
                    isFollowing={followingIds.includes(selectedProfileUser.id)}
                    onToggleFollow={selectedProfileUser.id === identity?.orbitId ? undefined : toggleFollowUser}
                    onBlockUser={selectedProfileUser.id === identity?.orbitId ? undefined : blockUser}
                    onReportUser={selectedProfileUser.id === identity?.orbitId ? undefined : (id, name) => openReportModal(id, name)}
                    onPingAttention={selectedProfileUser.id === identity?.orbitId ? () => { void pingAttention() } : undefined}
                    onOpenFollowers={(tab) => setFollowersModalState({ isOpen: true, initialTab: tab, targetUserId: selectedProfileUser.id, targetName: selectedProfileUser.display_name || null })}
                    onCopyId={(id) => {
                      navigator.clipboard.writeText(id)
                      toast('Copied Orbit ID', 'info')
                    }}
                    followingIds={followingIds}
                    users={users}
                    shareGroups={chatGroups.map((g) => ({ id: g.id, name: g.name, member_count: g.member_count }))}
                    onSendDm={sendPm}
                    onPersistLike={persistLike}
                    onPersistSave={persistSave}
                    onPersistComment={persistComment}
                    onEditPost={onEditPost}
                    toast={toast}
                  />
                )}

                {/* Edit a post's caption (opened from the post context menu). */}
                {editingPost && (
                  <EditPostModal
                    post={editingPost}
                    onClose={() => setEditingPost(null)}
                    onSave={onSavePostEdit}
                    saving={editingPostSaving}
                  />
                )}

                {/* Gift / Send Card Modal */}
                {sendCardTarget && (
                  <SendCardModal
                    isOpen={true}
                    onClose={() => setSendCardTarget(null)}
                    recipientId={sendCardTarget.id}
                    recipientName={sendCardTarget.name}
                    identity={identity}
                    cards={canonicalCards}
                    toast={toast}
                  />
                )}
              </div>

              <ReportModal
                reportModal={reportModal}
                onClose={() => setReportModal(null)}
                onSubmit={submitReport}
                reportReason={reportReason}
                setReportReason={setReportReason}
                reportCategory={reportCategory}
                setReportCategory={setReportCategory}
              />

              {/* Floating Minimized DM Dock Bubble */}
              {dmMinimized && (
                <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-40 flex justify-center px-3 pb-2 pointer-events-none">
                  <button
                    type="button"
                    onClick={() => { playPress(900); setDmMinimized(false); }}
                    title="Expand Direct Messages"
                    aria-label="Expand Direct Messages"
                    className="pointer-events-auto flex items-center gap-2.5 bg-retro-bg text-retro-fg pl-2 pr-4 py-2 rounded-full shadow-2xl border border-edge-strong hover:bg-surface-canvas transition-colors cursor-pointer active:scale-95"
                  >
                    <span className="w-8 h-8 rounded-full bg-glass-w20 p-[2px] shrink-0">
                      <span className="w-full h-full rounded-full bg-retro-bg overflow-hidden flex items-center justify-center text-xs font-bold text-retro-fg">
                        {pmPeer ? (
                          profilePics[pmPeerId] ? (
                            <img src={resolveMediaUrl(profilePics[pmPeerId])} alt="" className="w-full h-full object-cover" />
                          ) : (
                            (pmPeer.name || 'P').charAt(0).toUpperCase()
                          )
                        ) : (
                          'D'
                        )}
                      </span>
                    </span>
                    <span className="flex flex-col items-start leading-tight">
                      <span className="text-xs font-bold">
                        {pmPeer ? pmPeer.name || 'Direct Message' : 'Direct Messages'}
                      </span>
                      <span className="text-2xs text-retro-muted">Tap to reopen</span>
                    </span>
                    {chatMessages.length > 0 && (
                      <span className="w-2 h-2 rounded-full bg-retro-accent ring-2 ring-retro-fg shrink-0" />
                    )}
                  </button>
                </div>
              )}

              <GlobalModals
                identity={identity}
                users={users}
                profilePics={profilePics}
                settings={settings}
                updateSettings={updateSettings}
                myProfile={myProfile}
                setMyProfile={setMyProfile}
                stories={stories}
                activeVirusHack={activeVirusHack}
                setActiveHacks={setActiveHacks}
                followingIds={followingIds}
                items={items}
                identityModalMode={identityModalMode}
                setIdentityModalMode={setIdentityModalMode}
                exportIdentity={exportIdentity}
                loginWithExportedId={loginWithExportedId}
                clearIdentity={clearIdentity}
                handleFullConfigDownload={handleFullConfigDownload}
                handleFullConfigRestore={handleFullConfigRestore}
                showHelpModal={showHelpModal}
                setShowHelpModal={setShowHelpModal}
                showFlashModal={showFlashModal}
                setShowFlashModal={setShowFlashModal}
                showSettingsModal={showSettingsModal}
                setShowSettingsModal={setShowSettingsModal}
                settingsInitialTab={settingsInitialTab}
                showCreatePostModal={showCreatePostModal}
                setShowCreatePostModal={setShowCreatePostModal}
                createPostInitialData={createPostInitialData}
                setCreatePostInitialData={setCreatePostInitialData}
                showStoryModal={showStoryModal}
                setShowStoryModal={setShowStoryModal}
                followersModalState={followersModalState}
                setFollowersModalState={setFollowersModalState}
                showCoffee={showCoffee}
                manualCoffeeOpen={manualCoffeeOpen}
                triggerReason={triggerReason}
                dismissCoffee={dismissCoffee}
                setManualCoffeeOpen={setManualCoffeeOpen}
                handleSetMainView={handleSetMainView}
                setMainView={setMainView}
                setDmMinimized={setDmMinimized}
                setPmPeer={setPmPeer}
                setSelectedProfileUser={setSelectedProfileUser}
                setSelectedIds={setSelectedIds}
                onCloseViewer={closeViewer}
                setStoryViewerUserId={setStoryViewerUserId}
                loadUsers={loadUsers}
                loadGallery={loadGallery}
                loadStories={loadStories}
                loadServerFeed={loadServerFeed}
                onPostCreated={handlePostCreated}
                handleAddStory={handleAddStory}
                toggleFollowUser={toggleFollowUser}
                toast={toast}
                storyFileInputRef={storyFileInputRef}
                lobby={lobby}
              />
              <OnboardingFlow
                identity={identity}
                initialProfile={{ displayName: myProfile.displayName, tags: myProfile.tags, pfpUrl: myProfile.pfpUrl }}
                ensureIdentity={() => createIdentity()}
                tagSuggestions={myPostTags}
                toast={toast}
                onLogin={async (name, tags, customKey, pfpUrl) => {
                  if (!customKey) throw new Error('Missing secret key');
                  const result = loginWithExportedId(customKey);
                  if (!result.success) throw new Error(result.error || 'Invalid secret key');
                  if (pfpUrl && result.identity?.orbitId) {
                    const targetId = result.identity.orbitId;
                    setProfilePics((prev) => {
                      const next = { ...prev, [targetId]: pfpUrl };
                      try { setSecureItem(pfpsKey(), JSON.stringify(next)) } catch { }
                      return next;
                    });
                    try { setSecureItem(pfpUrlKey(), pfpUrl) } catch { }
                    try { localStorage.setItem(pfpUrlKey(), pfpUrl) } catch { }
                    await saveUserProfile(result.identity, { pfp_url: pfpUrl }).catch(() => { });
                  }
                }}
                onCreateAccount={async () => { throw new Error('This account is already authenticated'); }}
                onProfileUpdated={(profile) => {
                  setMyProfile((prev) => ({ ...prev, displayName: profile.displayName, tags: profile.tags, pfpUrl: profile.pfpUrl || prev.pfpUrl }));
                }}
                onComplete={() => {
                  // Silent: see the guest-branch note above.
                }}
              />
              {fileDragActive && (
                <div
                  data-testid="global-drop-overlay"
                  className="pointer-events-none fixed inset-0 z-[var(--z-picker)] flex items-center justify-center bg-black/60 backdrop-blur-sm"
                >
                  <div className="rounded-2xl border-2 border-dashed border-retro-accent bg-surface-raised/90 px-8 py-6 text-center animate-orbit-fade-in">
                    <p className="text-sm font-bold text-retro-fg">Drop to add</p>
                    <p className="mt-1 text-xs text-retro-muted">Release anywhere — it lands where you are</p>
                  </div>
                </div>
              )}
              <AttachmentUploadModal
                isOpen={attachmentModal?.isOpen ?? false}
                onClose={closeAttachmentModal}
                onSuccess={handleAttachmentSuccess}
                identity={identity}
                title={
                  attachmentModal?.target === 'pm'
                    ? 'Attach to Message'
                    : attachmentModal?.target === 'lobby'
                      ? 'Attach to Lobby Chat'
                      : 'Attach to Group Chat'
                }
                recipientId={attachmentModal?.peerId}
                initialFiles={attachmentModal?.initialFiles}
                initialUrl={attachmentModal?.initialUrl}
              />

              {groupPickerOpen && chatGroups.length > 0 && (
                <div className="fixed inset-0 z-[var(--z-lightbox)] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
                  <div className="bg-surface-raised border border-edge rounded-xl max-w-md w-full shadow-2xl overflow-hidden">
                    <div className="p-4 border-b border-edge flex items-center justify-between">
                      <h3 className="text-sm font-bold text-retro-fg">Select group chat</h3>
                      <button onClick={() => setGroupPickerOpen(false)} className="text-retro-muted hover:text-retro-body p-1">
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto">
                      {chatGroups.map((group) => (
                        <button
                          key={group.id}
                          type="button"
                          onClick={() => handleGroupPickerSelect(group.id)}
                          className="w-full p-3 hover:bg-glass-w5 transition-colors text-left border-b border-edge last:border-0 flex items-center gap-3"
                        >
                          <div className="w-10 h-10 rounded-full bg-glass-w20 flex items-center justify-center text-retro-fg font-bold text-sm">
                            {group.name.charAt(0).toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-retro-fg truncate">{group.name}</p>
                            <p className="text-xs text-retro-muted">{group.member_count} members</p>
                          </div>
                          <ChatCircleText className="w-5 h-5 text-retro-muted" />
                        </button>
                      ))}
                    </div>
                    {chatGroups.length === 0 && (
                      <div className="p-6 text-center text-retro-muted">
                        <ChatCircleText className="w-10 h-10 mx-auto mb-2 opacity-50" />
                        <p className="text-sm">No group chats available</p>
                        <p className="text-xs mt-1">Create a group chat first to share images</p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Watch theater: mounted ONLY while the Watch tab is open. It used
                to stay mounted forever (CSS-hidden) so a room's 250 ms sync
                tick and its stream <video> kept running on the Feed, the
                Clicker and the Vault — pure idle burn. The room lives in the
                watch-party store, not in this component, so unmounting is NOT
                leaving: coming back re-syncs to the room's live frame. */}
            {settings.watchPartyEnabled && identity && mainView === 'watch' && (
              <div className={`absolute top-9 ${watchExplicitFullscreen ? 'bottom-0' : 'bottom-[var(--island-clearance)]'} left-0 ${chatOpen ? 'md:right-[min(720px,40vw)]' : 'right-0'} z-20 flex flex-col min-h-0 overflow-hidden`}>
                <WatchPartyView identity={identity} profilePics={profilePics} />
              </div>
            )}


            {/* Centered Floating Dynamic Island Navigation HUD */}
            <CommandIsland
              mainView={mainView}
              setMainView={handleSetMainView}
              showAdmin={isNodeOwner(identity?.orbitId, nodeOwnerId) && (shellServerMode === 'host' || myProfile.isAdmin)}
              wsConnected={isWsConnected}
              unreadMessagesCount={chatUnreadCount}
              gamesOnlineCount={gamesOnlineCount}
              watchWatchingCount={watchWatchingCount}
              feedNewPostsCount={feedNewPostsCount}
              notificationCount={notificationCenter.unreadCount}
              onToggleNotifications={() => setNotifOpen((v) => !v)}
              notificationsOpen={notifOpen}
              roster={roster}
              onRetryPeer={retryPeerTransport}
              selfId={identity?.orbitId}
              recessed={dockLoose}
              displayName={myProfile.displayName || myUser?.display_name || 'You'}
              profilePic={profilePics[identity?.orbitId || ''] || myProfile.pfpUrl}
              onOpenCreatePost={() => { setChatOpen(false); setShowCreatePostModal(true); }}
              onPickMedia={(sel) => {
                // The bubble picker hands the selection straight to the post
                // creator, pre-attached — one hover or click, one pick, done.
                setCreatePostInitialData(
                  sel.kind === 'file'
                    ? { mediaList: [{ id: 'pick_' + Date.now(), file: sel.file, previewUrl: sel.previewUrl }] }
                    : { mediaList: [{ id: 'pick_' + Date.now(), previewUrl: sel.url, isExternalUrl: /^https?:\/\//i.test(sel.url) }] },
                );
                setChatOpen(false);
                setShowCreatePostModal(true);
              }}
              onOpenSettings={() => { setChatOpen(false); setShowSettingsModal((v) => !v); }}
              onOpenHelp={() => { setChatOpen(false); setShowHelpModal(true); }}
              settingsOpen={showSettingsModal}
              onOpenStore={() => handleSetMainView('store')}
              onToggleMessages={() => {
                playPress(860);
                setChatOpen(false);
                setDmMinimized(false);
                if (mainView !== 'rooms') markAllChatRead();
                handleSetMainView(mainView === 'rooms' ? 'feed' : 'rooms');
              }}
              messagesOpen={mainView === 'rooms' || mainView === 'messages'}
              onOpenWallpaper={() => {
                playPress(760);
                setShowThemeDrawer((v) => !v);
              }}
              themeOpen={showThemeDrawer}
              onLogout={() => { setChatOpen(false); setIdentityModalMode('logout'); }}
               onOpenProfile={() => handleSetMainView('profile')}
               onOpenAdmin={() => setAdminModalOpen(true)}
              gridSize={idleViewMode}
              onGridSizeChange={(m) => setIdleViewMode(m)}
            />
          </ErrorBoundary>
        )}
      </div>

       {adminModalOpen && (
         <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-black/70 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label="Admin control panel" onMouseDown={(e) => { if (e.target === e.currentTarget) setAdminModalOpen(false) }}>
           <div className="relative flex h-[92vh] w-full max-w-[1500px] min-h-0 flex-col overflow-hidden rounded-xl border border-edge bg-retro-bg shadow-2xl">
             <button type="button" aria-label="Close admin control panel" onClick={() => setAdminModalOpen(false)} className="absolute right-3 top-3 z-20 rounded-md border border-edge bg-surface-raised px-2 py-1 text-xs text-retro-muted hover:text-retro-fg cursor-pointer">Close</button>
               <Suspense fallback={<PageSkeleton />}>
             <div className="min-h-0 flex-1 overflow-y-auto"><AdminApp identity={identity} /></div>
               </Suspense>
           </div>
         </div>
       )}

       <ThemeDrawer

        isOpen={showThemeDrawer}
        onClose={() => setShowThemeDrawer(false)}
        settings={settings}
        updateSettings={updateSettings}
        toast={toast}
      />

      {showCreateCardModal && identity && (
        <CreateCardModal
          identity={identity}
          cardsNeeded={createCardNeeded}
          initialMedia={cardPrefill}
          initialFile={forgeFile}
          onClose={handleCreateCardModalClose}
          onCreated={(card) => {
            // Created, not cancelled: the edit ticket is consumed only by an
            // event that names the very ticket/object this forge came from.
            const ticketId = (cardPrefill as unknown as { ticketId?: string } | null)?.ticketId
            forgeCloseHandlerRef.current = null
            window.dispatchEvent(new CustomEvent('orbit-cards-refresh', {
              detail: {
                ticketId,
                cardId: card.id,
                mediaObjectId: (card as unknown as { media_object_id?: string }).media_object_id,
              },
            }))
            updateForge({ needed: Math.max(0, MIN_GAME_CARDS - (myCards.length + 1)), file: null })
            toast('Card created.', 'success')
          }}
        />
      )}

      {/* Global card-info modal (opened via 'gmatch:open-card' from Play/Deck/Lobby). */}
      {globalCardId && identity && (
        <CardDetailView
          cardId={globalCardId}
          identity={identity}
          onClose={() => setGlobalCardId(null)}
          toast={toast}
        />
      )}

      <DominationEffects identity={identity} />
      <AgeGateModal />
      <MediaqSetupModal />

      <ContextOverlay
        contextMenu={contextMenu}
        onDismiss={() => setContextMenu(null)}
        identity={identity}
        friendsIds={friendsIds}
        toast={toast}
        onViewProfile={(user) => setSelectedProfileUser(user)}
        onToggleContact={toggleFriend}
        onSendCard={(userId) => setSelectedIds(new Set([userId]))}
        onCopyId={(id) => {
          navigator.clipboard.writeText(id)
          toast('GMatch ID copied', 'info')
        }}
        onSendPm={(user) => setPmPeer(toChatPeer(user))}
        onBlockUser={blockUser}
        onOpenLightbox={(id) => setViewerItem(id)}
        onDownloadItem={async (item) => {
          try {
            const res = await orbitFetch(`/api/objects/${item.id}`, {}, identity)
            if (!res.ok) return
            const blob = await res.blob()
            const a = document.createElement('a')
            a.href = URL.createObjectURL(blob)
            a.download = `${item.id.substring(0, 8)}.jpg`
            a.click()
            URL.revokeObjectURL(a.href)
          } catch (err) {
            logger.warn('[App] GET /api/objects/:id failed', err)
          }
        }}
        onCopyImageLink={(id) => {
          // Public share page for this object — openable anywhere.
          navigator.clipboard.writeText(`${getApiBaseUrl()}/p/${encodeURIComponent(id)}`)
          toast('Image link copied', 'info')
        }}
        onToggleFavorite={toggleFavorite}
        onDeleteItem={handleDelete}
        onRemoveFromInbox={async (item) => {
          try {
            await orbitFetch(`/api/inbox/${item.id}/remove`, { method: 'POST' }, identity!)
            toast('Removed from inbox', 'success')
            loadGallery()
          } catch (err) {
            logger.warn('[App] GET /api/objects/:id failed', err)
          }
        }}
        onReportUser={(id, name) => openReportModal(id, name)}
        onReportItem={(ownerId, ownerName, objectId) => openReportModal(ownerId, ownerName, objectId)}
        onRepostItem={(item) => void shareObjectAs(item, 'repost')}
        onAddToStory={(item) => void shareObjectAs(item, 'story')}
        onRepostImage={(url) => openCreatePostWithMedia({ url })}
        onSetWallpaper={handleSetWallpaperTarget}
      />
    </main>
  );
}
