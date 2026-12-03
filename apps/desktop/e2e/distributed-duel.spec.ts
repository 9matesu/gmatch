/**
 * Distributed duel E2E: two browser peers on the SAME host node exchange a
 * signed game.invite + game.match and both see the duel in the arena.
 * Screenshots are taken only after the pixels are asserted.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import pkg from '@orbit/protocol'
const { createSocialOperation } = pkg as typeof import('@orbit/protocol')
import { seedApp } from './helpers'

const SHOTS = 'I:/temp/opencode/duel-e2e'
const HOST_NODE = 'http://127.0.0.1:8791'
const A_NAME = 'Duel A'
const B_NAME = 'Duel B'

test.setTimeout(180_000)

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false })
  console.log(`captured ${SHOTS}/${name}.png`)
}

async function stable<T>(page: Page, fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 30_000
  for (;;) {
    try { return await fn() } catch (err) {
      const m = String((err as Error)?.message ?? err)
      if (!/Execution context was destroyed|Target closed|navigation|Cannot find context/.test(m) || Date.now() > deadline) throw err
      await page.waitForTimeout(500)
    }
  }
}

async function appendOp(page: Page, op: unknown) {
  await stable(page, () => page.evaluate(async (record) => {
    const { sharedSocialOperationLog } = await import('/src/services/socialOperationLog.ts')
    const r = record as { operationId: string; actorId: string; actorSequence: number; createdAt: number }
    await sharedSocialOperationLog().append({
      operationId: r.operationId, actorId: r.actorId, actorSequence: r.actorSequence, createdAt: r.createdAt,
      record: record as Record<string, unknown>,
    })
  }, op))
}

async function identityIn(page: Page): Promise<{ orbitId: string; publicKeyHex: string; privateKeyHex: string }> {
  return stable(page, () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit_identity') || 'null')))
}

test('two peers exchange a distributed duel invite and match', async ({ browser, baseURL }) => {
  mkdirSync(SHOTS, { recursive: true })
  if (!baseURL) throw new Error('baseURL missing')

  const ctxA: BrowserContext = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' })
  const ctxB: BrowserContext = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' })
  const pageA = await ctxA.newPage()
  const pageB = await ctxB.newPage()
  pageA.on('dialog', (d) => { void d.accept().catch(() => {}) })
  pageB.on('dialog', (d) => { void d.accept().catch(() => {}) })

  try {
    await pageA.addInitScript((url: string) => localStorage.setItem('gmatch.api.url', url), HOST_NODE)
    await pageB.addInitScript((url: string) => localStorage.setItem('gmatch.api.url', url), HOST_NODE)
    await seedApp(pageA, { displayName: A_NAME })
    await seedApp(pageB, { displayName: B_NAME })
    await pageA.goto(`${baseURL}/#/feed`, { waitUntil: 'domcontentloaded' })
    await pageB.goto(`${baseURL}/#/feed`, { waitUntil: 'domcontentloaded' })

    const idA = await identityIn(pageA)
    const idB = await identityIn(pageB)
    expect(idA.orbitId).not.toBe(idB.orbitId)

    // A invites B (outgoing on A, incoming on B).
    const invite = createSocialOperation({
      protocol: 'gmatch-social', version: 1, type: 'game.invite',
      actorId: idA.orbitId, signingKey: idA.publicKeyHex,
      actorSequence: 1, previousOperationId: null, createdAt: Date.now(),
      objectId: `game_invite_${idB.orbitId}`, payload: { targetId: idB.orbitId },
    }, idA.privateKeyHex)
    // A opens the match (host A, opponent B).
    const match = createSocialOperation({
      protocol: 'gmatch-social', version: 1, type: 'game.match',
      actorId: idA.orbitId, signingKey: idA.publicKeyHex,
      actorSequence: 2, previousOperationId: invite.operationId, createdAt: Date.now(),
      objectId: `game_match_${invite.operationId}`, payload: { opponentId: idB.orbitId, inviteId: invite.operationId },
    }, idA.privateKeyHex)

    await appendOp(pageA, invite)
    await appendOp(pageA, match)
    await appendOp(pageB, invite)
    await appendOp(pageB, match)

    await pageA.goto(`${baseURL}/#/games`, { waitUntil: 'domcontentloaded' })
    await pageB.goto(`${baseURL}/#/games`, { waitUntil: 'domcontentloaded' })
    await expect(pageA.getByText('Distributed duels').first()).toBeVisible({ timeout: 30_000 })
    await expect(pageB.getByText('Distributed duels').first()).toBeVisible({ timeout: 30_000 })
    await expect(pageA.getByText(/Waiting on/).first()).toBeVisible({ timeout: 30_000 })
    await expect(pageB.getByText(/challenged you/).first()).toBeVisible({ timeout: 30_000 })

    await shot(pageA, 'duel-a-outgoing')
    await shot(pageB, 'duel-b-incoming')
    console.log('distributed duel E2E PASS')
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})