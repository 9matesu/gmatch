// The install's ONE storage encryption key (64 hex), shared by the API
// sidecar (STORAGE_ENCRYPTION_KEY), the media vault and the picture LRU.
// Generated-or-loaded ONCE at boot (main.cjs) and passed to every consumer:
// handing out null on a first launch made the vault/LRU encrypt under the
// machine-bound fallback key while the sidecar generated a real key moments
// later, so first-session blobs became unreadable after a restart.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { writeFileAtomic } = require('./atomicWrite.cjs')

function isStorageKey(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value.trim())
}

function storageKeyPath(userDataPath) {
  return path.join(String(userDataPath), 'storage.key')
}

/** Valid env key > persisted key (`.bak` included) > freshly generated one,
 *  persisted atomically. A generated key is returned even when persisting
 *  fails, so every consumer this session still shares the same value. */
function ensureStorageKey(userDataPath, envKey) {
  if (isStorageKey(envKey)) return envKey.trim()
  const keyPath = storageKeyPath(userDataPath)
  for (const p of [keyPath, `${keyPath}.bak`]) {
    try {
      const saved = fs.readFileSync(p, 'utf8').trim()
      if (isStorageKey(saved)) return saved
    } catch { /* try the backup / generate below */ }
  }
  const key = crypto.randomBytes(32).toString('hex')
  try {
    writeFileAtomic(keyPath, key, { backup: true })
  } catch (e) {
    console.warn('[storage] could not persist storage key:', e.message)
  }
  return key
}

module.exports = { ensureStorageKey, isStorageKey, storageKeyPath }
