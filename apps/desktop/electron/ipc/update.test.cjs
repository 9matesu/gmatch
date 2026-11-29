// Standalone test for the update IPC surface (run: node electron/ipc/update.test.cjs).
// The quit belongs to updater.install(), which quits only after validation;
// the IPC layer must never quit the app before it knows the install succeeded.
const assert = require('assert')
const registerUpdateHandlers = require('./update.cjs')

async function main() {
  const handlers = {}
  const ipcMain = { handle: (name, fn) => { handlers[name] = fn } }
  let prematureQuits = 0
  let updaterQuits = 0
  let installResult = { ok: false, error: 'nothing downloaded yet' }
  let installCalls = 0
  const updater = {
    check: async () => ({ phase: 'current' }),
    getState: () => ({ phase: 'idle' }),
    // The real updater calls app.quit() here, after validation and spawning.
    install: () => { installCalls += 1; updaterQuits += 1; return installResult },
  }
  registerUpdateHandlers({
    ipcMain,
    app: { getVersion: () => '1.0.0' },
    getUpdater: () => updater,
    onInstall: () => { prematureQuits += 1 },
  })
  assert.deepStrictEqual(Object.keys(handlers).sort(), ['update:check', 'update:install', 'update:state'])

  const refused = await handlers['update:install']()
  assert.deepStrictEqual(refused, installResult, 'the real failure is returned to the renderer')
  assert.strictEqual(installCalls, 1)
  assert.strictEqual(updaterQuits, 1, 'exactly one quit, owned by the updater')
  assert.strictEqual(prematureQuits, 0, 'a refused install must not quit the app')

  installResult = { ok: true }
  assert.deepStrictEqual(await handlers['update:install'](), { ok: true })
  assert.strictEqual(updaterQuits, 2, 'the updater quits once on success; IPC does not quit again')
  assert.strictEqual(prematureQuits, 0, 'onInstall is never fired — no double quit')

  // Unsupported builds keep the same surface and report the reason.
  const bare = {}
  registerUpdateHandlers({
    ipcMain: { handle: (name, fn) => { bare[name] = fn } },
    app: { getVersion: () => '1.0.0' },
    getUpdater: () => null,
  })
  assert.deepStrictEqual(await bare['update:install'](), { ok: false, error: 'updates only work in packaged builds' })
  assert.strictEqual(updaterQuits, 2, 'no updater, no quit')

  console.log('update.test.cjs: all assertions passed')
}

main().catch((err) => { console.error(err); process.exit(1) })
