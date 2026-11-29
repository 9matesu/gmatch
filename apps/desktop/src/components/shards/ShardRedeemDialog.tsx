/** The one authorized crossing out of the idle economy (SPEC §2): a one-way,
 *  1000 shards → 1 g$ redemption. Shards are local; g$ is the node's ledger.
 *  Every number here is either a fixed published rate/cap or the node's real
 *  response — nothing is credited locally. */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Modal } from '../../ui/kit'
import { CHROME, COLOR, MONO, TRACKING, TYPE, classes } from '../../ui/styles'
import { getCurrentIdentity } from '../../hooks/useIdentity'
import { redeemShards } from '../../services/shardRedeem'
import { useGame } from '../../game/store'
import { useNow } from '../../hooks/useNow'
import { formatDate } from '../../utils/formatDate'
import { readScopedJson, writeScopedJson } from '../../utils/scopedSeen'

const SHARDS_PER_G = 1000
const COOLDOWN_KEY = 'gmatch.shardCooldown.v1'
const full = (n: number) => Math.floor(n).toLocaleString('en-US')

/** A local hint only: the ledger enforces the real cap. It can disable early,
 *  never credit g$ or spend shards, and a stale hint is harmless. */
function loadCooldown(scope: string | null): number {
  const raw = readScopedJson<unknown>(COOLDOWN_KEY, scope, 0)
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0
}

export default function ShardRedeemDialog({ onClose }: { onClose: () => void }) {
  const shards = useGame((s) => s.shards)
  const now = useNow(1000)
  const scope = getCurrentIdentity()?.orbitId ?? null
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [nextAt, setNextAt] = useState('')
  const [cooldownUntil, setCooldownUntil] = useState(() => loadCooldown(scope))

  const cooling = cooldownUntil > now
  const tooFew = shards < SHARDS_PER_G
  const nextLabel = cooling
    ? (formatDate(nextAt, true) || formatDate(new Date(cooldownUntil), true))
    : 'Available now'
  const reason = tooFew
    ? `Need ${full(SHARDS_PER_G)} shards — balance is ${full(shards)}.`
    : cooling
      ? `Cooling down until ${nextLabel}.`
      : ''

  const redeem = async () => {
    const identity = getCurrentIdentity()
    if (!identity) {
      setError('A signed-in wallet is needed — nothing was spent.')
      return
    }
    setPending(true)
    setError('')
    try {
      const result = await redeemShards(identity, SHARDS_PER_G)
      if (result.nextRedeemAt) setNextAt(result.nextRedeemAt)
      const parsed = Date.parse(result.nextRedeemAt)
      const until = Number.isFinite(parsed) && parsed > Date.now()
        ? parsed
        : result.retryAfterMs && result.retryAfterMs > 0 ? Date.now() + result.retryAfterMs : 0
      if (until) {
        writeScopedJson(COOLDOWN_KEY, identity.orbitId, until)
        setCooldownUntil(until)
      }
      if (result.ok) {
        // Spend only what the ledger says it took (a replay takes 0).
        useGame.getState().spendShards(result.shardsSpent)
        useGame.getState().notify(
          `Redeemed ${full(result.shardsSpent)} shards — +${full(result.grantedG)} g$ credited.`,
        )
        onClose()
      } else {
        const wait = result.retryAfterMs ? ` Retry in ${Math.ceil(result.retryAfterMs / 1000)}s.` : ''
        setError(`${result.error ?? 'The node refused the redemption.'}${wait}`)
      }
    } finally {
      setPending(false)
    }
  }

  return createPortal(
    <Modal title="Redeem shards" onClose={onClose} dismissable maxWidth="max-w-md">
      <div className="space-y-3">
        <dl className={classes(CHROME.statTile, 'grid grid-cols-[auto_1fr] gap-x-4 gap-y-2')}>
          <dt className={classes(MONO, TYPE.caption, COLOR.muted, TRACKING.wide, 'uppercase')}>Balance</dt>
          <dd data-testid="shard-redeem-balance" className={classes(MONO, TYPE.body, COLOR.fg)}>{full(shards)} shards</dd>
          <dt className={classes(MONO, TYPE.caption, COLOR.muted, TRACKING.wide, 'uppercase')}>Rate</dt>
          <dd data-testid="shard-redeem-rate" className={classes(MONO, TYPE.body, COLOR.fg)}>{full(SHARDS_PER_G)} shards → 1 g$</dd>
          <dt className={classes(MONO, TYPE.caption, COLOR.muted, TRACKING.wide, 'uppercase')}>Caps</dt>
          <dd data-testid="shard-redeem-caps" className={classes(MONO, TYPE.body, COLOR.fg)}>1 redemption / 6 hours · 5 g$ / 24 hours</dd>
          <dt className={classes(MONO, TYPE.caption, COLOR.muted, TRACKING.wide, 'uppercase')}>Next redeem</dt>
          <dd data-testid="shard-redeem-next" className={classes(MONO, TYPE.body, COLOR.fg)}>{nextLabel}</dd>
        </dl>
        {error && <p role="alert" className={classes(TYPE.body, 'text-retro-error')}>{error}</p>}
        <Button
          variant="primary"
          loading={pending}
          loadingLabel="Redeeming…"
          disabled={tooFew || cooling}
          title={reason || `One-way: ${full(SHARDS_PER_G)} shards for 1 g$ on the node`}
          onClick={() => void redeem()}
        >
          {`Redeem ${full(SHARDS_PER_G)} shards`}
        </Button>
        {reason && <p className={classes(TYPE.caption, COLOR.muted)}>{reason}</p>}
      </div>
    </Modal>,
    document.body,
  )
}
