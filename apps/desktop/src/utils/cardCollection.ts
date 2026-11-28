import { parseTags, type OrbitObject } from "@orbit/shared";
import { orbitFetch } from "./api";

/**
 * Minimal identity shape needed to call the card-creation API. Matches the
 * `OrbitIdentityLike` contract accepted by `orbitFetch`.
 */
export interface CardCreationIdentity {
  orbitId: string;
  publicKeyHex: string;
  privateKeyHex: string;
  encryptionPubHex?: string;
}

/**
 * A canonical card as returned by the API (`GET /api/cards`). The media content
 * is projected onto the record (contentUrl/mimeType/caption) so it is renderable
 * without a separate object lookup.
 */
export interface CanonicalCard {
  id: string;
  creatorId: string;
  mediaObjectId: string;
  name: string | null;
  tags: string[];
  description: string | null;
  frame: string;
  accentColor: string;
  rarity: string;
  value: number;
  likeCount: number;
  marketStatus: string;
  moderationState: string;
  ownerId: string;
  /** Display name of the current owner, resolved server-side. */
  ownerName?: string | null;
  createdAt: string;
  updatedAt: string;
  contentUrl?: string | null;
  mimeType?: string | null;
  caption?: string | null;
}

export interface CardCreationMetadata {
  tags?: string[];
  description?: string | null;
  frame?: string;
  accentColor?: string;
}

/** Extra canonical metadata attached to a merged card entry. */
export interface MergedCard extends OrbitObject {
  card_id?: string;
  /** Creator of the canonical card, passed through for local collection rules. */
  creator_id?: string | null;
  name?: string | null;
  rarity?: string;
  value?: number;
  likes_count?: number;
  like_count?: number;
  market_status?: string;
  moderation_state?: string;
  tags?: string[];
  description?: string | null;
  frame?: string;
  accent_color?: string;
  /** Cosmetic origin: forged from a picture found in the clicker game. */
  clicker?: boolean;
}

/**
 * Origin travels WITH the card (no server column): a reserved tag on the
 * canonical card record, returned by every card read path. Sharing a card
 * carries its tags, so the badge survives without a second field or a bridge.
 */
export const CLICKER_CARD_TAG = 'clicker';

export function isClickerCard(card: { tags?: string[] | string | null } | null | undefined): boolean {
  if (!card) return false;
  const tags = Array.isArray(card.tags) ? card.tags : parseTags(card.tags);
  return tags.some((tag) => tag.toLowerCase() === CLICKER_CARD_TAG);
}

/**
 * A keepsake forged straight from the clicker is served by this device's local
 * media schemes (encrypted cache / vault / in-memory keep), never a social
 * `/api/objects/<id>` row. That is the one origin signal at the forge without
 * changing the clicker/gallery callers.
 */
export function isClickerKeepsakeUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /^(gmcache:|vault:|idle-file:|blob:|data:)/i.test(url)
    || /^https?:\/\/(127\.0\.0\.1|localhost)(?:[:/])/i.test(url);
}

/**
 * Turn an uploaded media object into a canonical card with the given name.
 * Server-authoritative: value/rarity/border are derived server-side; the client
 * only supplies the name. Returns the created card (camelCase projection) or
 * null when creation fails (e.g. the media was already carded or not owned).
 */
export async function createCardFromMedia(
  identity: CardCreationIdentity | null,
  mediaObjectId: string,
  name?: string | null,
  metadata?: CardCreationMetadata,
): Promise<CanonicalCard | null> {
  if (!identity || !mediaObjectId) return null;
  try {
    const res = await orbitFetch(
      "/api/cards",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          media_object_id: mediaObjectId,
          name: name?.trim() || null,
          tags: metadata?.tags || [],
          description: metadata?.description?.trim() || null,
          frame: metadata?.frame || 'chrome',
          accent_color: metadata?.accentColor || '#9FE3FF',
        }),
      },
      identity
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const card = data?.card ?? null;
    if (card && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("orbit-cards-refresh"));
    }
    return card;
  } catch {
    return null;
  }
}

export async function transferCard(
  identity: CardCreationIdentity | null,
  cardId: string,
  toUserId: string,
): Promise<CanonicalCard | null> {
  if (!identity || !cardId || !toUserId) return null;
  try {
    const res = await orbitFetch(
      `/api/cards/${cardId}/transfer`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to_user_id: toUserId }),
      },
      identity
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const card = data?.card ?? null;
    if (card && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("orbit-cards-refresh"));
    }
    return card;
  } catch {
    return null;
  }
}

function isPublicPost(item: OrbitObject): boolean {
  const pub = (item as any).is_public;
  return pub === 1 || pub === '1' || pub === true || pub === 'true';
}

function isChatAttachment(item: OrbitObject): boolean {
  const chat = (item as any).is_chat;
  return chat === 1 || chat === '1' || chat === true || chat === 'true';
}

function isAvatarObject(item: OrbitObject, pfpUrl?: string | null): boolean {
  const av = (item as any).is_avatar;
  if (av === 1 || av === '1' || av === true || av === 'true') return true;
  if (!pfpUrl) return false;
  if (pfpUrl.includes(item.id)) return true;
  if (item.content_url && pfpUrl === item.content_url) return true;
  return false;
}

/**
 * Card collection derivation: the set of cards the current identity owns.
 *
 * A "card" is a non-story, non-chat, non-avatar object the user uploaded themselves.
 * P2P-imported entries (ids starting with `p2p-obj-`), public posts, chat attachments,
 * avatars/profile pictures, and stories are excluded.
 */
export function deriveMyCards(items: readonly OrbitObject[], ownerId: string, pfpUrl?: string | null): OrbitObject[] {
  const raw = items.filter(
    (i) => !i.is_story && !isPublicPost(i) && !isChatAttachment(i) && !isAvatarObject(i, pfpUrl) && !i.id.startsWith("p2p-obj-") && i.owner_id === ownerId
  );
  const seen = new Set<string>();
  const unique: OrbitObject[] = [];
  for (const card of raw) {
    if (!seen.has(card.id)) {
      seen.add(card.id);
      unique.push(card);
    }
  }
  return unique;
}

/**
 * Merge canonical cards (from `/api/cards`) for the collection UI.
 *
 * ONLY explicitly minted cards appear here: every entry carries a real
 * `card_id`. Plain uploads (posts, stories, chats, unminted media) are NOT
 * cards and never render as one — that phantom-mint path is removed.
 * Canonical rows from other owners are ignored (defense in depth; the API
 * already scopes `/api/cards` to the caller).
 *
 * A canonical card is also dropped when its backing object is a chat
 * attachment, post, story or avatar. The API refuses to MINT one of those
 * (cards.ts) and filters them on read, but `items` is the client's own view of
 * the Objects table and carries the flags, so this is the check that still
 * holds if a row predates the server guard or arrives from an older node. The
 * flags are read off `items` because a canonical card row does not carry them.
 */
export function mergeMyCards(
  items: readonly OrbitObject[],
  canonicalCards: readonly CanonicalCard[],
  ownerId: string,
  pfpUrl?: string | null
): MergedCard[] {
  // Objects that must never present as a card, keyed by id. Built once rather
  // than per row: the collection render calls this on every poll.
  const nonCardMedia = new Set<string>();
  for (const it of items) {
    if (isChatAttachment(it) || isPublicPost(it) || isAvatarObject(it, pfpUrl) || it.is_story) {
      nonCardMedia.add(it.id);
    }
  }

  const result: MergedCard[] = [];
  const seen = new Set<string>();

  for (const c of canonicalCards) {
    if ((c.ownerId || ownerId) !== ownerId) continue;
    if (!c.mediaObjectId || seen.has(c.mediaObjectId)) continue;
    if (nonCardMedia.has(c.mediaObjectId)) continue;
    seen.add(c.mediaObjectId);
    const parsedCardTags = Array.isArray(c.tags) ? c.tags : parseTags(c.tags);
    result.push({
      id: c.mediaObjectId,
      owner_id: c.ownerId || ownerId,
      size_bytes: 0,
      mime_type: c.mimeType || "image/jpeg",
      created_at: c.createdAt,
      content_url: c.contentUrl || undefined,
      caption: c.name ?? c.caption ?? undefined,
      name: c.name ?? c.caption ?? undefined,
      is_story: 0,
      gacha_downloads_count: c.value,
      card_id: c.id,
      creator_id: c.creatorId ?? null,
      rarity: c.rarity,
      value: c.value,
      likes_count: c.likeCount ?? 0,
      like_count: c.likeCount ?? 0,
      market_status: c.marketStatus,
      moderation_state: c.moderationState,
      tags: parsedCardTags,
      description: c.description,
      frame: c.frame,
      accent_color: c.accentColor,
      clicker: isClickerCard({ tags: parsedCardTags }),
    });
  }

  return result;
}

/** Duel pick-grid scope: when an active deck exists, only its members;
 * falls back to the full owned list when the deck resolves to nothing. */
export function filterToActiveDeck<T extends { id: string; card_id?: string | null }>(
  allCards: readonly T[],
  activeDeck?: { cards: string[] } | null,
): T[] {
  if (!activeDeck || activeDeck.cards.length === 0) return [...allCards]
  const inDeck = allCards.filter((c) => activeDeck.cards.includes(c.card_id || c.id))
  return inDeck.length > 0 ? inDeck : [...allCards]
}

/**
 * Cards-grid visibility gate (Phase 1): the collection renders MINTED media
 * only. Unminted rows — even owned, named, with content_url (dev's 46 private
 * urn: rows rendered as "Cards Collection (46)") — are inbox/forge material,
 * never cards. Canonical membership is the single criterion; the old
 * display_name/p2p-prefix heuristic let named unminted rows through.
 */
export function galleryItemVisible(
  item: OrbitObject,
  opts: {
    canonicalMediaIds: ReadonlySet<string>;
    blockedIds: readonly string[];
    galleryFilter: string;
    identityOrbitId?: string;
  },
): boolean {
  if (!item.content_url) return false;
  if (item.is_story || (item as unknown as { is_public?: unknown }).is_public) return false;
  if (opts.blockedIds.includes(item.owner_id)) return false;
  // Canonical membership subsumes the old p2p-prefix heuristic: unminted
  // p2p-local rows drop here, minted ones (referenced by a real card) stay.
  if (!opts.canonicalMediaIds.has(item.id)) return false;
  if (opts.galleryFilter === 'received') return item.owner_id !== opts.identityOrbitId;
  if (opts.galleryFilter === 'sent') return item.owner_id === opts.identityOrbitId;
  if (opts.galleryFilter === 'starred') return Boolean(item.is_favorited);
  // Default collection view is mine-only.
  return item.owner_id === opts.identityOrbitId;
}
