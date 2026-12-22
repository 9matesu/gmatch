// node electron/storage-integrity.test.cjs — headless plain-node style.
// Wave 1 storage fixes: one key for boot + sidecar, atomic writes with backup,
// decrypt/hash verification on reuse, and both content-hash aliases in the vault.
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const Module = require('node:module')

const { ensureStorageKey } = require('./storageKey.cjs')
const aead = require('./aeadFile.cjs')
const imageCache = require('./imageCache.cjs')
const mem = require('./diskImageCache.cjs')
const vault = require('./vault.cjs')
const { createSecureStore } = require('./secureStore.cjs')

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gmatch-wave1-'))

async function main() {
  // --- 1. fresh install: ONE key generated before init, readable after re-init --
  assert.strictEqual(fs.existsSync(path.join(tmp, 'storage.key')), false)
  const key = ensureStorageKey(tmp)
  assert.match(key, /^[0-9a-f]{64}$/)
  assert.strictEqual(fs.readFileSync(path.join(tmp, 'storage.key'), 'utf8'), key)
  assert.strictEqual(ensureStorageKey(tmp), key, 're-init loads the generated key')

  imageCache.init(tmp, 'test-agent', key)
  vault.init(tmp, key)
  const fresh = Buffer.from('FRESH-INSTALL-BYTES')
  const freshHash = sha256(fresh)
  const stored = mem.putContent(fresh)
  assert.ok(stored)
  assert.strictEqual(vault.putBytes(freshHash, 'image/jpeg', fresh, 'https://x.test/fresh.jpg').ok, true)
  assert.strictEqual(vault.unpin('https://x.test/fresh.jpg'), true)

  // A second manifest write leaves a .bak of the first one.
  assert.ok(fs.existsSync(path.join(tmp, 'media-vault', 'manifest.json.bak')))
  imageCache.init(tmp, 'test-agent', ensureStorageKey(tmp))
  vault.init(tmp, ensureStorageKey(tmp))
  assert.deepStrictEqual(vault.probe(freshHash), {
    state: 'local', local: `vault://f/${freshHash}`, mime: 'image/jpeg',
  })
  assert.strictEqual(await (await vault.serveVault(new Request(`vault://f/${freshHash}`))).text(), 'FRESH-INSTALL-BYTES')
  const cached = await imageCache.serveImage(new Request(`gmcache://f/${stored.key}`))
  assert.ok(Buffer.from(await cached.arrayBuffer()).equals(fresh), 'cache bytes readable after re-init')

  // --- 2. truncated manifest.json recovers from .bak -------------------------
  fs.writeFileSync(path.join(tmp, 'media-vault', 'manifest.json'), '{"https://x.test/fresh.jpg": {')
  vault.init(tmp, key)
  assert.strictEqual(vault.stats().files, 1, 'manifest recovered from .bak')
  assert.strictEqual(vault.probe(freshHash).state, 'local', 'bytes still resolvable')

  // --- 3. corrupt .enc is dropped on get(), rewritten on re-put --------------
  const corrupt = Buffer.from('CORRUPT-ENC-REPUT')
  const corruptHash = sha256(corrupt)
  const first = mem.putContent(corrupt)
  fs.writeFileSync(path.join(tmp, 'imgcache', `${first.key}.enc`), Buffer.from('truncated-garbage'))
  assert.strictEqual(mem.get(first.key), null, 'bad envelope is a miss')
  assert.strictEqual(mem.has(first.key), false, 'bad envelope is dropped from the index')
  const rep = mem.putContent(corrupt)
  assert.strictEqual(rep.reused, false, 'corrupt bytes are rewritten')
  assert.ok(mem.get(first.key).equals(corrupt), 're-put bytes are readable')
  imageCache._test.setMeta('https://x.test/corrupt.jpg', {
    key: first.key, hash: corruptHash, mime: 'image/jpeg', bytes: corrupt.length,
  })
  imageCache._test.saveIndex()
  const served = await imageCache.serveImage(new Request(`gmcache://f/${first.key}`))
  assert.ok(Buffer.from(await served.arrayBuffer()).equals(corrupt), 'imageCache serves the re-put picture')

  // --- 4. 40-hex alias resolves by probe/get in the SAME session ------------
  const aliasBytes = Buffer.from('ALIAS-BYTES')
  const aliasHash = sha256(aliasBytes)
  const short = aliasHash.slice(0, 40)
  assert.strictEqual(vault.putBytes(aliasHash, 'image/jpeg', aliasBytes, 'https://x.test/alias.jpg').ok, true)
  assert.deepStrictEqual(vault.probe(short), {
    state: 'local', local: `vault://f/${aliasHash}`, mime: 'image/jpeg',
  }, '40-hex alias probes without a restart')
  assert.strictEqual(vault.get(short), `vault://f/${aliasHash}`)
  assert.strictEqual(await (await vault.serveVault(new Request(`vault://f/${aliasHash}`))).text(), 'ALIAS-BYTES')
  assert.strictEqual(vault.remove(short), true)
  assert.strictEqual(vault.probe(aliasHash).state, 'absent', 'deleting the alias drops both index keys')

  // --- 5. poisoned install: legacy fallback key migrates small entries once --
  const poison = fs.mkdtempSync(path.join(os.tmpdir(), 'gmatch-poison-'))
  try {
    const poisonKey = ensureStorageKey(poison)
    const poisonEncKey = aead.keyFrom(poisonKey, poison)
    const legacyKey = aead.keyFrom(null, poison)
    const poisonDir = path.join(poison, 'media-vault')
    fs.mkdirSync(poisonDir, { recursive: true })
    const small = Buffer.from('POISONED-INSTALL-BYTES')
    const smallHash = sha256(small)
    const big = Buffer.alloc(8 * 1024 * 1024 + 1, 3)
    const bigHash = sha256(big)
    const smallFile = path.join(poisonDir, smallHash)
    const bigFile = path.join(poisonDir, bigHash)
    const bigRaw = aead.encrypt(big, legacyKey)
    fs.writeFileSync(smallFile, aead.encrypt(small, legacyKey))
    fs.writeFileSync(bigFile, bigRaw)
    fs.writeFileSync(path.join(poisonDir, 'manifest.json'), JSON.stringify({
      'https://x.test/poison.jpg': { file: smallHash, hash: smallHash, mime: 'image/jpeg', bytes: small.length, atime: Date.now(), pins: 1, enc: 1 },
      'https://x.test/big.mp4': { file: bigHash, hash: bigHash, mime: 'video/mp4', bytes: big.length, atime: Date.now(), pins: 1, enc: 1 },
    }))
    vault.init(poison, poisonKey)
    assert.strictEqual(vault.probe('https://x.test/poison.jpg').state, 'local', 'legacy key migrates the small blob')
    const migratedRaw = fs.readFileSync(smallFile)
    assert.ok(aead.decrypt(migratedRaw, poisonEncKey).equals(small), 're-encrypted under the generated key')
    assert.strictEqual(aead.decrypt(migratedRaw, legacyKey), null, 'no longer encrypted under the legacy key')

    const warns = []
    const origWarn = console.warn
    console.warn = (msg) => warns.push(msg)
    try {
      assert.deepStrictEqual(vault.probe('https://x.test/big.mp4'), { state: 'unreadable', reason: 'decrypt' })
    } finally {
      console.warn = origWarn
    }
    assert.ok(warns.some((w) => String(w).includes('legacy-key migration skipped')), 'large entry reports skip')
    assert.ok(fs.readFileSync(bigFile).equals(bigRaw), 'large entry is left untouched')
  } finally {
    fs.rmSync(poison, { recursive: true, force: true })
  }

  // --- 6. atomic writes with .bak for secure-kv.bin and server-mode.json -----
  const fakeDpapi = {
    available: true,
    encryptString: (s) => Buffer.from('ENC:' + s),
    decryptString: (b) => b.toString('utf8').slice(4),
  }
  const s1 = createSecureStore({ userDataPath: tmp, ...fakeDpapi })
  s1.set('k1', 'v1')
  s1.flush()
  s1.set('k2', 'v2')
  s1.flush()
  assert.ok(fs.existsSync(path.join(tmp, 'secure-kv.bin.bak')))
  fs.writeFileSync(path.join(tmp, 'secure-kv.bin'), '{truncated')
  const s2 = createSecureStore({ userDataPath: tmp, ...fakeDpapi })
  assert.strictEqual(s2.get('k1'), 'v1', 'secure-kv recovered from .bak')
  assert.strictEqual(s2.get('k2'), null)

  const smDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmatch-sm-bak-'))
  const originalLoad = Module._load
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: () => smDir } }
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    const smPath = require.resolve('./server-mode.cjs')
    delete require.cache[smPath]
    const sm = require('./server-mode.cjs')
    sm.writeServerMode('client', 'http://friend:8790', 'w_bak')
    sm.writeServerMode('host', '')
    assert.ok(fs.existsSync(path.join(smDir, 'server-mode.json.bak')))
    fs.writeFileSync(path.join(smDir, 'server-mode.json'), '{truncated')
    delete require.cache[smPath]
    const sm2 = require('./server-mode.cjs')
    assert.strictEqual(sm2.readWorldId(), 'w_bak', 'server-mode recovered from .bak')
  } finally {
    Module._load = originalLoad
    delete require.cache[require.resolve('./server-mode.cjs')]
    fs.rmSync(smDir, { recursive: true, force: true })
  }

  // --- 7. main.cjs hands the ONE key to both stores and the sidecar ----------
  const mainSrc = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8')
  const keyAt = mainSrc.indexOf('ensureStorageKey(')
  assert.ok(keyAt > 0)
  assert.ok(keyAt < mainSrc.indexOf('imageCache.init('))
  assert.ok(keyAt < mainSrc.indexOf('vault.init('))
  assert.ok(mainSrc.includes('apiSidecar.startApi(storageKey)'), 'sidecar receives the same key')

  console.log('storage-integrity: all assertions passed')
}

main().then(
  () => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0) },
  (err) => {
    console.error('storage-integrity FAILED:', err)
    fs.rmSync(tmp, { recursive: true, force: true })
    process.exit(1)
  },
)
