// Standalone test for the Windows wallpaper restore (run: node electron/wallpaperWin.test.cjs).
// PowerShell is stubbed so a failed SPI_SETDESKWALLPAPER can be exercised
// without touching the real desktop.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('node:module')

const originalPath = path.join(os.tmpdir(), 'gmatch-wp-original.test.jpg')
fs.writeFileSync(originalPath, 'original')

const originalLoad = Module._load
let failSet = false
Module._load = function (request, parent, isMain) {
  if (request === 'child_process') {
    return {
      execFile: (_exe, args, _opts, cb) => {
        const cmd = args[args.indexOf('-Command') + 2] // first arg after the script
        if (cmd === 'get') return cb(null, originalPath, '')
        if (cmd === 'set') {
          if (failSet) return cb(new Error('powershell failed'), '', 'boom')
          return cb(null, 'ok', '')
        }
        return cb(null, '', '')
      },
    }
  }
  return originalLoad.call(this, request, parent, isMain)
}
const wallpaperWin = require('./wallpaperWin.cjs')
Module._load = originalLoad

async function main() {
  assert.strictEqual(process.platform, 'win32', 'this test stubs the Windows PowerShell path')
  assert.strictEqual(wallpaperWin.hasPendingSwap(), false, 'nothing pending before a swap')

  const set = await wallpaperWin.setWallpaperFromBuffer(Buffer.from('JPEG'), 'image/jpeg')
  assert.strictEqual(set.ok, true, `set succeeded: ${JSON.stringify(set)}`)
  assert.strictEqual(wallpaperWin.hasPendingSwap(), true, 'a successful swap owes a restore')

  failSet = true
  assert.deepStrictEqual(
    await wallpaperWin.restoreWallpaper(),
    { ok: false, reason: 'restore-failed' },
    'a failed restore reports the real outcome',
  )
  assert.strictEqual(
    wallpaperWin.hasPendingSwap(), true,
    'a failed restore keeps the swap pending, so the prank wallpaper can be retried',
  )

  failSet = false
  assert.strictEqual((await wallpaperWin.restoreWallpaper()).ok, true, 'the retry restores the original')
  assert.strictEqual(wallpaperWin.hasPendingSwap(), false, 'only a successful restore clears the pending swap')
  wallpaperWin.cleanupWallpaperFiles()
  fs.rmSync(originalPath, { force: true })
  console.log('wallpaperWin.test.cjs: all assertions passed')
}

main().catch((err) => { console.error(err); process.exit(1) })
