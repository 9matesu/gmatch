// Standalone test: server:relaunch must await the shared wallpaper restore
// before app.exit(0), which fires no before-quit hook.
// (run: node electron/ipc/server.test.cjs)
const assert = require('assert')
const Module = require('node:module')

const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { BrowserWindow: class {}, screen: { getPrimaryDisplay: () => ({}) } }
  return originalLoad.call(this, request, parent, isMain)
}
const registerServerHandlers = require('./server.cjs')
const registerDominationMediaHandlers = require('./domination-media.cjs')
Module._load = originalLoad

async function main() {
  const listeners = {}
  const handlers = {}
  const calls = []
  let winRestores = 0
  let deskRestores = 0
  let resolveWin
  let resolveDesk
  const wallpaperWin = {
    setWallpaperFromBuffer: async () => ({ ok: true }),
    restoreWallpaper: () => { winRestores += 1; return new Promise((r) => { resolveWin = r }) },
    cleanupWallpaperFiles: () => {},
    hasPendingSwap: () => winRestores === 0,
  }
  const desktopWallpaper = {
    setWallpaper: async () => ({ ok: true }),
    restoreWallpaper: () => { deskRestores += 1; return new Promise((r) => { resolveDesk = r }) },
    hasPendingSwap: () => deskRestores === 0,
  }
  const app = {
    on: (evt, fn) => { (listeners[evt] ||= []).push(fn) },
    quit: () => { calls.push('quit') },
    relaunch: () => { calls.push('relaunch') },
    exit: (code) => { calls.push(`exit:${code}`) },
  }

  // Register the real wallpaper hook first so server.cjs's restorePending uses
  // the SAME restore state the quit hook owns.
  registerDominationMediaHandlers({
    ipcMain: { handle: () => {} }, app, wallpaperWin, desktopWallpaper, domVideo: {}, mainLog: () => {},
  })
  registerServerHandlers({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn } },
    app,
    serverMode: { readWorldId: () => 'official', readServerMode: () => ({ mode: 'host' }), lanUrls: () => [] },
    apiSidecar: { API_BASE: 'http://127.0.0.1:8790', stopApi: () => {} },
    secureKV: { flush: () => {} },
  })

  const relaunch = handlers['server:relaunch']
  assert.strictEqual(typeof relaunch, 'function')
  const p = relaunch()
  assert.strictEqual(winRestores, 1, 'the shared Windows restore runs before the exit')
  assert.strictEqual(deskRestores, 1, 'the shared desktop restore runs before the exit')
  assert.deepStrictEqual(calls, [], 'no exit while a swapped wallpaper is still pending')

  resolveWin({ ok: true })
  resolveDesk({ ok: true })
  await p
  assert.deepStrictEqual(calls, ['relaunch', 'exit:0'], 'relaunch then hard exit, only after both restores')

  // A later before-quit (e.g. a cancelled relaunch) must not restore twice.
  for (const fn of listeners['before-quit'] || []) {
    fn({ preventDefault: () => { throw new Error('quit held after restore') } })
  }
  assert.strictEqual(winRestores, 1)
  assert.strictEqual(deskRestores, 1)
  console.log('server.test.cjs: all assertions passed')
}

main().catch((err) => { console.error(err); process.exit(1) })
