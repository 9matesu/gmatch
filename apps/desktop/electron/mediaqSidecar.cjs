'use strict'

/**
 * mediaq sidecar: runs the installed mediaq REST server (uv tool) as a child
 * process on 127.0.0.1 and waits for /health. Same lifecycle shape as the Bun
 * apiSidecar: adopt an already-healthy server, otherwise spawn one, and always
 * stop it on quit.
 */

const { spawn } = require('node:child_process')

const PORT = Number(process.env.GMATCH_MEDIAQ_PORT || 8765)
const BASE = `http://127.0.0.1:${PORT}`

let proc = null
let intentionalStop = false
let lastDeps = null
let restartTimer = null
let restartAttempt = 0
let readyHandler = null

function setReadyHandler(fn) { readyHandler = fn || null }

function scheduleRestart() {
  if (restartTimer || intentionalStop || !lastDeps) return
  const delay = Math.min(30_000, 1000 * 2 ** Math.min(restartAttempt, 5))
  restartAttempt += 1
  restartTimer = setTimeout(() => {
    restartTimer = null
    if (intentionalStop || !lastDeps) return
    startMediaq(lastDeps).catch(() => scheduleRestart())
  }, delay)
  if (typeof restartTimer.unref === 'function') restartTimer.unref()
}

async function isHealthy(timeoutMs = 1500) {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const r = await fetch(`${BASE}/health`, { signal: controller.signal })
      return r.ok
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return false
  }
}

/**
 * Start the mediaq server. Adopts an already-healthy one (a previous run, or a
 * second window). Returns true when /health answers.
 * @param {{ mediaqBin: string, onLog?: (line: string) => void }} deps
 */
let startPromise = null
function startMediaq(deps) {
  if (startPromise) return startPromise
  startPromise = startMediaqInner(deps).finally(() => { startPromise = null })
  return startPromise
}

async function startMediaqInner({ mediaqBin, onLog }) {
  if (!mediaqBin) throw new Error('mediaq is not installed')
  intentionalStop = false
  lastDeps = { mediaqBin, onLog }
  if (await isHealthy()) {
    restartAttempt = 0
    try { readyHandler?.() } catch { /* best effort */ }
    return true
  }

  const child = spawn(mediaqBin, ['server', 'start', '--foreground'], {
    env: { ...process.env, MEDIAQ_SERVER__PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  proc = child
  const pump = (d) => {
    const line = String(d).trim()
    if (line && onLog) onLog(line)
  }
  child.stdout.on('error', () => {})
  child.stderr.on('error', () => {})
  child.stdout.on('data', pump)
  child.stderr.on('data', pump)
  child.on('error', (err) => {
    // An old child exiting after a replacement was assigned must not clear
    // the new one or claim it died.
    if (proc !== child) return
    if (onLog) onLog(`mediaq spawn error: ${err.message}`)
    proc = null
  })
  child.on('exit', () => {
    if (proc !== child) return
    proc = null
    if (!intentionalStop) {
      if (onLog) onLog('mediaq exited — restarting')
      scheduleRestart()
    }
  })

  for (let i = 0; i < 60; i++) {
    if (!proc) break
    if (await isHealthy()) {
      restartAttempt = 0
      try { readyHandler?.() } catch { /* best effort */ }
      return true
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  // Never leave a hung child on :8765 after a failed start.
  if (proc === child) {
    try { child.kill('SIGKILL') } catch { /* already dead */ }
    if (process.platform === 'win32' && child.pid) {
      try {
        const { execSync } = require('node:child_process')
        execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore', windowsHide: true })
      } catch { /* already dead */ }
    }
    proc = null
  }
  throw new Error('mediaq did not answer /health in time')
}

/** Stop the server WE started. Returns { stopped } so IPC can report the truth:
 *  an adopted server (healthy on boot, no child here) is not ours to kill. */
function stopMediaq() {
  intentionalStop = true
  if (restartTimer) { clearTimeout(restartTimer); restartTimer = null }
  if (!proc) return { stopped: false }
  const pid = proc.pid
  try {
    if (process.platform === 'win32' && pid) {
      const { execSync } = require('node:child_process')
      try {
        execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore', windowsHide: true })
      } catch {
        /* already dead */
      }
    }
  } catch {
    /* best effort */
  }
  try {
    proc.kill('SIGKILL')
  } catch {
    /* already dead */
  }
  proc = null
  return { stopped: true }
}

process.on('exit', () => stopMediaq())
process.on('SIGINT', () => {
  stopMediaq()
  process.exit(0)
})
process.on('SIGTERM', () => {
  stopMediaq()
  process.exit(0)
})

module.exports = { startMediaq, stopMediaq, isHealthy, setReadyHandler, BASE, PORT }