// Standalone test for the domination-media IPC quit hook + restorePending
// (run: node electron/ipc/domination-media.test.cjs).
const assert = require('assert')
const Module = require('node:module')

const originalLoad = Module._load
function loadModule() {
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { BrowserWindow: class {}, screen: { getPrimaryDisplay: () => ({}) } }
    return originalLoad.call(this, request, parent, isMain)
  }
  delete require.cache[require.resolve('./domination-media.cjs')]
  try {
    return require('./domination-media.cjs')
  } finally {
    Module._load = originalLoad
  }
}

function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

function fixtures() {
  const listeners = {}
  const counts = { win: 0, desk: 0 }
  const gates = { win: deferred(), desk: deferred() }
  const wallpaperWin = {
    setWallpaperFromBuffer: async () => ({ ok: true }),
    restoreWallpaper: () => { counts.win += 1; return gates.win.promise },
    cleanupWallpaperFiles: () => {},
    hasPendingSwap: () => counts.win === 0,
  }
  const desktopWallpaper = {
    setWallpaper: async () => ({ ok: true }),
    restoreWallpaper: () => { counts.desk += 1; return gates.desk.promise },
    hasPendingSwap: () => counts.desk === 0,
  }
  const state = { quits: 0, prevented: 0 }
  const app = {
    on: (evt, fn) => { (listeners[evt] ||= []).push(fn) },
    quit: () => { state.quits += 1 },
  }
  const event = { preventDefault: () => { state.prevented += 1 } }
  const fireBeforeQuit = () => { for (const fn of listeners['before-quit'] || []) fn(event) }
  const settle = () => { gates.win.resolve({ ok: true }); gates.desk.resolve({ ok: true }) }
  const register = (mod) => mod({
    ipcMain: { handle: () => {} }, app, wallpaperWin, desktopWallpaper, domVideo: {}, mainLog: () => {},
  })
  return { listeners, counts, gates, state, fireBeforeQuit, settle, register }
}

async function testBeforeQuit() {
  const mod = loadModule()
  const f = fixtures()
  f.register(mod)

  assert.strictEqual(f.listeners['will-quit'], undefined, 'no will-quit hook: one before-quit handler owns the restore')
  assert.ok(f.listeners['before-quit'] && f.listeners['before-quit'].length >= 1)

  f.fireBeforeQuit()
  assert.strictEqual(f.state.prevented, 1, 'the quit is held until restores settle')
  assert.strictEqual(f.state.quits, 0, 'no quit while the original wallpaper is still pending')
  assert.strictEqual(f.counts.win, 1, 'the Windows restore runs once')
  assert.strictEqual(f.counts.desk, 1, 'the cross-platform restore runs once')

  f.fireBeforeQuit() // a repeated quit while restoring must not double-run either restore
  assert.strictEqual(f.counts.win, 1, 'no second Windows restore')
  assert.strictEqual(f.counts.desk, 1, 'no second desktop restore')

  f.settle()
  await new Promise((resolve) => setImmediate(resolve))
  assert.strictEqual(f.state.quits, 1, 'the re-quit happens once, after BOTH restores')

  f.fireBeforeQuit() // the re-entrant quit must be allowed through
  assert.strictEqual(f.state.prevented, 1, 'the re-entrant quit is no longer held')
  assert.strictEqual(f.counts.win, 1)
}

async function testRestorePending() {
  const mod = loadModule()
  assert.strictEqual(typeof mod.restorePending, 'function', 'restorePending is exported for app.exit(0) paths')
  const f = fixtures()
  f.register(mod)

  const p = mod.restorePending()
  assert.strictEqual(f.counts.win, 1, 'the SAME restore the quit hook uses runs')
  assert.strictEqual(f.counts.desk, 1)
  assert.strictEqual(f.state.quits, 0, 'restorePending never quits: the caller owns the exit')
  f.settle()
  await p

  // Once restored, neither a second call nor a later before-quit may redo it.
  await mod.restorePending()
  f.fireBeforeQuit()
  assert.strictEqual(f.counts.win, 1, 'no double restore across the two paths')
  assert.strictEqual(f.counts.desk, 1)
  assert.strictEqual(f.state.prevented, 0, 'nothing left to hold the quit for')
  assert.strictEqual(f.state.quits, 0)
}

async function testNoPendingSwap() {
  const mod = loadModule()
  const calls = []
  const wallpaper = { hasPendingSwap: () => false, restoreWallpaper: () => { calls.push('win') } }
  mod({
    ipcMain: { handle: () => {} },
    app: { on: () => {} },
    wallpaperWin: wallpaper,
    desktopWallpaper: null,
    domVideo: {},
    mainLog: () => {},
  })
  await mod.restorePending()
  assert.deepStrictEqual(calls, [], 'no restore when nothing is swapped')
}

async function main() {
  await testBeforeQuit()
  await testRestorePending()
  await testNoPendingSwap()
  console.log('domination-media.test.cjs: all assertions passed')
}

main().catch((err) => { console.error(err); process.exit(1) })
