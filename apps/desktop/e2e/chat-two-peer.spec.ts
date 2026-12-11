import { expect, test, type Browser, type Page } from '@playwright/test'
import { seedApp } from './helpers'

// ONE browser smoke for the sealed-DM lane: when EVERY transport is cut, the
// row says "not delivered" instead of pretending. Everything else about the
// DM contract (send/ack/read/edit/react/delete, both directions, restart
// survival, mailbox-down resend) is pinned deterministically in
// src/utils/mail-dm.contract.test.ts — two managers over an in-memory hub,
// no browser, no timers. The full lifecycle used to live here as a UI journey
// and flaked on menus/scroll instead of failing on the contract.
test.setTimeout(300_000)

// Unique per TEST, not just per run: both tests drive one node database, so a
// shared name leaves test 1's identities matching test 2's directory lookups
// (Playwright then fails strict mode with two identical rows).
let suite = 0
function peers() {
  suite += 1
  const run = `${Date.now().toString(36).slice(-4)}${suite}`
  return { alpha: `Chat Alpha ${run}`, bravo: `Chat Bravo ${run}` }
}

function playerRow(page: Page, name: string) {
  return page.getByTestId('chat-player-row').filter({ hasText: name })
}

function composer(page: Page) {
  return page.getByLabel('Write a message')
}

/**
 * Give the identity a real name ON THE NODE, not just in localStorage: the
 * directory row the other client renders comes from /api/users, and a Users
 * row is created with a placeholder until the profile is written (the same
 * call onboarding makes).
 *
 * Retried, because the app can replace its own document while this is in
 * flight (the stale-API-base self-heal purges state and reloads), and a
 * `page.evaluate` issued into the replaced document dies with "Execution
 * context was destroyed". That is a harness race, not a failed PATCH: the
 * PATCH is idempotent, and only a navigation error is retried — a real HTTP
 * failure still throws.
 */
async function publishDisplayName(page: Page, name: string) {
  await expect
    .poll(
      async () => {
        try {
          await page.evaluate(async (displayName: string) => {
            const mod = await import('/src/utils/api.ts')
            const ident = JSON.parse(localStorage.getItem('orbit_identity') || 'null')
            const res = await mod.orbitFetch(
              '/api/users/profile',
              {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ display_name: displayName }),
              },
              ident,
            )
            if (!res.ok) throw new Error(`display name PATCH failed: ${res.status}`)
          }, name)
          return true
        } catch (err) {
          const message = String((err as Error)?.message ?? err)
          if (/Execution context was destroyed|Target closed|frame was detached|navigation/i.test(message)) {
            return false
          }
          throw err
        }
      },
      { timeout: 30_000, message: `could not publish display name ${name}` },
    )
    .toBe(true)
}

async function waitForPeer(page: Page, name: string) {
  await expect(playerRow(page, name)).toBeVisible({ timeout: 60_000 })
}

/** Open the DM thread with `name` from the directory's row action. */
async function openDmWith(page: Page, name: string) {
  await playerRow(page, name).getByLabel(`Message ${name}`).click()
  await expect(composer(page)).toBeVisible({ timeout: 20_000 })
}

/**
 * A message's whole ROW. `data-message-id` sits on the bubble alone, while the
 * timestamp, the Delivered/Seen mark, "not delivered" and the reaction chips
 * are siblings of it — so receipt assertions must scope to the row, not the
 * bubble.
 */
function messageRow(page: Page, text: string) {
  return page.locator('[data-message-row]', { hasText: text }).first()
}

/** The clickable bubble (clicking it opens that message's action menu). */
function bubble(page: Page, text: string) {
  return page.locator('[data-message-id]', { hasText: text }).first()
}

async function send(page: Page, text: string) {
  await composer(page).fill(text)
  await composer(page).press('Enter')
  await expect(bubble(page, text)).toBeVisible({ timeout: 20_000 })
}

test('an undeliverable DM says so instead of pretending', async ({ browser }: { browser: Browser }) => {
  const { alpha: ALPHA, bravo: BRAVO } = peers()
  // Every transport for ALPHA is cut at the CONTEXT level, before the page
  // exists, so the relay socket never opens. A route registered after boot
  // would miss the already-connected socket and the message would still go
  // out over the mesh.
  //
  // BOTH paths are cut because BOTH can carry a sealed DM now: the mailbox PUT
  // is the durable fallback, and the swarm relay (the node's /api/ws
  // WebSocket) is the mesh copy that reaches a peer whose mailbox is
  // unreachable. Cutting only the mailbox left the mesh free to deliver,
  // which is correct product behaviour and made this test's old premise
  // false.
  const ctxA = await browser.newContext()
  const ctxB = await browser.newContext()
  await ctxA.route('**/api/mail/**', (route) => route.abort('failed'))
  // BOTH relay sockets carry a sealed DM: the node's own relay (/api/ws) and
  // the hosted rendezvous relay (/api/swarm/ws). Each mock socket is closed
  // at once: a merely-mocked socket still opens client-side and would read
  // as "accepted" by the transport, which is not a cut at all.
  await ctxA.routeWebSocket(/\/api\/(ws|swarm\/ws)(\?|$)/, (ws) => ws.close())
  const alpha = await ctxA.newPage()
  const bravo = await ctxB.newPage()
  try {
    await seedApp(alpha, { displayName: ALPHA })
    await seedApp(bravo, { displayName: BRAVO })
    await alpha.goto('/#/messages')
    await bravo.goto('/#/messages')
    await publishDisplayName(alpha, ALPHA)
    await publishDisplayName(bravo, BRAVO)
    await alpha.reload()
    await bravo.reload()
    await waitForPeer(alpha, BRAVO)
    await waitForPeer(bravo, ALPHA)

    await openDmWith(alpha, BRAVO)
    await send(alpha, 'this one cannot leave')
    // The failure is stated, and it is stated on THAT message (the indicator
    // lives in the message row, next to the timestamp).
    await expect(alpha.getByText('not delivered', { exact: true })).toBeVisible({ timeout: 30_000 })
    // The failed message is ONE row. Two rows for one Enter is the bug this
    // guards: the row must state its failure, and there must be exactly one.
    await expect(messageRow(alpha, 'this one cannot leave').locator('[title="Not delivered"]')).toBeVisible({ timeout: 10_000 })
    await expect(alpha.locator('[data-message-row]', { hasText: 'this one cannot leave' })).toHaveCount(1)
    // Nothing invented on the other side.
    await expect(bravo.getByText('this one cannot leave')).toHaveCount(0)
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})
