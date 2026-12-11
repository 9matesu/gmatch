import { describe, expect, it } from 'vitest'
import { restoreIdentity } from '@orbit/crypto'
import { SocialOperationLog, type LoggedOperation, type OperationLogBackend } from './socialOperationLog'
import { publishSignedPostOperation } from './socialPublish'
import { broadcastPendingOperations, acceptInboundOperation } from './socialOpTransport'
import { projectPosts } from './socialFeedProjection'
import { projectedPostsToFeedPosts } from '../hooks/usePeerFeedPosts'
import { projectFeed } from '../features/feed/feedProjection'
import { resolveContentAddressedMedia } from '../utils/contentAddressedMedia'
import { SwarmTestNetwork, type HarnessNode } from '../utils/swarmHarness'
import { sha256HexBlob } from '../utils/p2pSwarm'

/**
 * THE POST CONTRACT, in memory — the posts twin of mail-dm.contract.test.ts.
 *
 * Five verbs, five observable stages, ONE id throughout (the contentCid,
 * sha256 of the bytes), exercised in BOTH directions over the swarm pipe:
 *
 *   postar    bytes registered locally + signed op committed to the log
 *             BEFORE any network call
 *   replicar  pending ops handed to the network once; the author's log entry
 *             honestly reads 'sending' (handed over ≠ delivered)
 *   receber   the SAME authorizer accepts into the peer's log; a re-delivery
 *             is a duplicate, never a conflict
 *   aparecer  projection turns the accepted op into a feed row that keeps
 *             its content address through the timeline merge
 *   mídia     bytes resolve by hash from the peer and verify by sha256
 *
 * The mailbox pipe of the same contract (publish/drain via the blind
 * rendezvous) is pinned in socialFeedJoin.test.ts; this file pins the swarm
 * pipe end to end so neither path is a second, divergent format.
 */

const AUTHOR = restoreIdentity('00'.repeat(32), '11'.repeat(32))
const READER = restoreIdentity('22'.repeat(32), '33'.repeat(32))

function memoryBackend(): OperationLogBackend {
  const store = new Map<string, LoggedOperation>()
  return {
    async put(entry) { store.set(entry.operationId, entry) },
    async get(id) { return store.get(id) ?? null },
    async getAll() { return [...store.values()] },
    async delete(id) { store.delete(id) },
  }
}

async function cross(
  authorNode: HarnessNode,
  author: typeof AUTHOR,
  readerNode: HarnessNode,
  reader: typeof READER,
  authorLog: SocialOperationLog,
  readerLog: SocialOperationLog,
  pic: Blob,
  objectId: string,
  caption: string,
) {
  // postar
  const before = (await authorLog.listAllOperations()).length
  const contentHash = await sha256HexBlob(pic)
  authorNode.session.registerLocalObject(contentHash, pic)
  await publishSignedPostOperation(author, {
    objectId,
    contentCid: contentHash,
    mimeType: 'image/png',
    sizeBytes: pic.size,
    caption,
    tags: 'portrait',
  }, authorLog)
  expect(await authorLog.listAllOperations()).toHaveLength(before + 1)

  // replicar (the wave may also re-offer older pending entries; the new op is
  // the one that must leave, and its entry must honestly read 'sending')
  const sent: Array<Record<string, unknown> & { operationId: string }> = []
  await broadcastPendingOperations(authorLog, (op) => { sent.push(op as never) })
  const newOp = sent.find((op) => (op as { objectId?: string }).objectId === objectId)
  expect(newOp).toBeTruthy()
  expect((await authorLog.getEntry(newOp!.operationId))?.status).toBe('sending')

  // receber (twice: the second arrival is a duplicate, not a conflict)
  expect(await acceptInboundOperation(readerLog, newOp)).toBe('accepted')
  expect(await acceptInboundOperation(readerLog, newOp)).toBe('duplicate')

  // aparecer
  const rows = projectedPostsToFeedPosts(projectPosts(await readerLog.listAllOperations()), reader.orbitId)
  const row = rows.find((r) => r.id === objectId)
  expect(row).toMatchObject({ id: objectId, author_id: author.orbitId, content_hash: contentHash })
  const merged = projectFeed({
    items: [],
    optimisticPosts: [],
    localPending: [],
    pinnedPosts: [],
    peerFeedPosts: rows,
    serverPosts: [],
    repostedPosts: [],
    myProfilePosts: [],
    deletedPostIds: new Set(),
    archivedPostIds: new Set(),
    users: [],
    profilePics: {},
    identity: { orbitId: reader.orbitId },
    myProfile: { displayName: 'reader' },
  })
  const mergedRow = merged.find((r) => r.id === objectId)
  expect(mergedRow?.content_hash).toBe(contentHash)
  expect(mergedRow?.caption).toBe(caption)

  // mídia
  const bytes = await resolveContentAddressedMedia(mergedRow!.id, mergedRow!.content_hash!, {
    timeoutMs: 3000,
    deps: {
      readLocal: async (id) => readerNode.durable.get(id) ?? null,
      requestSwarm: (id, timeoutMs, opts) => readerNode.session.requestObject(id, timeoutMs, opts.expectedHash),
    },
  })
  expect(bytes).not.toBeNull()
  expect(await sha256HexBlob(bytes!)).toBe(contentHash)
  return contentHash
}

describe('post contract (swarm pipe, both directions)', () => {
  it('A posts → B receives, sees and verifies; then B posts → A does the same', async () => {
    const net = new SwarmTestNetwork()
    const a = net.createNode('author')
    const b = net.createNode('reader')
    const logA = new SocialOperationLog(memoryBackend())
    const logB = new SocialOperationLog(memoryBackend())

    const picAB = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 1, 1])], { type: 'image/png' })
    await cross(a, AUTHOR, b, READER, logA, logB, picAB, 'post-ab-1', 'from A')

    const picBA = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2, 2, 2])], { type: 'image/png' })
    await cross(b, READER, a, AUTHOR, logB, logA, picBA, 'post-ba-1', 'from B')

    // Each log now holds both posts: its own and the peer's.
    expect(await logA.listAllOperations()).toHaveLength(2)
    expect(await logB.listAllOperations()).toHaveLength(2)
  })
})
