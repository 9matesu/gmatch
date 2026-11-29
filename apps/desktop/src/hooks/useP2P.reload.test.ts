import { describe, expect, it } from 'vitest'
import { SocialOperationLog, type LoggedOperation, type OperationLogBackend } from '../services/socialOperationLog'
import { broadcastPendingOperations } from '../services/socialOpTransport'

/**
 * A reload destroys the sockets but keeps the durable operation log. The boot
 * wave delegates to `broadcastPendingOperations`: pending-only (never a
 * delivered-op replay), deduped by the log's id, status/attempts advanced, and
 * with NO count cap — a 64-op replay window permanently starved older
 * never-acked operations on every reload. Pin that contract here.
 */
function memoryBackend(): OperationLogBackend & { store: Map<string, LoggedOperation> } {
  const store = new Map<string, LoggedOperation>()
  return {
    store,
    async put(entry) { store.set(entry.operationId, entry) },
    async get(id) { return store.get(id) ?? null },
    async getAll() { return [...store.values()] },
    async delete(id) { store.delete(id) },
  }
}

const opId = (n: number) => n.toString(16).padStart(64, '0')

async function seed(log: SocialOperationLog, n: number): Promise<string> {
  const id = opId(n)
  await log.append({
    operationId: id,
    actorId: 'a'.repeat(64),
    actorSequence: n,
    createdAt: n,
    record: { operationId: id, type: 'post.create' },
  })
  return id
}

describe('boot re-offer — every undelivered operation, no delivered replay', () => {
  it('re-offers all pending operations past 64 and advances their status', async () => {
    const log = new SocialOperationLog(memoryBackend())
    const ids: string[] = []
    for (let i = 1; i <= 70; i++) ids.push(await seed(log, i))
    await log.advanceStatus(ids[69], 'delivered')

    const sent: string[] = []
    const { sent: count } = await broadcastPendingOperations(log, (op) => {
      sent.push(op.operationId as string)
    })

    expect(count).toBe(69)
    expect(sent).toHaveLength(69)
    expect(sent).toContain(ids[0])
    expect(sent).toContain(ids[68])
    expect(sent).not.toContain(ids[69])

    const entries = await log.listAllOperations()
    const oldest = entries.find((e) => e.operationId === ids[0])!
    expect(oldest.status).toBe('sending')
    expect(oldest.attempts).toBe(1)
    expect(entries.find((e) => e.operationId === ids[69])!.status).toBe('delivered')
  })

  it('re-arms a stuck "sending" entry on the next boot', async () => {
    const log = new SocialOperationLog(memoryBackend())
    const id = await seed(log, 1)
    await log.advanceStatus(id, 'sending')

    const sent: string[] = []
    await broadcastPendingOperations(log, (op) => { sent.push(op.operationId as string) })

    expect(sent).toEqual([id])
    expect((await log.getEntry(id))!.attempts).toBe(1)
  })
})
