import { expect, test, type Browser, type Page } from '@playwright/test'
import { seedApp, expectToast } from './helpers'

/**
 * THE post smoke: one post each way, through the real composer, landing
 * INTEGRAL on the other client's feed (caption + decoded media).
 *
 * This is the only browser spec the post verbs need. Everything below the
 * UI — postar/replicar/receber/aparecer/mídia as stages — is pinned
 * deterministically in src/services/posts.contract.test.ts (both directions)
 * and src/services/socialFeedJoin.test.ts (mailbox pipe). What only a
 * browser can prove is the last inch: the other client RENDERS the post with
 * its bytes decoded. Both peers are already online when each post is made,
 * so the append-triggered broadcast wave is exercised, not boot catch-up.
 */
test.setTimeout(300_000)
test.use({ contextOptions: { serviceWorkers: 'block' } })

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const RUN = Date.now().toString(36).slice(-4)

async function publishPost(page: Page, caption: string) {
  await page.getByRole('button', { name: 'Create a post', exact: true }).click()
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  const drop = page.getByText('Drop a file, click to browse, or paste from the clipboard')
  await expect(drop).toBeVisible({ timeout: 20_000 })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), drop.click()])
  await chooser.setFiles({ name: 'e2e-post.png', mimeType: 'image/png', buffer: PNG_1x1 })
  const use = page.getByRole('button', { name: 'Use this media', exact: true })
  await expect(use).toBeVisible({ timeout: 10_000 })
  await use.click()
  await page.getByPlaceholder('Write a caption...').fill(caption)
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await expectToast(page, 'Post shared.')
}

/** The post is on this feed COMPLETE: caption visible and media decoded. */
async function expectPostIntegral(page: Page, caption: string) {
  const card = page.locator('article', { hasText: caption }).first()
  await expect(card).toBeVisible({ timeout: 120_000 })
  await expect(card).not.toContainText('No preview')
  await expect
    .poll(
      () =>
        card.locator('img, video').first().evaluate((el) => {
          const media = el as HTMLImageElement & HTMLVideoElement
          return (media.naturalWidth ?? media.videoWidth ?? 0) > 0
        }),
      { timeout: 60_000, message: `media of "${caption}" never decoded on the peer feed` },
    )
    .toBe(true)
}

async function waitOnline(page: Page, peerId: string) {
  await expect
    .poll(
      async () => {
        try {
          return await page.evaluate(async (id: string) => {
            const { orbitFetch } = await import('/src/utils/api.ts')
            const identity = JSON.parse(localStorage.getItem('orbit_identity') || 'null')
            const res = await orbitFetch('/api/users/online', {}, identity)
            if (!res.ok) return false
            const data = await res.json().catch(() => null)
            return Array.isArray(data?.users) && data.users.some((u: { id: string }) => u.id === id)
          }, peerId)
        } catch (err) {
          // Boot self-heal replaces the document mid-poll; that is a harness
          // race, not a failed read — retry on the next tick.
          if (/Execution context was destroyed|Target closed|frame was detached|navigation/i.test(String((err as Error)?.message ?? err))) return false
          throw err
        }
      },
      { timeout: 60_000, message: `peer ${peerId.slice(0, 12)} never came online` },
    )
    .toBe(true)
}

test('a post lands integral on the other client feed, both ways', async ({ browser }: { browser: Browser }) => {
  const ctxA = await browser.newContext()
  const ctxB = await browser.newContext()
  const a = await ctxA.newPage()
  const b = await ctxB.newPage()
  try {
    const idA = await seedApp(a, { displayName: `Feed Smoke A ${RUN}` })
    const idB = await seedApp(b, { displayName: `Feed Smoke B ${RUN}` })
    await a.goto('/#/feed')
    await b.goto('/#/feed')
    await waitOnline(a, idB.orbitId)
    await waitOnline(b, idA.orbitId)

    const abCaption = `smoke post ab ${RUN}`
    await publishPost(a, abCaption)
    await expectPostIntegral(b, abCaption)

    const baCaption = `smoke post ba ${RUN}`
    await publishPost(b, baCaption)
    await expectPostIntegral(a, baCaption)
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})
