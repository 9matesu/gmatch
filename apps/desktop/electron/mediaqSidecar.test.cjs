// Standalone test for the mediaq sidecar lifecycle
// (run: node electron/mediaqSidecar.test.cjs).
const assert = require('assert')
const Module = require('node:module')

const originalLoad = Module._load
const originalFetch = globalThis.fetch
const children = []
let healthy = false
Module._load = function (request, parent, isMain) {
  if (request === 'node:child_process') {
    return {
      spawn: () => {
        const handlers = {}
        const child = {
          pid: 6000 + children.length,
          stdout: { on() {} },
          stderr: { on() {} },
          on(evt, fn) { handlers[evt] = fn },
          emit(evt, ...args) { if (handlers[evt]) handlers[evt](...args) },
          kill() {},
        }
        children.push(child)
        healthy = true
        return child
      },
      execSync: () => {},
    }
  }
  return originalLoad.call(this, request, parent, isMain)
}
globalThis.fetch = async () => ({ ok: healthy })
const sidecar = require('./mediaqSidecar.cjs')
Module._load = originalLoad

async function main() {
  const logs = []
  const log = (line) => logs.push(line)
  assert.strictEqual(await sidecar.startMediaq({ mediaqBin: 'mediaq', onLog: log }), true, 'first server started')
  const oldChild = children[0]
  assert.deepStrictEqual(sidecar.stopMediaq(), { stopped: true })

  healthy = false
  assert.strictEqual(await sidecar.startMediaq({ mediaqBin: 'mediaq', onLog: log }), true, 'replacement started')
  assert.strictEqual(children.length, 2, 'a second child was actually spawned')
  const logsBefore = logs.length
  oldChild.emit('exit')
  assert.strictEqual(logs.length, logsBefore, 'a stale exit is not reported as our server dying')
  assert.deepStrictEqual(
    sidecar.stopMediaq(), { stopped: true },
    'the replacement is still the owned child after the old one exits',
  )

  globalThis.fetch = originalFetch
  console.log('mediaqSidecar.test.cjs: all assertions passed')
}

main().catch((err) => {
  globalThis.fetch = originalFetch
  console.error(err)
  process.exit(1)
})
