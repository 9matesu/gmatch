import type { D1Turso } from './db'
import type { LocalBlobStore } from './blob'

/**
 * Boot-time removal of the E2E cross-node fixture posts left in a node's DB by
 * `two-app-cross-node.spec.ts`. Exact caption equality and a bounded row count
 * keep this away from real posts; a lookalike caption is not a match. It runs
 * on EVERY boot: an E2E run can recreate the fixture at any time.
 */
/** The only captions this cleanup may ever delete. */
export const FIXTURE_CAPTIONS = ['cross-node-post-seen-by-electron'] as const
const MAX_PER_CAPTION = 20

export interface FixturePurgeStats {
  posts: number
  media: number
}

export async function purgeE2eFixturePosts(db: D1Turso, bucket: LocalBlobStore | null): Promise<FixturePurgeStats> {
  let posts = 0
  let media = 0
  for (const caption of FIXTURE_CAPTIONS) {
    const rows = await db.prepare(
      `SELECT id, post_group FROM Objects
       WHERE post_caption = ? AND is_public = 1 AND is_story = 0 AND is_chat = 0 AND is_avatar = 0
       ORDER BY rowid LIMIT ?`,
    ).bind(caption, MAX_PER_CAPTION).all<{ id: string; post_group: string | null }>()

    for (const row of rows.results || []) {
      // A post_group's sibling rows ARE the post's media. Delete them with it.
      const ids = new Set<string>([row.id])
      if (row.post_group) {
        const siblings = await db.prepare(
          'SELECT id FROM Objects WHERE post_group = ? AND id <> ? ORDER BY rowid LIMIT ?',
        ).bind(row.post_group, row.id, MAX_PER_CAPTION).all<{ id: string }>()
        for (const sibling of siblings.results || []) ids.add(sibling.id)
      }

      for (const id of ids) {
        // Any failure rejects the whole pass: never mark the purge done and
        // strand likes/comments/blobs when one delete could not complete.
        await db.prepare('DELETE FROM Favorites WHERE object_id = ?').bind(id).run()
        await db.prepare('DELETE FROM Recipients WHERE object_id = ?').bind(id).run()
        await db.prepare('DELETE FROM PostLikes WHERE object_id = ?').bind(id).run()
        await db.prepare('DELETE FROM Saves WHERE object_id = ?').bind(id).run()
        await db.prepare('DELETE FROM CommentLikes WHERE comment_id IN (SELECT id FROM Comments WHERE object_id = ?)').bind(id).run()
        await db.prepare('DELETE FROM Comments WHERE object_id = ?').bind(id).run()
        await db.prepare('DELETE FROM Objects WHERE id = ?').bind(id).run()
        if (bucket) await bucket.delete(`objects/${id}`)
        if (id === row.id) posts += 1
        else media += 1
      }
    }
  }

  return { posts, media }
}
