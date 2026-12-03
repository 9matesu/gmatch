
import blocklistData from '../../../shared/blocklist.json'

/** The shape of shared/blocklist.json. */
export interface BlocklistFile {
  blocklist: string[]
  noise: string[]
  suggested?: string[]
  [key: string]: unknown
}

/** The shipped blocklist file (the hard line + noise + suggested excludes). */
export const DEFAULT_BLOCKLIST_DATA = blocklistData as BlocklistFile

/** The hard line: the illegal-content terms. */
export const DEFAULT_BLOCKLIST: readonly string[] = [...blocklistData.blocklist]

/** Count/quality tags that carry no meaning for the player. */
export const DEFAULT_NOISE_TAGS: readonly string[] = [...blocklistData.noise]

/** Legal-but-polarising categories the player may opt into blocking. */
export const DEFAULT_SUGGESTED_EXCLUDES: readonly string[] = [...(blocklistData.suggested ?? [])]

/**
 * Booru tag vocabularies are underscore-joined words, so `_` (plus spaces and
 * hyphens, which sources use interchangeably) is the only real token boundary.
 */
export function normalizeTagText(raw: string): string {
  return String(raw).toLowerCase().replace(/[\s-]+/g, '_')
}


export function hitsAtTokenStart(tag: string, term: string): boolean {
  if (!tag || !term) return false
  let from = 0
  for (;;) {
    const i = tag.indexOf(term, from)
    if (i === -1) return false
    if (i === 0 || tag.charCodeAt(i - 1) === 95 /* '_' */) return true
    from = i + 1
  }
}

/** True when `tag` hits any of `terms` under the token-boundary rule. */
export function tagHitsAnyTerm(tag: string, terms: readonly string[]): boolean {
  const t = normalizeTagText(tag)
  if (!t) return false
  return terms.some((bad) => hitsAtTokenStart(t, normalizeTagText(bad)))
}
