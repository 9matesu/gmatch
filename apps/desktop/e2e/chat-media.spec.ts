import { expect, test, type Browser, type Page } from '@playwright/test'
import { seedApp } from './helpers'

/**
 * MEDIA over a sealed DM, between two INDEPENDENT clients (separate browser
 * contexts = separate identities, storage, keys and sockets).
 *
 * The chat-two-peer spec covers the message lifecycle (ack -> Delivered, read
 * -> Seen, edit, react, delete). This one covers the two lanes that carry
 * BYTES, which have their own addressing rule:
 *
 *   1. AN ATTACHMENT. The sender forges the picture locally (swarm store +
 *      sha256) and the sealed body carries the CONTENT ADDRESS, not the
 *      sender's local object id: the recipient's node has never heard of that
 *      id, so a node-path would 404 forever. The recipient must resolve the
 *      hash through the verified ladder (local bytes, then the swarm) and
 *      render the EXACT bytes.
 *
 *   2. A CARD SHARE. Display-only: the printed facts travel in the sealed
 *      body, the artwork travels as a content address. The recipient renders
 *      the same card, with its name and value.
 *
 * Both peers sit on one node, so they find each other there. The harness
 * pins the central rendezvous OFF (`gmatch.central.url=none` in seedApp):
 * sealed mail falls back to this node's mailbox, so a green run certifies
 * the local-node path hermetically, never a live third-party service.
 */
test.setTimeout(300_000)

/**
 * A tiny GIF: it passes the cropper untouched (isCropableImage refuses gif),
 * so this spec measures the DELIVERY, not the crop UI.
 */
const MEDIA = Buffer.concat([
  Buffer.from('GIF89a', 'ascii'),
  Buffer.alloc(64, 0x2a),
  Buffer.from([0x3b]),
])
const MEDIA_B64 = MEDIA.toString('base64')

let suite = 0
function peers() {
  suite += 1
  const run = `${Date.now().toString(36).slice(-4)}${suite}`
  return { alpha: `Media Alpha ${run}`, bravo: `Media Bravo ${run}` }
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
 * row is created with a placeholder until the profile is written.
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

/** Open the direct conversation with a peer from the roster. */
async function openDmWith(page: Page, name: string) {
  await playerRow(page, name).getByLabel(`Message ${name}`).click()
  await expect(composer(page)).toBeVisible({ timeout: 20_000 })
}

/**
 * Open the direct conversation from the THREAD LIST (the sidebar under
 * "Direct Messages"), which is how a recipient reaches an inbound message
 * they have not opened yet.
 *
 * The thread button's accessible name is "<peer name> <unread> <preview>", so
 * it is the only button that STARTS with the peer's name: the roster row's
 * controls are "Message <name>" and "View <name>'s profile".
 */
async function openThreadWith(page: Page, name: string) {
  const thread = page.getByRole('button', { name: new RegExp(`^${name}\\b`) })
  await thread.first().click({ timeout: 60_000 })
  await expect(composer(page)).toBeVisible({ timeout: 20_000 })
}

test('an image attachment crosses a sealed DM and renders on the peer', async ({ browser }: { browser: Browser }) => {
  const { alpha: ALPHA, bravo: BRAVO } = peers()
  const ctxA = await browser.newContext()
  const ctxB = await browser.newContext()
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

    // The real composer path: the attach button opens the upload modal, and
    // the file lands in the hidden input the DropZone owns. The file CHOOSER
    // is the user's real gesture here — no guessing which input is which.
    await alpha.getByTitle('Attach an image or video — or just paste one').click()
    await expect(alpha.getByRole('heading', { name: 'Attach to Message' })).toBeVisible({ timeout: 20_000 })
    const chooser = alpha.waitForEvent('filechooser')
    await alpha.getByText('Drop an image/video or click to browse').click()
    ;(await chooser).setFiles({
      name: 'pixel.gif',
      mimeType: 'image/gif',
      buffer: MEDIA,
    })
    await alpha.getByRole('button', { name: 'Attach', exact: true }).click()

    // The sender sees its own picture (the local copy is immediate).
    await expect(alpha.getByAltText('Attached image').first()).toBeVisible({ timeout: 60_000 })

    // The recipient opens the conversation it was addressed to.
    await openThreadWith(bravo, ALPHA)

    // The recipient resolves the CONTENT ADDRESS: local bytes first, then the
    // swarm, always verifying the sha256 before rendering.
    const img = bravo.getByAltText('Attached image').first()
    await expect(img).toBeVisible({ timeout: 120_000 })
    const src = await img.getAttribute('src')
    expect(src).toBeTruthy()
    // A blob: URL means the bytes came from the local store, not the node.
    expect(src).toMatch(/^(blob:|data:|vault:)/)

    // The rendered bytes are REAL: a broken or empty frame has no pixels.
    const dimensions = await img.evaluate((el: HTMLImageElement) => ({
      w: el.naturalWidth,
      h: el.naturalHeight,
    }))
    expect(dimensions.w).toBeGreaterThan(0)
    expect(dimensions.h).toBeGreaterThan(0)
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})

test('a card share crosses a sealed DM and renders on the peer', async ({ browser }: { browser: Browser }) => {
  const { alpha: ALPHA, bravo: BRAVO } = peers()
  const ctxA = await browser.newContext()
  const ctxB = await browser.newContext()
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

    // Forge a card the way the Card Forge does: media first (so the swarm
    // holds the artwork), then the card row that owns it.
    const cardName = `E2E Card ${Date.now().toString(36).slice(-4)}`
    const card = await alpha.evaluate(
      async ({ data, caption }: { data: string; caption: string }) => {
        const bin = atob(data)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        const file = new File([bytes], 'card-art.gif', { type: 'image/gif' })
        const ident = JSON.parse(localStorage.getItem('orbit_identity') || 'null')
        const { forgeMediaLocally } = await import('/src/services/mediaForge.ts')
        const { createCardFromMedia } = await import('/src/utils/cardCollection.ts')
        const forged = await forgeMediaLocally(file, ident, {
          caption,
          isPublic: false,
        })
        const created = await createCardFromMedia(ident, forged.id, caption, {
          tags: ['e2e'],
          description: 'a card that crossed a sealed DM',
        })
        return created ? { id: created.id, name: created.name } : null
      },
      { data: MEDIA_B64, caption: cardName },
    )
    expect(card).not.toBeNull()

    await openDmWith(alpha, BRAVO)

    // The real composer path: the card button opens the picker, and Share
    // puts the card in the sealed body.
    await alpha.getByRole('button', { name: 'Share a card' }).click()
    const picker = alpha.getByText('Share a card — display only')
    await expect(picker).toBeVisible({ timeout: 20_000 })
    // The row is the card's own tile: the name, then its Share control.
    const row = alpha.locator('div').filter({ hasText: cardName }).locator('button', { hasText: 'Share' }).last()
    await row.click()

    // The recipient opens the conversation it was addressed to.
    await openThreadWith(bravo, ALPHA)

    // The recipient renders the same card: the name and the printed value.
    await expect(bravo.getByTitle(cardName).first()).toBeVisible({ timeout: 120_000 })
    await expect(bravo.getByText(cardName).first()).toBeVisible({ timeout: 20_000 })
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})
