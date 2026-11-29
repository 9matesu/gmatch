import { expect, test, type Browser, type Page } from '@playwright/test'
import { seedApp } from './helpers'

/**
 * Feeding challenge, end to end, between TWO INDEPENDENT clients (separate
 * browser contexts = separate identities, keys, storage, secure KV and mail
 * sockets) on the same real node.
 *
 * Every leg rides production wires: fc_* transitions are sealed envelopes on
 * the courier/DM lane, and the guest's pictures come from the verified swarm
 * ladder (`requestSwarmObject` with `expectedHash`) over the node's WS relay.
 * Nothing here mocks a transport. A leg that cannot be driven fails loudly.
 */
test.setTimeout(300_000)

let suite = 0
function peers() {
  suite += 1
  const run = `${Date.now().toString(36).slice(-4)}${suite}`
  return { alpha: `Feed Alpha ${run}`, bravo: `Feed Bravo ${run}` }
}

interface MatchView {
  id: string
  peerId: string
  role: 'host' | 'guest'
  round: number
  attempts: number
  phase: string
  cropHash?: string
  fullHash?: string
  wins: number
  losses: number
}
interface Snapshot {
  match: MatchView | null
  tally: { wins: number; losses: number }
}

function playerRow(page: Page, name: string) {
  return page.getByTestId('chat-player-row').filter({ hasText: name })
}
function composer(page: Page) {
  return page.getByLabel('Write a message')
}

async function publishDisplayName(page: Page, name: string) {
  await expect
    .poll(
      async () => {
        try {
          await page.evaluate(async (displayName: string) => {
            const mod = await import('/src/utils/api.ts')
            const ident = JSON.parse(localStorage.getItem('orbit_identity') || 'null')
            const res = await mod.orbitFetch('/api/users/profile', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ display_name: displayName }),
            }, ident)
            if (!res.ok) throw new Error(`display name PATCH failed: ${res.status}`)
          }, name)
          return true
        } catch (err) {
          const message = String((err as Error)?.message ?? err)
          if (/Execution context was destroyed|Target closed|frame was detached|navigation/i.test(message)) return false
          throw err
        }
      },
      { timeout: 30_000, message: `could not publish display name ${name}` },
    ).toBe(true)
}

async function waitForPeer(page: Page, name: string) {
  await expect(playerRow(page, name)).toBeVisible({ timeout: 60_000 })
}

async function openDmWith(page: Page, name: string) {
  await playerRow(page, name).getByLabel(`Message ${name}`).click()
  await expect(composer(page)).toBeVisible({ timeout: 20_000 })
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const { loadFeedingChallenge } = await import('/src/utils/feedingChallengeStore.ts')
    const identity = JSON.parse(localStorage.getItem('orbit_identity') || 'null')
    const data = loadFeedingChallenge(identity?.orbitId)
    return { match: data.matches[0] ?? null, tally: data.tally }
  })
}

/** State is durable and transition-idempotent, so the exact tuple is the assertion. */
async function expectState(page: Page, tuple: string) {
  await expect.poll(async () => {
    const m = (await snapshot(page)).match
    return m ? `${m.round}:${m.phase}:${m.attempts}` : ''
  }, { timeout: 60_000, message: `feeding state never became ${tuple}` }).toBe(tuple)
}

async function openOverlay(page: Page) {
  await page.getByTestId('feeding-challenge-open').click()
  await expect(page.getByTestId('feeding-overlay')).toBeVisible({ timeout: 20_000 })
}

/**
 * Seed a real PNG through the app's own DropZone file input. The bytes are
 * drawn in the browser (no hardcoded fixture pixels) and the hidden answer is
 * only ever typed into the host's local form — never a wire field.
 */
async function uploadPicture(page: Page, color: string) {
  await page.evaluate(async (fill: string) => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 240
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = fill
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(120, 80, 80, 80)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
    const file = new File([blob], `foe-${fill.replace('#', '')}.png`, { type: 'image/png' })
    const input = document.querySelector('[data-testid="feeding-overlay"] input[type="file"]') as HTMLInputElement
    if (!input) throw new Error('feeding picture input missing')
    const transfer = new DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, color)
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(page.getByAltText('Selected picture')).toBeVisible({ timeout: 20_000 })
}

/** invite -> guest Accept -> host sends the crop, through the sealed lane. */
async function inviteAcceptCrop(alpha: Page, bravo: Page) {
  await openOverlay(alpha)
  await uploadPicture(alpha, '#c62828')
  await alpha.getByLabel('Question').fill('What colour is the square?')
  await alpha.getByLabel('Hidden answer').fill('red')
  await alpha.getByRole('button', { name: 'Send challenge' }).click()
  await expectState(alpha, '1:invited:0')

  await expect(bravo.getByTestId('feeding-challenge-chip')).toBeVisible({ timeout: 60_000 })
  await expect(bravo.getByTestId('feeding-challenge-chip')).toHaveText(/Invite/)
  await bravo.getByTestId('feeding-challenge-chip').click()
  await expect(bravo.getByTestId('feeding-overlay')).toBeVisible()
  await expect(bravo.getByRole('button', { name: 'Accept challenge' })).toBeVisible()
  await bravo.getByRole('button', { name: 'Accept challenge' }).click()

  await expectState(alpha, '1:awaiting_crop:0')
  await expect(alpha.getByRole('button', { name: 'Send picture' })).toBeVisible()
  await alpha.getByRole('button', { name: 'Send picture' }).click()
  await expectState(bravo, '1:awaiting_answer:0')
  const match = (await snapshot(bravo)).match
  if (!match?.cropHash || !match.fullHash) throw new Error('guest never learned the content hashes')
  return match
}

async function pair(browser: Browser) {
  const { alpha: ALPHA, bravo: BRAVO } = peers()
  const ctxA = await browser.newContext()
  const ctxB = await browser.newContext()
  const alpha = await ctxA.newPage()
  const bravo = await ctxB.newPage()
  const idA = await seedApp(alpha, { displayName: ALPHA })
  const idB = await seedApp(bravo, { displayName: BRAVO })
  await alpha.goto('/#/messages')
  await bravo.goto('/#/messages')
  await publishDisplayName(alpha, ALPHA)
  await publishDisplayName(bravo, BRAVO)
  await alpha.reload()
  await bravo.reload()
  await waitForPeer(alpha, BRAVO)
  await waitForPeer(bravo, ALPHA)
  await openDmWith(alpha, BRAVO)
  await openDmWith(bravo, ALPHA)
  return { ctxA, ctxB, alpha, bravo, ALPHA, BRAVO, idA, idB }
}

test('the guest pulls verified media, wins the match, and a reload resumes the round once', async ({ browser }: { browser: Browser }) => {
  const { ctxA, ctxB, alpha, bravo, ALPHA, BRAVO } = await pair(browser)
  try {
    const match = await inviteAcceptCrop(alpha, bravo)

    // The guest replica holds no bytes of its own. It must fetch BOTH content
    // addresses through the verified ladder and register them locally before
    // it shows a picture; the host only advertised them over the swarm.
    await expect.poll(async () => bravo.evaluate(async (hash: string) => {
      const mod = await import('/src/utils/p2pSwarm.ts')
      return mod.hasLocalObject(hash)
    }, match.fullHash), { timeout: 60_000, message: 'full picture was never registered by the guest' }).toBe(true)
    const verified = await bravo.evaluate(async (hash: string) => {
      const mod = await import('/src/utils/p2pSwarm.ts')
      const blob = await mod.getLocalObject(hash)
      return !!blob && (await mod.sha256HexBlob(blob)) === hash
    }, match.fullHash)
    expect(verified, 'guest bytes do not hash to the content address').toBe(true)
    await expect(bravo.getByAltText('Crop')).toBeVisible({ timeout: 30_000 })
    await expect.poll(async () => bravo.getByAltText('Crop').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)

    // Round 1: correct answer -> host Approve -> guest sees the FULL picture.
    await bravo.getByLabel('Your answer').fill('red')
    await bravo.getByRole('button', { name: 'Send answer' }).click()
    await expectState(bravo, '1:awaiting_review:1')
    await expect(alpha.getByText('red', { exact: true })).toBeVisible({ timeout: 30_000 })
    await alpha.getByRole('button', { name: 'Approve' }).click()
    await expectState(bravo, '1:revealed:1')
    await expect(bravo.getByAltText('Full picture')).toBeVisible({ timeout: 30_000 })
    await expect(bravo.getByText('Correct')).toBeVisible()
    await expect.poll(async () => bravo.getByAltText('Full picture').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)

    // Round 2, first wrong answer: pixelated full picture and ONE retry.
    await alpha.getByRole('button', { name: 'Next round' }).click()
    await expectState(bravo, '2:awaiting_answer:0')
    await bravo.getByLabel('Your answer').fill('blue')
    await bravo.getByRole('button', { name: 'Send answer' }).click()
    await expectState(alpha, '2:awaiting_review:1')
    await alpha.getByRole('button', { name: 'Reject' }).click()
    await expectState(bravo, '2:awaiting_answer:1')
    await expect(bravo.getByAltText('Pixelized picture')).toBeVisible({ timeout: 30_000 })
    await expect(bravo.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect.poll(async () => bravo.getByAltText('Pixelized picture').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
    // The downscale is proven, not inferred from the alt text: the img carries
    // a locally generated JPEG data URL and renders it with nearest-neighbour.
    const pixelated = await bravo.getByAltText('Pixelized picture').evaluate((img: HTMLImageElement) => ({
      src: img.getAttribute('src') || '',
      rendering: getComputedStyle(img).imageRendering,
    }))
    expect(pixelated.src, 'pixelation must be a local canvas-generated JPEG').toMatch(/^data:image\/jpeg;base64,/)
    expect(pixelated.rendering).toBe('pixelated')

    // Mid-round RELOAD: same round, same attempt, and no duplicated score.
    await alpha.reload()
    await bravo.reload()
    await openDmWith(alpha, BRAVO)
    await openDmWith(bravo, ALPHA)
    await openOverlay(alpha)
    await expectState(bravo, '2:awaiting_answer:1')
    expect((await snapshot(bravo)).tally).toEqual({ wins: 1, losses: 0 })
    expect((await snapshot(alpha)).tally).toEqual({ wins: 0, losses: 1 })
    await bravo.getByTestId('feeding-challenge-chip').click()
    await expect(bravo.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(bravo.getByLabel('Feeding record')).toContainText('1')

    // Second wrong answer in the round loses it, and the score moves ONCE.
    await bravo.getByLabel('Your answer').fill('blue')
    await bravo.getByRole('button', { name: 'Try again' }).click()
    await expectState(alpha, '2:awaiting_review:2')
    await alpha.getByRole('button', { name: 'Reject' }).click()
    await expectState(bravo, '2:round_over:2')
    await expect(bravo.getByText('Round lost')).toBeVisible()
    expect((await snapshot(bravo)).tally).toEqual({ wins: 1, losses: 1 })

    // Round 3 correct -> first to two wins.
    await alpha.getByRole('button', { name: 'Next round' }).click()
    await expectState(bravo, '3:awaiting_answer:0')
    await bravo.getByLabel('Your answer').fill('red')
    await bravo.getByRole('button', { name: 'Send answer' }).click()
    await expectState(alpha, '3:awaiting_review:1')
    await alpha.getByRole('button', { name: 'Approve' }).click()
    await expectState(bravo, '3:finished:1')
    await expect(bravo.getByText('Match won')).toBeVisible()
    expect((await snapshot(bravo)).tally).toEqual({ wins: 2, losses: 1 })
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})

test('malformed sealed fc bodies are rejected on the wire without a crash or a score', async ({ browser }: { browser: Browser }) => {
  const { ctxA, ctxB, alpha, bravo, idB } = await pair(browser)
  try {
    const match = await inviteAcceptCrop(alpha, bravo)
    const before = await snapshot(bravo)

    // Real sealed envelopes: a valid DM proves the peer actually drained the
    // mailbox, while three malformed fc bodies must be routed on and dropped.
    const sent = await alpha.evaluate(async ({ guestId, matchId }) => {
      const { orbitFetch } = await import('/src/utils/api.ts')
      const { MailClient } = await import('/src/utils/mail-client.ts')
      const { encodeDmBody } = await import('/src/utils/mail-dm.ts')
      const identity = JSON.parse(localStorage.getItem('orbit_identity') || 'null')
      const res = await orbitFetch('/api/users', {}, identity)
      const users: Array<{ id: string; publicKey: string; encryptionPubKey: string }> = await res.json()
      const target = users.find((u) => u.id === guestId)
      if (!target?.publicKey || !target?.encryptionPubKey) throw new Error('guest keys unavailable on the node')
      // Sign these PUTs with the real identity: the node's per-IP anonymous
      // bucket is shared by both browser contexts and rate-limits a burst.
      const client = new MailClient({
        apiBase: '',
        identity,
        log: () => {},
        fetchImpl: ((url: string, init?: RequestInit) => orbitFetch(url, init ?? {}, identity)) as unknown as typeof fetch,
      })
      const bodies = [
        encodeDmBody({ id: 'dm-wire-check', peerId: guestId, own: true, text: 'wire-check', ts: Date.now(), status: 'sending' }, undefined),
        JSON.stringify({ k: 'fc_verdict', id: 'bad-verdict', m: matchId, t: 'bad', r: 99, v: 'maybe' }),
        JSON.stringify({ k: 'fc_crop', id: 'bad-crop', m: matchId, t: 'bad', r: 1, c: 'not-a-hash', f: 'still-not' }),
        JSON.stringify({ k: 'fc_unknown', id: 'bad-kind', m: matchId, t: 'bad', r: 1 }),
      ]
      for (const body of bodies) {
        await client.send(body, 'mail', { publicKeyHex: target.publicKey, encryptionPubHex: target.encryptionPubKey })
      }
      return bodies.length
    }, { guestId: idB.orbitId, matchId: match.id })
    expect(sent).toBe(4)

    // The real wire DID land: the honest DM is rendered.
    await expect(bravo.getByText('wire-check').first()).toBeVisible({ timeout: 60_000 })
    // None of the malformed bodies became a chat row or a match transition.
    await expect(bravo.locator('[data-message-row]', { hasText: 'fc_' })).toHaveCount(0)
    expect(await snapshot(bravo)).toEqual(before)

    // And the guest is still playable after the bad frames.
    await bravo.getByLabel('Your answer').fill('red')
    await bravo.getByRole('button', { name: 'Send answer' }).click()
    await expectState(alpha, '1:awaiting_review:1')
    await alpha.getByRole('button', { name: 'Approve' }).click()
    await expectState(bravo, '1:revealed:1')
    await expect(bravo.getByAltText('Full picture')).toBeVisible()
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})
