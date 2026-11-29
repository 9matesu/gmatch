// node electron/diskImageCache.bound.test.cjs — exits 1 on failure.
// The encrypted disk LRU is a cache, not an archive: its ceiling is bounded.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const cache = require('./diskImageCache.cjs')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmatch-diskcache-bound-'))
try {
  assert.strictEqual(cache.getMaxBytes(), 300 * 1024 * 1024, 'the default ceiling is 300 MB')

  cache.init(dir, 'a'.repeat(64))
  cache.setMaxBytes(1024)
  for (let i = 0; i < 10; i += 1) cache.put(`k${i}`, Buffer.alloc(300))
  assert.ok(cache.totalBytes() <= 1024, 'encrypted bytes never exceed the ceiling')
  assert.ok(cache.size() < 10, 'oldest entries are evicted to stay under it')

  console.log('diskImageCache bound tests OK')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
