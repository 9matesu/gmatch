// node electron/imageCache-updates.test.cjs — the picture cache ANNOUNCES a
// real write, and a cache HIT refreshes recency (so the viewer stays newest-first).
//
// The viewer used to load once on mount: a picture written while it was open
// never appeared until a manual Refresh. The hit branch never touched ts, so
// a re-viewed picture never moved to the top of the list either.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')

const cache = require('./imageCache.cjs')
const mem = require('./diskImageCache.cjs')

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmatch-imgcache-updates-'))
  const PICTURE = Buffer.from('a-real-picture-served-over-http')
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/jpeg' })
    res.end(PICTURE)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  try {
    cache.init(dir, 'UA', 'a'.repeat(64))

    // --- a REAL write emits exactly one update, with real counts ------------
    const sent = []
    cache.setWebContents({
      send: (channel, payload) => sent.push({ channel, payload }),
    })
    const url = `http://127.0.0.1:${port}/new.jpg`
    const local = await cache.cacheImage(url)
    assert.ok(local && local.startsWith('gmcache://f/'), 'the picture was written to the disk cache')
    assert.strictEqual(sent.length, 1, 'a real write emitted one update')
    assert.strictEqual(sent[0].channel, 'cache:updated', 'the renderer is notified on the shared channel')
    assert.strictEqual(sent[0].payload.files, 1, 'the payload reports the REAL file count')
    assert.strictEqual(sent[0].payload.bytes, mem.totalBytes(), 'the payload reports the REAL byte count')

    // --- a HIT is not a new write: no repeat event, but ts moves ------------
    // Plant an OLD ts on the same row (bytes already on disk) so the assertion
    // cannot depend on two Date.now() calls landing in the same millisecond.
    const key = local.slice('gmcache://f/'.length)
    cache._test.setMeta(url, {
      key, hash: mem.contentHash(PICTURE), mime: 'image/jpeg', bytes: PICTURE.length, ts: 1000,
    })
    assert.strictEqual(cache.list()[0].ts, 1000, 'the planted ts is observable')
    await cache.cacheImage(url)
    assert.strictEqual(sent.length, 1, 'a cache hit does not emit (no new bytes)')
    const after = cache.list()[0].ts
    assert.ok(after > 1000, `a cache hit refreshes recency (1000 -> ${after})`)

    // The refreshed ts is persisted, so the ordering survives a relaunch.
    cache.init(dir, 'UA', 'a'.repeat(64))
    assert.strictEqual(cache.list()[0].ts, after, 'the touched ts is written to the index')

    // --- a destroyed publisher never throws --------------------------------
    cache.setWebContents({ isDestroyed: () => true, send: () => { throw new Error('dead window') } })
    const local2 = await cache.cacheImage(`http://127.0.0.1:${port}/second.jpg`)
    assert.ok(local2 && local2.startsWith('gmcache://f/'), 'a dead publisher does not break caching')
    cache.setWebContents(null)
    console.log('imageCache update tests OK')
  } finally {
    await new Promise((resolve) => server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
