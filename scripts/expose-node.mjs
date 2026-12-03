#!/usr/bin/env node
/**
 * Expose THIS machine's gMatch node (:8790) as a single public access point.
 *
 * Two free paths, no paid infra:
 *   1. Tailscale Funnel (stable, no domain): if `tailscale` is in PATH,
 *      `tailscale funnel 8790` gives a permanent https://<host>.<tailnet>.ts.net
 *      URL. Requires a one-time `tailscale up` login.
 *   2. Cloudflare quick tunnel (no account): downloads the single `cloudflared`
 *      binary and runs `cloudflared tunnel --url http://127.0.0.1:8790`.
 *      Prints a https://<random>.trycloudflare.com URL. Ephemeral (changes each
 *      run) — good for a session, not a permanent address.
 *
 * The printed URL is the value to paste into:
 *   Settings → Servers → "Advanced address override"
 * The node then signs it into its presence beacon and directory row, so peers
 * dial THAT address instead of a LAN IP.
 *
 *   node scripts/expose-node.mjs            # auto (tailscale if present)
 *   node scripts/expose-node.mjs --cloudflare
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir, tmpdir } from 'node:os'

const PORT = process.env.GMATCH_API_PORT || '8790'
const ROOT = dirname(fileURLToPath(import.meta.url))
const TMP = process.env.GMATCH_TMP || join(tmpdir(), 'gmatch-expose')
mkdirSync(TMP, { recursive: true })
const forceCloudflare = process.argv.includes('--cloudflare')

function has(cmd) {
  return !!spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }).stdout?.length
}

function tailscaleFunnel() {
  if (forceCloudflare || !has('tailscale')) return null
  console.log('[expose] tailscale funnel', PORT)
  const r = spawnSync('tailscale', ['funnel', PORT], { stdio: 'inherit' })
  if (r.status !== 0) return null
  const status = spawnSync('tailscale', ['status', '--json'], { encoding: 'utf8' })
  try {
    const j = JSON.parse(status.stdout || '{}')
    const dns = j.Self?.DNSName?.replace(/\.$/, '')
    return dns ? `https://${dns}` : null
  } catch { return null }
}

async function cloudflareQuick() {
  const exe = join(TMP, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared')
  if (!existsSync(exe)) {
    const bin = process.platform === 'win32' ? 'cloudflared-windows-amd64.exe' : 'cloudflared-linux-amd64'
    const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${bin}`
    console.log('[expose] downloading cloudflared')
    const r = spawnSync('curl', ['-L', '-o', exe, url], { stdio: 'inherit' })
    if (r.status !== 0) throw new Error('cloudflared download failed')
    if (process.platform !== 'win32') spawnSync('chmod', ['+x', exe])
  }
  console.log('[expose] starting quick tunnel (ephemeral URL)')
  const child = spawn(exe, ['tunnel', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  return await new Promise((resolve, reject) => {
    let buf = ''
    const onData = (d) => {
      buf += d.toString()
      const m = buf.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
      if (m) { console.log('[expose] URL', m[0]); resolve(m[0]) }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', (code) => { if (code) reject(new Error(`cloudflared exited ${code}`)) })
    setTimeout(() => reject(new Error('tunnel timeout')), 60_000)
  })
}

const url = tailscaleFunnel() || await cloudflareQuick()
writeFileSync(join(TMP, 'public-url.txt'), url)
console.log('\n[expose] public URL:', url)
console.log('[expose] paste it into Settings → Servers → Advanced address override')
console.log('[expose] saved to', join(TMP, 'public-url.txt'))