// gMatch Electron main process.
// All booru HTTP happens HERE (renderer never touches the network directly).
// Endpoints per docs/SPEC.md §6. 10s timeout, browser UA, round-robin health.
const { app, BrowserWindow, ipcMain, protocol, net, dialog, safeStorage, session } = require('electron')

// ── Bounded runtime (2026-11-24) ──────────────────────────────────────────
// Keep the renderer heap bounded (LRUs are already capped in JS, so a runaway
// blur/cache cannot grow to ~2GB). GPU acceleration stays ON: forcing software
// composition made the UI stall and go black on this machine — the real cost
// was the decorative blurred cover (removed) and the poll storm (shortened),
// not the GPU process itself.
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=256')
app.commandLine.appendSwitch('disable-dev-shm-usage')

const https = require('https')
const fs = require('node:fs')
const path = require('node:path')

// W6 dev isolation: the UNPACKAGED shell (`npm run electron`) runs alongside
// `npm run dev` (vite 5173 + sidecar 8790). Give it its OWN API port and
// userData so the two never clash (EADDRINUSE / shared world / shared
// single-instance lock). Must run before the single-instance lock and before
// apiSidecar/server-mode read GMATCH_API_PORT at module load. The PACKAGED app
// (app.isPackaged) is untouched: host node on 8790, legacy userData, normal
// lock.
if (!app.isPackaged) {
  try {
    const devRuntime = require('./dev-runtime.cjs')
    process.env.GMATCH_API_PORT = String(devRuntime.DEV_ELECTRON_API_PORT)
    app.setPath('userData', devRuntime.devUserDataDir(app.getPath('appData')))
  } catch (err) {
    // Best effort: fall back to the defaults (8790 + packaged userData) rather
    // than refusing to boot.
    try { console.error('[dev-runtime] isolation setup failed:', err && err.message) } catch { /* ignore */ }
  }
}
// A closed stdout/stderr pipe used to kill the whole main process with an
// uncaught "EPIPE: broken pipe, write" (main.log, 2026-11-25). The error is
// an async 'error' EVENT on the stream, so the try/catch in apiSidecar.cjs
// could never catch it — the listener has to live on the stream itself.
require('./stdio-guard.cjs').guardStdio()
const imageCache = require('./imageCache.cjs')
const { createFetchBooru } = require('./booruSources.cjs')
const vault = require('./vault.cjs')
const vaultServer = require('./vaultServer.cjs')
const customFolders = require('./customFolders.cjs')
const wallpaperWin = require('./wallpaperWin.cjs')
const desktopWallpaper = require('./desktop-wallpaper.cjs')
const domVideo = require('./dom-video-core.cjs')
const { sanitizeBounds } = require('./window-bounds-core.cjs')
const { dapiSource, booruOrgSource, gateBooruOrgEntry } = require('./booru-sources-core.cjs')
const { loadRegistry: loadBooruRegistry, refererFor: booruRefererFor } = require('./booru-registry.cjs')
const startupMetrics = require('./startupMetrics.cjs')

// Background video & screen sharing fix: keep video playback running and prevent black screen when alt-tabbed / occluded.
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// Windows toasts (domination message/banner) need a stable App User Model ID;
// without one the OS silently drops Notification.show() on some installs.
if (process.platform === 'win32') app.setAppUserModelId('com.gmatch.desktop')
app.commandLine.appendSwitch('disable-renderer-backgrounding')

// A portable exe can run twice from one double-click (and did: two sidecars
// fight over :8790 and the second window never appeared). One install, one
// process — the second launch just focuses the first window.
// Log the silent quit: without this, every retry after a zombie leaves no
// trace in main.log and looks like "double-click, nothing happens".
if (!app.requestSingleInstanceLock()) {
  try {
    const { appendWithRotation: appendLock } = require('./mainlog-core.cjs')
    appendLock(path.join(app.getPath('userData'), 'main.log'), 'second instance quit (single-instance lock held)')
  } catch { /* userData unavailable — still quit silently rather than fight */ }
  try {
    const lockTmp = path.join(require('node:os').tmpdir(), 'gmatch-lock.log')
    require('node:fs').appendFileSync(lockTmp, `[${new Date().toISOString()}] second instance quit\n`)
  } catch { /* best effort */ }
  app.quit()
  app.exit(0)
}

// Never die silently: "app doesn't open" was unsolvable without this. Every
// fatal lands in the real userData main.log AND a native dialog. The log
// rotates at ~1MB (keeps one .1 generation) so it can never starve the disk.
// NOTE: with name "@gmatch/desktop" the real path is
// %APPDATA%\@gmatch\desktop\main.log (not %APPDATA%\gMatch\main.log).
const { appendWithRotation } = require('./mainlog-core.cjs')
const LOG_HINT = 'Details were written to:\n%APPDATA%\\@gmatch\\desktop\\main.log'
function mainLogPath() {
  return path.join(app.getPath('userData'), 'main.log')
}
function mainLog(line) {
  try { appendWithRotation(mainLogPath(), line) } catch { /* last resort only */ }
}

// Notification state (badge/overlay/flash/native toasts) lives in ./ipc/notify.cjs.

// Startup sampler (see startupMetrics.cjs). Module-level so createWindow's
// did-finish-load handler and the renderer's boot:mark IPC can reach it.
let bootMetrics = null
process.on('uncaughtException', (err) => {
  mainLog(`uncaught: ${err?.stack || err}`)
  try { dialog.showErrorBox('gMatch hit an unexpected error', `${String(err?.message || err)}\n\n${LOG_HINT}`) } catch { /* headless edge */ }
})
process.on('unhandledRejection', (reason) => mainLog(`unhandledRejection: ${reason?.stack || reason}`))


// One-shot camera permission consumed by setPermissionRequestHandler.
let cameraGrantOnce = false
const { createSecureStore } = require('./secureStore.cjs')
const { ensureStorageKey } = require('./storageKey.cjs')
const apiSidecar = require('./apiSidecar.cjs')
const { createSidecarSupervisor } = require('./sidecarSupervision.cjs')
const mediaqInstaller = require('./mediaqInstaller.cjs')
const mediaqSidecar = require('./mediaqSidecar.cjs')
const registerMediaqHandlers = require('./ipc/mediaq.cjs')
const serverMode = require('./server-mode.cjs')

// Secure KV (security plan B.3): renderer's sensitive localStorage keys are
// backed here, encrypted with DPAPI (safeStorage) when available.
let secureKV = null
function initSecureKV() {
  const available = (() => {
    try { return safeStorage.isEncryptionAvailable() } catch { return false }
  })()
  secureKV = createSecureStore({
    userDataPath: app.getPath('userData'),
    available,
    encryptString: (s, iv) => {
      // safeStorage has no IV parameter; per-value random salt key derivation:
      // encrypt(s) with the DPAPI master — we store iv only as a format tag.
      void iv
      return safeStorage.encryptString(s)
    },
    decryptString: (buf) => safeStorage.decryptString(buf),
  })
  return available
}

// Packaged topology: either we HOST the bundled
// server (default) or we're a CLIENT of a friend's. Decided once at startup.
let packagedServer = null // { mode, url } when app.isPackaged

// Brand migration (goonMatch -> gMatch): the app name feeds userData
// (%APPDATA%/@gmatch/desktop). For existing installs, move the old profile
// ONCE before anything reads it — keys (DPAPI), snapshot DB, blobs and local
// storage all live under this folder and must survive the rename.
// Boot must NEVER die silently: this block used to run (and throw) before any
// error handler existed — a failed rename/mkdir here meant "double-click,
// nothing happens, no log". One catch, loud dialog + log, then a safe boot.
;(function migrateUserData() {
  const fs = require('fs')
  try {
    const newPath = app.getPath('userData')
    const oldPath = path.join(path.dirname(newPath), '@goongrid', path.basename(newPath))
    if (oldPath !== newPath && fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
      fs.mkdirSync(path.dirname(newPath), { recursive: true })
      try {
        fs.renameSync(oldPath, newPath)
      } catch {
        // cross-drive or locked: copy the essentials, keep the old folder
        fs.cpSync(oldPath, newPath, { recursive: true })
      }
    }
  } catch (err) {
    mainLog(`userData migration failed: ${err?.stack || err}`)
    try { dialog.showErrorBox('gMatch could not start', `${String(err?.message || err)}\n\n${LOG_HINT}`) } catch { /* headless edge */ }
    // Continue on the default path: worse than a rename, but never a zombie.
  }
})()

// gmcache:// serves cached pictures from the MAIN-PROCESS RAM (never disk).
// Privileged (standard+secure, fetchable) so sandboxed <img> tags can use it.
protocol.registerSchemesAsPrivileged([
  {
    scheme: imageCache.SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: true },
  },
  {
    // Opt-in local media vault: gallery keeps + card bytes on disk.
    scheme: vault.SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: true },
  },
  {
    // Player-owned idle folders: <img>/<video> + fetch (mint re-upload).
    scheme: customFolders.SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: true },
  },
])

// Defense-in-depth: enforce the SPEC §8 blocklist on incoming queries too.
// Single source of truth: shared/blocklist.json at the repo root (imported
// by src/game/tagFilter.ts and the desktop electron main alike). Resolved at
// runtime because in packaged builds it ships as extraResources (a relative
// require from inside app.asar would escape the archive).
const blocklistPath = app.isPackaged
  ? path.join(process.resourcesPath, 'shared', 'blocklist.json')
  : path.join(__dirname, '..', '..', '..', 'shared', 'blocklist.json')

let currentBlocklistData = null
let currentBlocklist = []

function userBlocklistPath() {
  try {
    return path.join(app.getPath('userData'), 'blocklist.json')
  } catch {
    return null
  }
}

function getDefaultBlocklistData() {
  try {
    const raw = fs.readFileSync(blocklistPath, 'utf8')
    return JSON.parse(raw)
  } catch (err) {
    mainLog(`Failed to read default blocklist.json: ${err?.message || err}`)
    return { blocklist: [], suggested: [], noise: [] }
  }
}

function loadBlocklistData() {
  const userPath = userBlocklistPath()
  if (userPath && fs.existsSync(userPath)) {
    try {
      const raw = fs.readFileSync(userPath, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.blocklist)) {
        currentBlocklistData = parsed
        currentBlocklist = parsed.blocklist
        return currentBlocklistData
      }
    } catch (err) {
      mainLog(`Failed to parse userData blocklist.json: ${err?.message || err}`)
    }
  }
  currentBlocklistData = getDefaultBlocklistData()
  currentBlocklist = Array.isArray(currentBlocklistData.blocklist) ? currentBlocklistData.blocklist : []
  return currentBlocklistData
}

loadBlocklistData()

// Booru origins (shared/sources.json) — the same rows the renderer and the
// vite dev proxy read, so a mirror can no longer exist in one runtime only.
const booruRegistry = loadBooruRegistry(app)
const booruSources = booruRegistry.sources

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'
const TIMEOUT_MS = 3_500
const MAX_HTTP_BODY_CHARS = 8 * 1024 * 1024
// Budget for full HTML documents (babesource searches run ~500KB,
// galleries ~300KB). JSON APIs stay on the tight TIMEOUT_MS.
const HTML_TIMEOUT_MS = 8_000

// Build negative query terms directly from the active blocklist (single source
// of truth), PLUS whatever player excludes this round asks for.
//
// Excludes used to be applied only in the renderer's post-filter, so a booru
// happily returned the excluded content and we paid to download it only to
// throw it away. Sending `-term` in the query means the source never offers it.
// The renderer still post-filters, so this is an optimisation, not a gate.
let roundExcludes = []
function setRoundExcludes(list) {
  roundExcludes = Array.isArray(list) ? list.filter((t) => typeof t === 'string') : []
}

function getQueryNegatives() {
  const seen = new Set()
  const terms = []
  const add = (b) => {
    const t = String(b || '').trim().toLowerCase()
    if (!/^[a-z0-9_-]+$/.test(t) || seen.has(t)) return
    seen.add(t)
    terms.push(`-${t}`)
  }
  for (const b of currentBlocklist || []) add(b)
  for (const b of roundExcludes) add(b)
  return terms.join(' ')
}

// Post-level floor (user spec: high quality always; loosened from 700px to
// 400px for localhost content-volume parity — small stills/gifs stay).
const FLOOR_PX = 400

// Blocklist matching. The RULE is canonical in
// packages/shared/src/blocklist.ts; this file carries the CommonJS mirror
// (apps/desktop/electron/blocklistRule.cjs) because main.cjs cannot import
// TypeScript. The two are pinned against each other by a parity test: the
// renderer and the main process enforce the same hard line and a
// disagreement between them is a safety hole, not a cosmetic bug. See
// blocklistRule.cjs for why a raw substring test is wrong and why allowing a
// term to be a token PREFIX keeps every real compound blocked.
const { normalizeTagText, hitsAtTokenStart } = require('./blocklistRule.cjs')

function isQueryBlocked(query) {
  const q = normalizeTagText(query)
  return currentBlocklist.some((bad) => hitsAtTokenStart(q, normalizeTagText(bad)))
}


// Post tag filter: strictly checks the active blocklist JSON — no hard blocks.
function hasBadTag(tags) {
  return tags.some((t) => {
    const s = normalizeTagText(t)
    return currentBlocklist.some((bad) => hitsAtTokenStart(s, normalizeTagText(bad)))
  })
}

async function httpGet(url, headers, timeoutMs, redirects = 5) {
  let ref = {}
  if (typeof url === 'string') {
    try {
      const u = new URL(url)
      // Referer comes from shared/sources.json — this used to be a hand-written
      // hostname chain duplicated in three other files, which is how
      // babesource/xbooru/twimg quietly lost their Referer in one copy each.
      ref = { Referer: booruRefererFor(u.hostname, booruSources) }
    } catch {
      /* ignore invalid url */
    }
  }
  const allHeaders = {
    'User-Agent': UA,
    Accept: 'application/json, text/xml, text/html, */*',
    ...ref,
    ...(headers || {}),
  }

  if (net && typeof net.fetch === 'function') {
    try {
      // The net.fetch branch MUST carry its own timeout. Electron's net.fetch
      // has no implicit one, and `net` is always present in the packaged app,
      // so without this the branch that always runs is the only branch with no
      // timeout: a hung mirror holds its race lane indefinitely, and since
      // firstWithPosts waits for all lanes the whole round stalls past the 8s
      // deadline. The https.get fallback below does set one; these must match.
      const controller = new AbortController()
      const budgetMs = timeoutMs || TIMEOUT_MS
      const timer = setTimeout(() => controller.abort(), budgetMs)
      const unref = timer.unref
      if (typeof unref === 'function') unref.call(timer)
      try {
        const res = await net.fetch(url, {
          headers: allHeaders,
          redirect: 'follow',
          signal: controller.signal,
        })
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const text = await res.text()
        if (text.length > MAX_HTTP_BODY_CHARS) throw new Error('response body too large')
        return text
      } finally {
        clearTimeout(timer)
      }
    } catch (err) {
      // An aborted fetch is a TIMEOUT, not a network failure — report it as
      // the same quality-gate timeout the https path uses so callers treat
      // both the same. HTTP errors still propagate as before.
      if (err && (err.name === 'AbortError' || /abort/i.test(String(err.message || err)))) {
        throw new Error('quality-gate timeout')
      }
      if (err && /HTTP \d+/.test(err.message)) throw err
      /* fallback to https.get if net.fetch fails */
    }
  }

  return new Promise((resolve, reject) => {
    const mod = typeof url === 'string' && url.startsWith('http:') ? require('http') : https
    const req = mod.get(
      url,
      { headers: allHeaders },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          if ((redirects || 0) <= 0) { reject(new Error('too many redirects')); return }
          const next = new URL(res.headers.location, url).toString()
          httpGet(next, headers, timeoutMs, (redirects || 0) - 1).then(resolve, reject)
          return
        }
        if (res.statusCode >= 400) {
          res.resume()
          reject(new Error(`HTTP ${res.statusCode}`))
          return
        }
        let body = ''
        let size = 0
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          size += chunk.length
          if (size > MAX_HTTP_BODY_CHARS) { req.destroy(new Error('response body too large')); return }
          body += chunk
        })
        res.on('end', () => resolve(body))
      },
    )
    req.setTimeout(timeoutMs || TIMEOUT_MS, () => req.destroy(new Error('quality-gate timeout')))
    req.on('error', reject)
  })
}

/**
 * POST JSON with the same timeout/abort contract as httpGet. Used by the mediaq
 * ContentProvider (the only POST caller). An aborted request is a TIMEOUT, not a
 * network failure, so a slow/absent mediaq is cooled and skipped like any slow
 * mirror instead of stalling the round.
 */
async function postJson(url, body, timeoutMs, signal) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs || TIMEOUT_MS)
  const unref = timer.unref
  if (typeof unref === 'function') unref.call(timer)
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', () => controller.abort(), { once: true })
  }
  try {
    const doFetch = net && typeof net.fetch === 'function' ? net.fetch.bind(net) : fetch
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: 'follow',
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    if (text.length > MAX_HTTP_BODY_CHARS) throw new Error('response body too large')
    return JSON.parse(text)
  } catch (err) {
    if (err && (err.name === 'AbortError' || /abort/i.test(String(err.message || err)))) {
      throw new Error('quality-gate timeout')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

// --- source parsers -------------------------------------------------------

function parseDanbooruJson(body, baseUrl, prefix = '') {
  if (!body || typeof body !== 'string' || !body.trim()) return []
  let data
  try {
    data = JSON.parse(body)
  } catch {
    return []
  }
  const raw = Array.isArray(data) ? data : (data.posts && (data.posts.post ?? data.posts)) ?? []
  const list = Array.isArray(raw) ? raw : [raw]
  return list
    .filter((p) => p && typeof p === 'object')
    .map((p) => ({
      // Source-scoped id: tbib #102 and xbooru #102 are different pictures, and
      // a shared bare numeric id made the renderer's seen-set swallow one.
      id: prefix + String(p.id ?? ''),
      url: p.file_url || `${baseUrl}/images/${p.directory}/${p.image}`,
      tags: typeof p.tags === 'string' ? p.tags.split(/\s+/).filter(Boolean) : [],
      // Only what the source actually said. This used to default to 'e', which
      // turned the rating check below into a tautology: it was approving posts
      // whose rating had never been reported. DAPI does return a real rating;
      // anything else is genuinely unknown and must stay that way.
      rating: typeof p.rating === 'string' && p.rating ? p.rating : undefined,
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
    }))
    .filter((p) => p.id && p.url)
    .filter(
      (p) =>
        // Localhost parity: same media set as the renderer's allowOnly
        // (stills + gifs + short mp4/webm loops). Floor is 400px, not 700px.
        /\.(jpe?g|png|gif|webp|mp4|webm)(?:[?#]|$)/i.test(p.url) &&
        // DAPI spells it 'explicit'; e621-style sources use 'e'. A MISSING
        // rating now fails here, matching the renderer's fail-closed
        // isRatingAllowed. This path only serves dapi/moebooru, both of which
        // return a real rating, so nothing legitimate is lost.
        (p.rating === 'explicit' || p.rating === 'e' || p.rating === 'adult') &&
        (p.width === 0 || p.width >= 400) &&
        (p.height === 0 || p.height >= 400) &&
        !hasBadTag(p.tags),
    )
}

function parsePahealXml(body) {
  if (!body || typeof body !== 'string') return []
  const posts = []
  const elRe = /<tag\b([^>]*)>/g
  const attr = (attrs, name) => {
    const m = new RegExp(`${name}="([^"]*)"`, 'i').exec(attrs)
    return m ? m[1] : ''
  }
  let m
  while ((m = elRe.exec(body))) {
    const fileUrl = attr(m[1], 'file_url')
    if (!fileUrl) continue
    const fileName = attr(m[1], 'file_name')
    const width = Number(attr(m[1], 'width')) || 0
    const height = Number(attr(m[1], 'height')) || 0
    posts.push({
      // Source-scoped (matches the renderer parser).
      id: `paheal-${attr(m[1], 'id') || fileUrl}`,
      url: fileUrl,
      fileName,
      tags: attr(m[1], 'tags') ? attr(m[1], 'tags').split(/\s+/).filter(Boolean) : [],
        // No rating asserted: this source cannot report one. The renderer gate fails
        // closed without an explicit no-rating-channel declaration.
        rating: undefined,
      width,
      height,
    })
  }
  return posts.filter(
    (p) =>
      (!p.fileName || /\.(jpe?g|png|gif|webp)$/i.test(p.fileName) || /\.(jpe?g|png|gif|webp|mp4|webm)$/i.test(p.url)) &&
      (p.width === 0 || p.width >= 400) &&
      (p.height === 0 || p.height >= 400) &&
      !hasBadTag(p.tags),
  )
}

// --- konachan / yandere (Moebooru JSON: explicit hentai pools, no key) -------
// Verified live: konachan.com answers rating:explicit server-side; yandere
// ignores the rating filter, so rating is enforced client-side below.
// Both paginate with ?page=N — random page per call keeps rounds fresh.
function moebooruUrl(base, variant, n, deterministic) {
  const key = `moe::${base}::${variant}`
  // Sample pages without replacement (shared with the dapi path) so a
  // thin pool does not keep re-answering the same page.
  const page = deterministic ? 1 : 1 + drawFreshPage(key, 50)
  const tags = base.includes('konachan') ? `${variant} rating:explicit` : variant
  return `${base}/post.json?tags=${encodeURIComponent(tags)}&limit=${n}&page=${page}`
}

function parseMoebooruJson(body, prefix) {
  let data
  try {
    data = JSON.parse(body)
  } catch {
    return []
  }
  const list = Array.isArray(data) ? data : []
  return list
    .filter((p) => p && typeof p === 'object')
    .map((p) => ({
      id: `${prefix}-${p.id ?? ''}`,
      url: typeof p.file_url === 'string' ? p.file_url : '',
      tags: typeof p.tags === 'string' ? p.tags.split(/[^a-z0-9_]+/i).filter(Boolean) : [],
      // Fail CLOSED like parseDanbooruJson. This defaulted to 'e', asserting an
      // explicit rating the source never reported — and yandere ignores the
      // server-side rating filter, so that fabricated 'e' was the ONLY thing
      // letting its posts through the gate. Missing rating is unknown, and
      // unknown must not pass as explicit.
      rating: typeof p.rating === 'string' && p.rating ? p.rating : undefined,
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
    }))
    .filter((p) => p.id !== `${prefix}-` && p.url)
    .filter(
      (p) =>
        // Localhost parity: gifs/webp kept, floor 400px (not 700px).
        /\.(jpe?g|png|gif|webp)$/i.test(p.url) &&
        (p.rating === 'explicit' || p.rating === 'e' || p.rating === 'adult') &&
        p.width >= 400 &&
        p.height >= 400 &&
        !hasBadTag(p.tags),
    )
}

// --- realbooru (HTML scraper: images/videos with Referer) --------------------
function realbooruPostFromThumb(thumbSrc, rawTitle, postId) {
  const t = /realbooru\.com\/thumbnails\/([^/]+)\/([^/]+)\/thumbnail_([^."]+)\.jpg/i.exec(thumbSrc || '')
  if (!t) return null
  const dir1 = t[1]
  const dir2 = t[2]
  const hash = t[3]
  const tags = String(rawTitle || '')
    .split(/,\s*/)
    .map((x) => x.trim().replace(/\s+/g, '_'))
    .filter(Boolean)
  const isVideo = tags.includes('video') || tags.includes('mp4') || tags.includes('webm')
  const isGif = tags.includes('gif')
  // realbooru stores stills as .jpeg on the full-image path (.jpg 404s).
  const ext = isVideo ? 'mp4' : isGif ? 'gif' : 'jpeg'
  const url = `https://realbooru.com/images/${dir1}/${dir2}/${hash}.${ext}`
  const preview = `https://realbooru.com/thumbnails/${dir1}/${dir2}/thumbnail_${hash}.jpg`
  const altId = postId || ''
  if (!altId) return null
  if (hasBadTag(tags)) return null
  return { id: `rb-${altId}`, url, preview, tags, rating: undefined, kind: isVideo ? 'video' : 'image', width: 1200, height: 1200, postId }
}

function parseRealbooruEntries(html) {
  const out = []
  if (!html || typeof html !== 'string') return out
  const seen = new Set()
  const push = (e) => {
    if (!e || !e.id || e.id === 'rb-' || seen.has(e.id)) return
    seen.add(e.id)
    out.push(e)
  }
  let m
  const anchorRe = /<a\b[^>]*href="[^"]*?page=post&(?:amp;)?s=view&(?:amp;)?id=(\d+)"[^>]*>\s*<img\b([^>]*)>/gi
  while ((m = anchorRe.exec(html)) !== null) {
    const attrs = m[2]
    const src = /src="([^"]+)"/i.exec(attrs)
    const title = /title="([^"]*)"/i.exec(attrs)
    push(realbooruPostFromThumb(src ? src[1] : '', title ? title[1] : '', m[1]))
  }
  const imgRe = /<img\s+[^>]*src="(https:\/\/realbooru\.com\/thumbnails\/([^/]+)\/([^/]+)\/thumbnail_([^."]+)\.jpg)"[^>]*title="([^"]*)"[^>]*alt="Image:\s*(\d+)"/gi
  while ((m = imgRe.exec(html)) !== null) {
    push(realbooruPostFromThumb(m[1], m[5], m[6]))
  }
  return out
}

function kindForFileUrl(url) {
  return /\.(mp4|webm|mov)(?:[?#]|$)/i.test(url) ? 'video' : 'image'
}

// Exact file URL from a realbooru post-view page (verified live):
// <video><source mp4> first, then <img id="image">, then the Original
// link. Mirrors services/booru.ts parseRealbooruPost.
function parseRealbooruPost(html) {
  try {
    if (!html || typeof html !== 'string') return null
    const video = /<video\b[^>]*>([\s\S]*?)<\/video>/i.exec(html)
    if (video) {
      const srcs = [...video[1].matchAll(/<source\b[^>]*\bsrc="([^"]+)"/gi)].map((s) => s[1])
      const mp4 = srcs.find((u) => /\.mp4(?:[?#]|$)/i.test(u))
      const any = mp4 || srcs.find((u) => /\.(mp4|webm|mov)(?:[?#]|$)/i.test(u))
      if (any) return { url: any, kind: 'video' }
    }
    const img = /<img\b(?=[^>]*\bid="image")[^>]*\bsrc="([^"]+)"/i.exec(html)
    if (img) {
      const url = img[1].startsWith('//') ? `https:${img[1]}` : img[1]
      return { url, kind: kindForFileUrl(url) }
    }
    const orig = /<a\b[^>]*\bhref="([^"]+)"[^>]*>\s*Original\s*<\/a>/i.exec(html)
    if (orig) {
      const url = orig[1].startsWith('//') ? `https:${orig[1]}` : orig[1]
      return { url, kind: kindForFileUrl(url) }
    }
    return null
  } catch {
    return null
  }
}

// --- booru.org subdomains (hgoon, blacked, allgirl, rule34) ------------------
function booruOrgPostFromFields(bSub, dir, hash, ext, rawTitle) {
  const ratingMatch = /rating:([a-z]+)/i.exec(rawTitle)
  // A missing rating token is UNKNOWN, not explicit. Defaulting to 'e' here is
  // what made the 18+ check a tautology for every booru.org sub.
  const rating = ratingMatch ? ratingMatch[1].toLowerCase() : null
  const tagsPart = rawTitle
    .replace(/score:\d+/i, '')
    .replace(/rating:[a-z]+/i, '')
    .trim()
  const tags = tagsPart.split(/\s+/).filter(Boolean)
  const url = `https://img.booru.org/${bSub}/images/${dir}/${hash}.${ext}`
  const preview = `https://thumbs.booru.org/${bSub}/thumbnails/${dir}/thumbnail_${hash}.${ext}`
  const id = `${bSub}-${hash.slice(0, 10)}`
  // Pass the stated rating through verbatim. This accepted `questionable` and
  // returned `rating: 'e'`, promoting a questionable post straight past the
  // 18+ gate; a title with no rating token is unclassified, not explicit.
  if (rating === 'explicit' || rating === 'e') {
    if (!hasBadTag(tags)) {
      return { id, url, preview, tags, rating, width: 1200, height: 1200 }
    }
  }
  return null
}

function parseBooruOrgEntries(html, query) {
  const out = []
  if (!html || typeof html !== 'string') return out
  const seen = new Set()
  const push = (e, postId) => {
    if (!e || seen.has(e.id)) return
    seen.add(e.id)
    out.push({ ...e, postId: postId || null })
  }
  // WAF forces tagless browsing, so the query is enforced HERE — in memory,
  // against the tags booru.org publishes in the thumb's `title=` attribute, and
  // BEFORE any post-view expansion (those entries would otherwise cost up to six
  // fetches inside the round budget only to be dropped).
  //
  // The rule itself is gateBooruOrgEntry in ./booru-sources-core.cjs: shared with
  // both test suites, and pinned against the renderer's matchesQuery by a
  // case-table parity test. See BOORU-API.md §9 invariant 0d.
  const gated = (e) => gateBooruOrgEntry(e, query)
  let m
  const anchorRe = /<a\b[^>]*\bid="p(\d+)"[^>]*href="[^"]*?s=view&(?:amp;)?id=(\d+)"[^>]*>\s*<img\b([^>]*)>/gi
  while ((m = anchorRe.exec(html)) !== null) {
    const attrs = m[3]
    const fields =
      /src="https:\/\/thumbs\.booru\.org\/([^/]+)\/thumbnails\/\/([^/]+)\/thumbnail_([^."]+)\.([^"]+)"[^>]*title="([^"]*)"/i.exec(
        attrs,
      )
    if (!fields) continue
    push(gated(booruOrgPostFromFields(fields[1], fields[2], fields[3], fields[4], fields[5])), m[2])
  }
  const imgRe =
    /<img\s+[^>]*src="https:\/\/thumbs\.booru\.org\/([^/]+)\/thumbnails\/\/([^/]+)\/thumbnail_([^."]+)\.([^"]+)"[^>]*title="([^"]*)"/gi
  while ((m = imgRe.exec(html)) !== null) {
    push(gated(booruOrgPostFromFields(m[1], m[2], m[3], m[4], m[5])), null)
  }
  return out
}

function parseBooruOrgHtml(html, query) {
  return parseBooruOrgEntries(html, query).map((e) => {
    const out = { ...e }
    delete out.postId
    return out
  })
}

// Exact file URL from a booru.org post-view page (verified live on blacked:
// `<img … id="image" src="https://img.booru.org/…">`). Falls back to an
// original-file link. Mirrors services/booru.ts parseBooruOrgPost.
function parseBooruOrgPost(html) {
  try {
    if (!html || typeof html !== 'string') return null
    const img = /<img\b(?=[^>]*\bid="image")[^>]*\bsrc="([^"]+)"/i.exec(html)
    if (img) {
      const url = img[1].startsWith('//') ? `https:${img[1]}` : img[1]
      return { url, kind: kindForFileUrl(url) }
    }
    const orig = /<a\b[^>]*\bhref="([^"]*\/\/images\/[^"]+)"[^>]*>/i.exec(html)
    if (orig) {
      const url = orig[1].startsWith('//') ? `https:${orig[1]}` : orig[1]
      return { url, kind: kindForFileUrl(url) }
    }
    return null
  } catch {
    return null
  }
}

// --- redgifs (real/hardcore porn: pornstars, BBC, mp4s/gifs) ------------------
// Public v2 API: temporary token (verified live) → niche-targeted gif fetch
// when the query matches a niche, else the generic trending feed (upstream
// ignores search_text — every query returns the same global feed, so plain
// search is query-blind). Shape: gifs[] with urls.hd (.mp4), urls.poster
// (.jpg), id, tags[], niches[], width, height.
// Registry-driven (shared/sources.json). No literal fallback on purpose: if the
// registry fails to load, booruSources is empty, no redgifs source is ever
// built, and this stays unread. A hardcoded copy here is exactly the drift the
// registry exists to remove.
const REDGIFS_API = (booruSources.find((s) => s.kind === 'redgifs') || {}).apiOrigin || ''
let redgifsToken = null
let redgifsTokenExp = 0
// Niche id per query (null = generic fallback), 1h TTL.
const redgifsNicheCache = new Map()
const REDGIFS_NICHE_CACHE_MS = 3600_000
// Sequential niche-probe cap per uncached query (matches the renderer).
const REDGIFS_NICHE_MAX_CANDIDATES = 3

// Page memory: recently-drawn pages per source+variant, so rounds sample
// WITHOUT replacement instead of re-rolling a seen window. The renderer has
// this (drawFreshPid/drawFreshPage in src/services/booru.ts) but the IPC path
// used plain Math.random(), so a 5-page pool like paheal or redgifs kept
// re-answering the same posts until the seen-set filtered them and the round
// came back empty.
const PAGE_MEMORY_DEPTH = 20
const recentPages = new Map()

function recordPage(key, page) {
  recentPages.set(key, [...(recentPages.get(key) || []), page].slice(-PAGE_MEMORY_DEPTH))
}

/** Draw a 0-based page in [0, maxExclusive) avoiding the last few draws. */
function drawFreshPage(key, maxExclusive) {
  const pool = Math.max(1, maxExclusive)
  if (pool <= 1) return 0
  const seen = recentPages.get(key) || []
  for (let i = 0; i < 6; i++) {
    const p = Math.floor(Math.random() * pool)
    if (!seen.includes(p)) {
      recordPage(key, p)
      return p
    }
  }
  return Math.floor(Math.random() * pool)
}

function redgifsWords(query) {
  return String(query).replace(/_/g, ' ').trim().replace(/\s+/g, ' ')
}

function normRedgifsTag(t) {
  if (typeof t !== 'string') return null
  const n = t
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
  return n.length >= 2 ? n : null
}

async function redgifsAuth() {
  if (redgifsToken && Date.now() < redgifsTokenExp) return redgifsToken
  const body = await httpGet(`${REDGIFS_API}/v2/auth/temporary`, undefined, TIMEOUT_MS)
  const token = JSON.parse(body).token
  if (typeof token !== 'string' || !token) throw new Error('redgifs auth failed')
  redgifsToken = token
  redgifsTokenExp = Date.now() + 20 * 3600 * 1000
  return token
}

function parseRedgifsJson(body) {
  let data
  try {
    data = JSON.parse(body)
  } catch {
    return []
  }
  const list = Array.isArray(data.gifs) ? data.gifs : []
  return list
    .filter((g) => g && typeof g === 'object')
    .map((g) => {
      const urls = g.urls && typeof g.urls === 'object' ? g.urls : {}
      const tags = []
      for (const t of [...(g.tags || []), ...(g.niches || [])]) {
        const n = normRedgifsTag(t)
        if (n && !tags.includes(n)) tags.push(n)
      }
      return {
        id: typeof g.id === 'string' ? `rg-${g.id}` : '',
        url: typeof urls.hd === 'string' ? urls.hd : '',
        tags,
        // No rating asserted: this source cannot report one. The renderer gate fails
        // closed without an explicit no-rating-channel declaration.
        rating: undefined,
        preview: typeof urls.poster === 'string' ? urls.poster : undefined,
        kind: 'video',
        width: Number(g.width) || 0,
        height: Number(g.height) || 0,
      }
    })
    .filter(
      (p) =>
        p.id &&
        p.url &&
        /\.(mp4|webm|gif|webp)(?:[?#]|$)/i.test(p.url) &&
        // Localhost parity: short loops are often small — floor 400px.
        (p.width === 0 || p.width >= 400) &&
        (p.height === 0 || p.height >= 400) &&
        !hasBadTag(p.tags),
    )
}

async function fetchRedgifs(variant, n) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const token = await redgifsAuth()
      // 1. Niche-targeted attempt (query-aware), tagged with query tokens.
      //
      // There is deliberately NO generic-trending fallback. Upstream ignores
      // `search_text` on /v2/gifs/search, so that endpoint returns the same
      // GLOBAL trending feed for every query: it cannot answer "images related
      // to <tag>" at all. Serving it made the shipped app show whatever was
      // trending worldwide for a tag the player had never heard of. When no
      // niche matches, this source returns [] — "I don't have that tag" — and
      // the round moves to a source that does. The renderer path already
      // refused this; main is now aligned with it.
      try {
        const niche = await redgifsNicheForQuery(variant, token)
        if (niche) {
          const page = drawFreshPage(`rg::${variant}`, 5)
          const body = await httpGet(
            `${REDGIFS_API}/v2/niches/${encodeURIComponent(niche.id)}/gifs?count=${n}&page=${page}`,
            { Authorization: `Bearer ${token}` },
            TIMEOUT_MS,
          )
          const posts = tagNichePosts(parseRedgifsJson(body), variant, niche)
          if (posts.length > 0) return posts
        }
      } catch (e) {
        if (/401/.test(String((e && e.message) || e))) {
          mainLog('redgifs niche fetch 401 — refreshing token and retrying once')
          redgifsToken = null
          redgifsTokenExp = 0
          continue
        }
        /* niche lookup is best-effort — no match means no posts here */
      }
      // No niche for this query: an HONEST empty, not a trending substitute.
      return []
    } catch (e) {
      if (!/401/.test(String((e && e.message) || e))) throw e
      // Stale cached temp token; drop it and retry once fresh.
      mainLog('redgifs search 401 — refreshing token and retrying once')
      redgifsToken = null
      redgifsTokenExp = 0
    }
  }
  // Both attempts 401'd — surface empty so the caller moves to the next source.
  return []
}

function redgifsQueryTokens(query) {
  const out = []
  for (const part of redgifsWords(query).toLowerCase().split(/[^a-z0-9]+/)) {
    const n = normRedgifsTag(part)
    if (n && !out.includes(n)) out.push(n)
  }
  return out
}

function pickRedgifsNiche(query, niches) {
  const tokens = redgifsQueryTokens(query).filter((t) => t.replace(/_/g, '').length >= 3)
  if (tokens.length === 0 || !Array.isArray(niches) || niches.length === 0) return null
  const hayFor = (n) => {
    const hay = new Set()
    const add = (s) => {
      for (const part of String(s || '').toLowerCase().split(/[^a-z0-9]+/)) {
        if (part.length >= 3) hay.add(part)
      }
    }
    add(n.id)
    add(n.name)
    for (const t of n.tags || []) for (const part of String(t).split('_')) {
      if (part.length >= 3) hay.add(part)
    }
    return hay
  }
  let best = null
  let bestScore = 0
  for (const n of niches) {
    if (!n || typeof n.id !== 'string' || !n.id) continue
    const hay = hayFor(n)
    let score = 0
    for (const tok of tokens) {
      const flat = tok.replace(/_/g, '')
      // Full-token equality only: a shared fragment (e.g. `sky` inside
      // `skylar_vox`) must never elect a foreign niche whose posts get
      // stamped with the query tags (wrong-tag rounds).
      if (hay.has(flat)) {
        score += 1
      }
    }
    const subs = typeof n.subscribers === 'number' ? n.subscribers : 0
    if (score > bestScore || (score === bestScore && score > 0 && subs > ((best && best.subscribers) || 0))) {
      best = { id: n.id, name: typeof n.name === 'string' ? n.name : n.id, subscribers: subs }
      bestScore = score
    }
  }
  return bestScore > 0 ? best : null
}

async function redgifsNicheForQuery(variant, token) {
  const key = String(variant || '').trim().toLowerCase()
  if (!key) return null
  const cached = redgifsNicheCache.get(key)
  if (cached && Date.now() < cached.exp) return cached.niche
  const candidates = [redgifsWords(variant), ...redgifsQueryTokens(variant).map((t) => t.replace(/_/g, ' '))]
  // Cap the sequential lookups. An uncached multi-word query previously spent
  // one HTTP round-trip PER candidate (full query + every token) inside a race
  // lane, burning the 8s round budget on niche probing alone. The renderer
  // already caps this at 3; keep the two ends identical.
  for (const q of [...new Set(candidates)].slice(0, REDGIFS_NICHE_MAX_CANDIDATES)) {
    if (!q) continue
    try {
      const body = await httpGet(
        `${REDGIFS_API}/v2/niches/search?query=${encodeURIComponent(q)}`,
        { Authorization: `Bearer ${token}` },
        TIMEOUT_MS,
      )
      let niches = []
      try {
        const data = JSON.parse(body)
        niches = Array.isArray(data.niches) ? data.niches : []
      } catch {
        continue
      }
      const niche = pickRedgifsNiche(variant, niches)
      if (niche) {
        redgifsNicheCache.set(key, { niche, exp: Date.now() + REDGIFS_NICHE_CACHE_MS })
        return niche
      }
    } catch {
      /* next candidate, then generic fallback */
    }
  }
  redgifsNicheCache.set(key, { niche: null, exp: Date.now() + REDGIFS_NICHE_CACHE_MS })
  return null
}

function tagNichePosts(posts, query, niche) {
  // Stamp query tags ONLY on full-token niche↔query agreement (a
  // stale-cached fragment-elected niche must not launder foreign posts
  // through the query match) — otherwise native tags face the filter alone.
  if (!redgifsNicheAgrees(niche, query)) return posts
  const tags = redgifsQueryTokens(query)
  if (tags.length === 0) return posts
  return posts.map((p) => ({
    ...p,
    tags: [...new Set([...(p.tags || []), ...tags])],
  }))
}

/** Full-token niche↔query agreement (mirrors the renderer guard). */
function redgifsNicheAgrees(niche, query) {
  if (!niche || typeof niche.id !== 'string') return false
  const tokens = redgifsQueryTokens(query)
    .map((t) => t.replace(/_/g, ''))
    .filter((t) => t.length >= 3)
  if (tokens.length === 0) return false
  const parts = new Set()
  for (const s of [niche.id, niche.name || '']) {
    for (const part of String(s || '').toLowerCase().split(/[^a-z0-9]+/)) {
      if (part.length >= 3) parts.add(part)
    }
  }
  return tokens.some((t) => parts.has(t))
}

const GALLERY_CAP = 6
const GALLERY_LANES = 3
// Post-view (exact file URL) expansion bounds, mirroring services/booru.ts.
const VIEW_POST_CAP = 6

// Bounded-concurrency map: at most `n` lanes in flight; failures settle to
// undefined and are dropped. Mirrors services/booru.ts (main.cjs can't
// import TS).
async function mapLimit(items, n, fn) {
  const out = new Array(items.length)
  let next = 0
  const lanes = Math.min(Math.max(1, n), Math.max(items.length, 1))
  const lane = async () => {
    while (next < items.length) {
      const i = next++
      try {
        out[i] = await fn(items[i], i)
      } catch {
        out[i] = undefined
      }
    }
  }
  await Promise.all(Array.from({ length: lanes }, lane))
  return out.filter((v) => v !== undefined)
}

// Round-robin merge across galleries: one post per gallery per turn so
// every gallery contributes instead of the first filling the batch.
function roundRobinPosts(lists, limit) {
  const out = []
  const queues = lists.map((l) => [...l])
  while (out.length < limit && queues.some((q) => q.length > 0)) {
    for (const q of queues) {
      if (out.length >= limit) break
      const p = q.shift()
      if (p) out.push(p)
    }
  }
  return out
}

// Post-view expansion: swap guessed file URLs for exact ones from the
// post-view page. Bounded lanes; per-post failures fall back to the guessed
// entry so expansion never kills a round. List order preserved.
function stripViewPostId(e) {
  const out = { ...e }
  delete out.postId
  return out
}

async function expandPostViews(entries, viewBase, parseView) {
  const withId = entries.filter((e) => e.postId).slice(0, VIEW_POST_CAP)
  if (withId.length === 0) return entries.map(stripViewPostId)
  const expanded = await mapLimit(withId, GALLERY_LANES, async (entry) => {
    try {
      const view = await httpGet(`${viewBase}/index.php?page=post&s=view&id=${entry.postId}`, undefined, HTML_TIMEOUT_MS)
      const hit = parseView(view)
      if (!hit || !hit.url) return undefined
      const post = stripViewPostId(entry)
      post.url = hit.url
      post.kind = hit.kind || post.kind
      return post
    } catch {
      return undefined // guessed-url entry below keeps the round alive
    }
  })
  const byId = new Map(expanded.map((p) => [p.id, p]))
  return entries.map((e) => byId.get(e.id) || stripViewPostId(e))
}


// imhentai source (parser lives in ./imhentai.cjs; deps injected here).
const { createImhentaiSource } = require("./imhentai.cjs")
const registerSecureHandlers = require("./ipc/secure.cjs")
const registerCacheHandlers = require("./ipc/cache.cjs")
const registerVaultHandlers = require("./ipc/vault.cjs")
const registerRadminHandlers = require('./ipc/radmin.cjs')
const registerWindowHandlers = require("./ipc/window.cjs")
const registerServerHandlers = require("./ipc/server.cjs")
const registerNotifyHandlers = require("./ipc/notify.cjs")
const registerAppHandlers = require("./ipc/app.cjs")
const registerDominationMediaHandlers = require("./ipc/domination-media.cjs")
const registerBooruHandlers = require("./ipc/booru.cjs")
const registerUpdateHandlers = require("./ipc/update.cjs")
const notify = registerNotifyHandlers({
  ipcMain, app, mainLog,
})
const imhentai = createImhentaiSource({
  net, httpGet, ua: UA, htmlTimeoutMs: HTML_TIMEOUT_MS, galleryCap: GALLERY_CAP,
  galleryLanes: GALLERY_LANES, floorPx: FLOOR_PX, redgifsWords, normRedgifsTag,
  hasBadTag, mapLimit, roundRobinPosts,
})

// babesource source (parser lives in ./babesource.cjs).
const { createBabesourceSource } = require("./babesource.cjs")
const babesource = createBabesourceSource({
  httpGet, htmlTimeoutMs: HTML_TIMEOUT_MS, galleryCap: GALLERY_CAP,
  mapLimit, roundRobinPosts, galleryLanes: GALLERY_LANES, hasBadTag, normRedgifsTag,
})


// Per-kind fetch strategy. Everything about WHICH mirrors exist and where they
// live comes from shared/sources.json; this map only says how each protocol
// shape is spoken. A source row with no entry here is skipped (and logged) so a
// typo in the registry degrades loudly rather than silently.
const SOURCE_FETCHERS = {
  dapi: (s) =>
    dapiSource(s.id, s.origin, { httpGet, parse: parseDanbooruJson, negatives: getQueryNegatives }, s.category),

  // Explicit hentai pools (Moebooru JSON, no key). Serves uncensored per
  // yandere/konachan probes.
  moebooru: (s) => ({
    id: s.id,
    category: s.category,
    fetch: async (variant, n, opts) =>
      parseMoebooruJson(
        await httpGet(moebooruUrl(s.origin, variant, n, opts && opts.deterministic), undefined, TIMEOUT_MS),
        s.parsePrefix || s.id,
      ),
  }),

  // realbooru: real/hardcore porn (jav uncensored, pov, homemade).
  // DAPI offline (API deliberately disabled) — HTML list scraper.
  realhtml: (s) => ({
    id: s.id,
    category: s.category,
    fetch: async (variant, n) => {
      // Preserve multi-word tags with underscores (e.g. skylar_vox),
      // don't drop the rest of the query with split(/\s+/)[0].
      // No `pid`: it is a result offset and any nonzero value over-pages
      // small pools (live: skylar_vox pid=500 returns a blank page while
      // the base list carries 42 thumbs). Variety comes from shuffling
      // expanded view results + seen-memory.
      const tagParam = variant.trim().replace(/\s+/g, '_')
      const html = await httpGet(
        `${s.origin}/index.php?page=post&s=list&tags=${encodeURIComponent(tagParam)}`,
        undefined,
        HTML_TIMEOUT_MS,
      )
      // Exact file URLs via post-view expansion (guessed-url fallback).
      const expanded = await expandPostViews(parseRealbooruEntries(html), s.origin, parseRealbooruPost)
      return expanded.slice(0, n)
    },
  }),

  booruorg: (s) =>
    booruOrgSource(
      s.origin.replace(/^https?:\/\//, ''),
      { httpGet, parse: parseBooruOrgHtml, parseEntries: parseBooruOrgEntries, parsePost: parseBooruOrgPost },
      s.id,
      s.category,
    ),

  // Real/hardcore porn: pornstars (skylar vox), BBC, mp4s/gifs.
  redgifs: (s) => ({ id: s.id, category: s.category, fetch: (variant, n) => fetchRedgifs(variant, n) }),

  // babesource: real porn photo galleries (full-res stills, eporner replacement).
  // Stills-only — no long videos by construction.
  babesource: (s) => ({ id: s.id, category: s.category, fetch: (variant, n) => babesource.fetch(variant, n) }),

  // Slow (multi-fetch scrape) — last resort before giving up.
  imhentai: (s) => ({ id: s.id, category: s.category, fetch: (variant, n) => imhentai.fetch(variant, n) }),

  // paheal combos return 0 results — query a single tag only.
  paheal: (s) => ({
    id: s.id,
    category: s.category,
    fetch: async (variant, n, opts) => {
      // A multi-word query cannot be answered by paheal (combos return 0, and
      // a leading-word answer is exactly the "I asked for two things and got
      // one" report). Return nothing BEFORE spending a request: another source
      // may genuinely have the whole query.
      if (variant.split(/\s+/).filter(Boolean).length > 1) return []
      const tag = variant.split(/\s+/)[0]
      const page = opts && opts.deterministic ? 1 : 1 + drawFreshPage(`paheal::${tag}`, 5)
      const url = (p) =>
        `${s.origin}/api/danbooru/find_posts?tags=${encodeURIComponent(tag)}&limit=${n}&page=${p}`
      let posts = parsePahealXml(await httpGet(url(page), undefined, TIMEOUT_MS))
      if (posts.length === 0 && page > 1) {
        posts = parsePahealXml(await httpGet(url(1), undefined, TIMEOUT_MS))
      }
      return posts
    },
  }),
}

// Round-robin over sources with mirror health tracking (BOORU-API.md §7).
// mediaq ContentProvider (self-hosted REST; default localhost, auto-probe, and
// silently off when nothing answers). One provider serves BOTH categories — its
// capabilities carry that, so it is never duplicated per category.
const { createMediaqProvider } = require('./providers/mediaq.cjs')
const { createFeedMetrics } = require('./feedMetrics.cjs')
const MEDIAQ_URL = process.env.GMATCH_MEDIAQ_URL || 'http://127.0.0.1:8765'
const mediaqProvider = createMediaqProvider({ baseUrl: MEDIAQ_URL, postJson })
const feedMetrics = createFeedMetrics()

// Explicit-rated human sources categorized as 'real' or 'hentai'. Built from
// shared/sources.json — before this, main and the renderer kept independent
// lists and allgirl.booru.org / rule34.booru.org shipped main-only.
const SOURCES = booruSources.flatMap((s) => {
  const make = SOURCE_FETCHERS[s.kind]
  if (!make) {
    mainLog(`[booru] no fetcher for kind "${s.kind}" (source ${s.id}) — skipped`)
    return []
  }
  // Carry `kind` through: createFetchBooru splits cheap single-request sources
  // from the multi-fetch HTML scrapers so a slow gallery crawl cannot occupy a
  // lane while a mirror that answers in 300ms is never tried (FAST_PHASE).
  return [{ ...make(s), kind: s.kind }]
})
SOURCES.push(mediaqProvider)
mainLog(`[booru] ${SOURCES.length} sources: ${SOURCES.map((s) => s.id).join(', ')} (mediaq at ${MEDIAQ_URL}; auto-probe, off when unreachable)`)

const fetchBooru = createFetchBooru({
  sources: SOURCES,
  httpGet,
  cache: imageCache,
  blocked: isQueryBlocked,
  metrics: feedMetrics,
})

function createWindow() {
  // Restore the last size/position when it is still usable; a 1440x900
  // default on a 1366x768 laptop pushed the title bar off-screen.
  let bounds = { width: 1440, height: 900 }
  try {
    const { screen } = require('electron')
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'window-bounds.json'), 'utf8')
    const saved = JSON.parse(raw)
    bounds = sanitizeBounds(saved, screen.getPrimaryDisplay().workArea) || bounds
    mainLog(`boot: window bounds ok ${JSON.stringify(bounds)}`)
  } catch (err) {
    mainLog(`boot: default window bounds (${err?.message || 'first run'})`)
  }
  let win = null
  try {
    win = new BrowserWindow({
    ...bounds,
    minWidth: 1000,
    // Frameless: NativeHeaderBar is the titlebar (drag strip + win controls).
    frame: false,
    backgroundColor: '#080A0D',
    title: 'gMatch',
    webPreferences: {
      // Background throttling made a returning window stall/go black. The
      // process stays responsive; pollers already skip work while hidden.
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--api-base=${app.isPackaged ? (packagedServer || serverMode.readServerMode()).url : apiSidecar.API_BASE}`],
    },
  })
  let boundsTimer = null
  const persistBounds = () => {
    clearTimeout(boundsTimer)
    boundsTimer = setTimeout(() => {
      try { fs.writeFileSync(path.join(app.getPath('userData'), 'window-bounds.json'), JSON.stringify(win.getBounds())) } catch { /* best effort */ }
    }, 500)
  }
  win.on('moved', persistBounds)
  win.on('resized', persistBounds)
  win.removeMenu()
  // Energy: a hidden/minimized window must not keep compositing. Chromium's
  // background throttling is disabled globally here (a throttled window used
  // to come back with a stale frame), so it is switched ON only while the
  // window is genuinely hidden/minimized — and switched OFF, with an explicit
  // repaint, before it can be seen again.
  const setThrottled = (on) => {
    try { win.webContents.setBackgroundThrottling(on) } catch { /* best effort */ }
  }
  win.on('hide', () => setThrottled(true))
  win.on('minimize', () => setThrottled(true))
  win.on('show', () => { setThrottled(false); try { win.webContents.invalidate() } catch { /* best effort */ } })
  win.on('restore', () => { setThrottled(false); try { win.webContents.invalidate() } catch { /* best effort */ } })
  // Boot timeline anchors. The renderer's own marks (first paint, hydration)
  // arrive over IPC and land on the same clock.
  win.webContents.on('did-finish-load', () => {
    mainLog('boot: did-finish-load')
    bootMetrics?.mark('did-finish-load')
  })
  win.once('ready-to-show', () => bootMetrics?.mark('ready-to-show'))
  notify.wireWindowNotifications(win)
  // unload just cancels the window close). Surface the page's message as a
  // Ctrl/Cmd+R = plain refresh (frameless window, no menu accelerators).
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key.toLowerCase() === 'r' && (input.control || input.meta)) {
      event.preventDefault()
      win.webContents.reload()
    }
  })
  // Only use the dev server when explicitly requested — never guess a port,
  // another app may be listening there.
  const devUrl = process.env.VITE_DEV_SERVER_URL
  mainLog(`boot: loading ${devUrl && !app.isPackaged ? devUrl : 'packaged dist/index.html'}`)
  const loaded = (devUrl && !app.isPackaged)
    ? win.loadURL(devUrl).catch(() => win.loadFile(path.join(__dirname, '../dist/index.html')))
    : win.loadFile(path.join(__dirname, '../dist/index.html'))
  loaded.catch((err) => {
    mainLog(`window load failed: ${err?.stack || err}`)
    try { dialog.showErrorBox('gMatch could not load its interface', `${String(err?.message || err)}\n\n${LOG_HINT}`) } catch { /* headless edge */ }
  })
  } catch (err) {
    // createWindow must never throw into the boot chain (that was the 1.2.5
    // "Task Mgr spin, no window" zombie: the outer .catch() never created one).
    mainLog(`createWindow failed: ${err?.stack || err}`)
    try { dialog.showErrorBox('gMatch could not open a window', `${String(err?.message || err)}\n\n${LOG_HINT}`) } catch { /* headless edge */ }
    return
  }
  return win
}

app.whenReady().then(async () => {
  // Start measuring FIRST: everything below is a boot cost the user feels, and
  // a Task Manager lifetime average hides it. Bounded (20 s), unref'd, and it
  // writes nothing until the window closes.
  bootMetrics = startupMetrics.createStartupMetrics({
    sample: () => app.getAppMetrics(),
    log: mainLog,
    persist: startupMetrics.filePersister(app.getPath('userData')),
  })
  bootMetrics.begin()
  void startupMetrics.logEnvironment(app, mainLog)
  mainLog(`boot: whenReady (v${app.getVersion()}, packaged=${app.isPackaged})`)
  bootMetrics.mark('whenReady')
  const secureAvailable = initSecureKV()
  bootMetrics.mark('secureKV')
  mainLog(`boot: secureKV ready (available=${secureAvailable})`)
  ipcMain.on('log:renderer', (_event, { scope, msg }) => mainLog(`[renderer:${scope}] ${msg}`))
  // Renderer milestones (first paint, hydration end) land in the same timeline
  // as the main-process phases, so a spike can be attributed to a phase.
  ipcMain.on('boot:mark', (_event, label) => bootMetrics?.mark(label))
  // Frameless window controls: NativeHeaderBar draws min/max/close and gates
  // them on the bridge exposing winMinimize/winToggleMaximize/winClose (browser
  // dev has no preload -> no buttons). close() routes through the same
  // will-prevent-unload key-save gate as the native titlebar.

  registerWindowHandlers({ ipcMain })
  // ONE storage key for the whole install, generated-or-loaded before any store
  // writes anything and handed to the sidecar below. Reading storage.key here
  // yielded null on a fresh install, so the LRU/vault encrypted under the
  // fallback key while the sidecar generated a real key moments later.
  const storageKey = ensureStorageKey(app.getPath('userData'), process.env.STORAGE_ENCRYPTION_KEY)
  imageCache.init(app.getPath('userData'), UA, storageKey)
  bootMetrics.mark('imageCache.init')
  // Same storage key as the picture LRU: the vault holds adult media and must
  // never write it to disk in the clear.
  vault.init(app.getPath('userData'), storageKey)
  bootMetrics.mark('vault.init')
  // How much local media the boot scan had to look at. A spike in a fresh
  // profile and a spike after months of keepsakes are not the same bug.
  try {
    const vs = vault.stats()
    const cs = imageCache.cacheStats()
    mainLog(
      `boot: data vault=${vs.files} files/${Math.round(vs.bytes / 1048576)}MB ` +
        `imgcache=${cs.files} files/${Math.round(cs.bytes / 1048576)}MB`,
    )
  } catch { /* census is diagnostic only */ }
  bootMetrics.mark('census')
  vaultServer.start(app.getPath('userData')).catch(() => {
    /* best effort */
  })
  protocol.handle(imageCache.SCHEME, (request) => imageCache.serveImage(request))
  protocol.handle(vault.SCHEME, (request) => vault.serveVault(request))
  customFolders.init(app.getPath('userData'), { ipcMain, BrowserWindow })
  registerBooruHandlers({ ipcMain, fetchBooru, setRoundExcludes, httpGet, feedMetrics })
  registerMediaqHandlers({
    ipcMain,
    installer: mediaqInstaller,
    sidecar: mediaqSidecar,
    getUserData: () => app.getPath('userData'),
    mainLog,
    // A newly installed/started mediaq must be available to the clicker on the
    // very next fetch, not after a stale source cooldown expires.
    onReady: () => { if (typeof fetchBooru.clearCooldown === 'function') fetchBooru.clearCooldown('mediaq') },
  })
  // Automatic media suite: if installed, start it; if not, install it once in
  // the background and start it. Local mirrors stay the fallback while this
  // runs or if it fails. Set GMATCH_MEDIAQ_AUTO=0 to opt out.
  const mediaqReady = () => { if (typeof fetchBooru.clearCooldown === 'function') fetchBooru.clearCooldown('mediaq') }
  mediaqSidecar.setReadyHandler?.(mediaqReady)
  void (async () => {
    try {
      const userData = app.getPath('userData')
      let st = await mediaqInstaller.mediaqStatus({ userData })
      if (!st.bin && process.env.GMATCH_MEDIAQ_AUTO !== '0') {
        mainLog('[mediaq] not installed — installing in background')
        const res = await mediaqInstaller.installMediaqSuite({ userData })
        st = { bin: res && res.bin }
      }
      if (st.bin) {
        try { mediaqInstaller.patchMediaqHttpClient?.(path.dirname(path.dirname(st.bin))) } catch { /* best effort */ }
        await mediaqSidecar.startMediaq({ mediaqBin: st.bin, onLog: (l) => mainLog('[mediaq] ' + l) })
        mediaqReady()
      }
    } catch (err) {
      mainLog('[mediaq] auto setup failed: ' + String((err && err.message) || err))
    }
  })()
  // Secure KV + encrypted picture cache: handlers live in ./ipc/*.cjs (deps injected).
  registerSecureHandlers({ ipcMain, secureKV, secureAvailable })
  registerCacheHandlers({ ipcMain, imageCache })
  registerVaultHandlers({ ipcMain, vault, vaultServer })
  registerRadminHandlers({ ipcMain })
  // Update check (Settings): installed version + open the download in the OS browser.
  registerAppHandlers({
    ipcMain, app,
    blocklist: {
      userPath: userBlocklistPath,
      get: () => currentBlocklistData,
      load: loadBlocklistData,
      defaults: getDefaultBlocklistData,
      apply: (data) => {
        currentBlocklistData = data
        currentBlocklist = Array.isArray(data?.blocklist) ? data.blocklist : []
      },
    },
  })
  // Consented domination media (wallpaper + popup_video window) + one-shot
  // camera grant: handlers live in ./ipc/domination-media.cjs. The desktop
  // wallpaper controller handles Windows and Linux on the `wallpaper:set` IPC
  // and the cross-platform half of the consented buffer swap.
  registerDominationMediaHandlers({ ipcMain, app, wallpaperWin, desktopWallpaper, domVideo, mainLog })
  ipcMain.handle('camera:grant-once', () => { cameraGrantOnce = true; return { ok: true } })
  app.on('session-end', () => {
    // Logoff/shutdown: just go (and save what we have).
    mainLog('session-end: quitting')
  })
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    if (permission === 'media' && cameraGrantOnce) {
      cameraGrantOnce = false
      callback(true)
      return
    }
    // Clipboard read/write: the in-app context menu (Copy Image / Paste rows)
    // dies silently without these — Electron asks BEFORE clipboard.readText()
    // resolves. The renderer is our own trusted bundle; same-origin only.
    if (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write' || permission === 'clipboard-write') {
      callback(true)
      return
    }
    callback(false)
  })
  // Server-mode bridge for the Settings UI (packaged topology control).
  registerServerHandlers({ ipcMain, app, serverMode, apiSidecar, secureKV })
  // Portable self-update (GitHub Releases): check + auto-download in main,
  // the renderer's "Install & Restart" triggers the exe swap + relaunch.
  let updater = null
  if (app.isPackaged) {
    updater = require('./updater.cjs').createUpdater({
      app,
      webContents: () => BrowserWindow.getAllWindows().map((w) => w.webContents),
      log: mainLog,
      // The node this install talks to can serve the release feed (the
      // central release hosts are decommissioned).
      getServerUrl: () => {
        try {
          if (packagedServer && packagedServer.url) return packagedServer.url
          return serverMode.readServerMode().url
        } catch {
          return ''
        }
      },
    })
  }
  // Update IPC (Settings): the updater is created above (packaged only).
  registerUpdateHandlers({
    ipcMain, app,
    getUpdater: () => updater,
    onInstall: () => { app.quit() },
  })
  // Topology: packaged builds default to HOST mode (bundled Bun sidecar,
  // fully local — no Render required). Client mode (friend's node or central
  // courier) is opt-in via Settings → Server. Dev keeps the repo-local
  // sidecar path unchanged.
  // The window MUST exist before any sidecar wait: 1.2.5 blocked up to 30s
  // on startApi() before createWindow(), so a slow/migrating bundled server
  // looked like "Task Mgr spin, never opens" (and invited double-clicks
  // that EADDRINUSE-crashed the sidecar).
  const sidecarSupervisor = createSidecarSupervisor({
    apiSidecar,
    log: mainLog,
    onError: () => {
      try {
        dialog.showErrorBox(
          'The local server stopped',
          `gMatch could not keep its bundled server running.\n\nRestart the app, or switch to a friend's server in Settings > Server.\n\n${LOG_HINT}`,
        )
      } catch {
        /* headless edge */
      }
    },
  })
  let sidecarLogCount = 0
  apiSidecar.sidecarEvents.on('stderr', (line) => {
    // Crash forensics without letting a chatty server fill main.log.
    if (sidecarLogCount++ < 40) mainLog(`[sidecar] ${line}`)
  })
  apiSidecar.sidecarEvents.on('crashed', (code) => sidecarSupervisor.crashed(code))
  // Read topology early so the window gets the right --api-base. A stored
  // client pointer is resolved ONCE here: an older app's choice is kept but not
  // dialed, a node this app verified is health-checked, and either way a launch
  // that cannot reach the chosen node hosts locally instead of showing an empty
  // world. The renderer is told which one happened.
  try {
    if (app.isPackaged) {
      const revalidated = await serverMode.revalidateServerMode()
      packagedServer = revalidated || serverMode.readServerMode()
      if (revalidated?.pausedUrl) {
        mainLog(
          revalidated.pausedReason === 'legacy'
            ? `boot: saved node ${revalidated.pausedUrl} predates this app; kept paused, hosting locally`
            : `boot: saved node ${revalidated.pausedUrl} did not answer; hosting locally (paused)`,
        )
      }
      mainLog(`boot: server mode=${packagedServer.mode} url=${packagedServer.url}`)
    }
  } catch (err) {
    mainLog(`boot: readServerMode failed, defaulting to host (${err?.message || err})`)
    packagedServer = { mode: 'host', url: `http://127.0.0.1:${serverMode.PORT}` }
  }
  // Window first — never gate first paint on the bundled server.
  mainLog(`boot: creating window (v${app.getVersion()}, packaged=${app.isPackaged})`)
  createWindow()
  bootMetrics.mark('window.created')
  updater?.schedule()
  // Start the bundled server in the background (host mode only). Failures
  // surface as dialogs + log lines; they can never take the window with them.
  const startSidecarBg = async () => {
    bootMetrics.mark('sidecar.spawn')
    if (app.isPackaged) {
      if (packagedServer.mode !== 'host') return
      process.env.GMATCH_HOST_MODE = '1'
      mainLog('boot: starting bundled server (host mode, background)')
      try {
        await apiSidecar.startApi(storageKey)
        mainLog('boot: bundled server ready')
        sidecarSupervisor.markHealthy()
        bootMetrics.mark('sidecar.healthy')
      } catch (err) {
        mainLog(`bundled server start failed: ${err?.message || err}`)
        try {
          dialog.showErrorBox(
            'gMatch could not start its server',
            `${String(err?.message || err)}\n\nOpen Settings > Server to switch to a friend's server, then restart.\n\n${LOG_HINT}`,
          )
        } catch { /* headless edge */ }
      }
    } else {
      try {
        await apiSidecar.startApi(storageKey)
        sidecarSupervisor.markHealthy()
      } catch (err) {
        // Sidecar down (e.g. bun missing): the renderer still boots and shows
        // offline states; Grid feed works via IPC booru.
        console.error('[api] sidecar start failed:', err.message)
      }
    }
  }
  void startSidecarBg()
  sidecarSupervisor.startWatchdog()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
  .catch((err) => {
    // A fatal during boot used to leave a windowless zombie: no window, no
    // error. Log it, show it, open a fallback window so the process is never
    // a Task-Mgr-only ghost, then let the user decide.
    mainLog(`boot failed: ${err?.stack || err}`)
    try { dialog.showErrorBox('gMatch could not start', `${String(err?.message || err)}\n\n${LOG_HINT}`) } catch { /* headless edge */ }
    try {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    } catch { /* last resort: process exits via window-all-closed */ }
  })

// Portable double-launch (or a stale lock): focus the running window instead
// of starting a second sidecar fight. If the first instance somehow has no
// window (crashed boot), open one so a retry never looks like a silent quit.
app.on('second-instance', () => {
  mainLog('second-instance: focusing existing window')
  const w = BrowserWindow.getAllWindows()[0]
  if (w) {
    if (w.isMinimized()) w.restore()
    w.focus()
  } else {
    try { createWindow() } catch { /* best effort */ }
  }
})

app.on('before-quit', () => {
  // Close the startup window early on quit so the summary is still written
  // (otherwise a fast close loses the measurement entirely).
  try { bootMetrics?.finish('quit') } catch { /* diagnostics only */ }
  apiSidecar.stopApi(); mediaqSidecar.stopMediaq(); try { if (secureKV) secureKV.flush() } catch { /* best effort */ }
  // Force-exit backstop: some before-quit handler can hold the quit open
  // indefinitely (a wallpaper restore whose OS command never settles was the
  // field report: X / taskbar-close did nothing, only Task Manager worked,
  // and the updater relaunched into the still-running old process). Sidecars
  // are already stopped above; app.exit skips the stuck handler chain.
  // Wallpaper restores run PowerShell/gsettings with 12-15s timeouts; 5s cut
  // them off and left the prank wallpaper installed. Keep a bounded backstop
  // just above the restore ceiling.
  const forceExit = setTimeout(() => { try { app.exit(0) } catch { /* already gone */ } }, 20000)
  forceExit.unref?.()
})
app.on('will-quit', () => {
  apiSidecar.stopApi()
  mediaqSidecar.stopMediaq()
})

app.on('window-all-closed', () => {
  app.quit()
})
