// Atomic file writes for the electron stores: write a temp file in the SAME
// directory, fsync it, then rename over the destination, so a crash or power
// loss mid-write can never leave a truncated file at the final name. With
// `backup`, the previous contents are first copied to `<path>.bak` so a reader
// can fall back to them when the primary is unreadable.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

function writeFileAtomic(filePath, data, { backup = false } = {}) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(
    dir,
    `.${path.basename(filePath)}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  )
  try {
    fs.writeFileSync(tmp, data)
    try {
      const fd = fs.openSync(tmp, 'r')
      try { fs.fsyncSync(fd) } catch { /* best effort */ }
      fs.closeSync(fd)
    } catch { /* best effort */ }
    if (backup) {
      try {
        if (fs.existsSync(filePath)) fs.copyFileSync(filePath, `${filePath}.bak`)
      } catch { /* a stale/absent backup beats no write */ }
    }
    try {
      fs.renameSync(tmp, filePath)
    } catch {
      // Windows can refuse a rename over a locked destination: replace once.
      try { fs.unlinkSync(filePath) } catch { /* already gone */ }
      fs.renameSync(tmp, filePath)
    }
  } finally {
    try { fs.rmSync(tmp, { force: true }) } catch { /* renamed away */ }
  }
}

/** Parsed JSON from `filePath`, falling back to `<filePath>.bak`. Null when
 *  neither parses. */
function parseJsonWithBackup(filePath) {
  if (!filePath) return null
  for (const p of [filePath, `${filePath}.bak`]) {
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8'))
    } catch { /* try the backup */ }
  }
  return null
}

module.exports = { writeFileAtomic, parseJsonWithBackup }
