'use strict'
// Consented domination media: OS wallpaper swap (Windows; no-op elsewhere) and
// the dedicated popup_video player window. Both must never outlive the app.
const { BrowserWindow, screen } = require('electron')

// One restore owner for both exit paths. `app.exit(0)` (server:relaunch) fires
// neither before-quit nor will-quit, so it calls restorePending() explicitly —
// through THIS function, never a second restore implementation. `restoring`
// guards both paths so a wallpaper is restored at most once.
let swap = null // { wallpaperWin, desktopWallpaper, restoring }

function beginRestore() {
  if (!swap || swap.restoring) return null
  const restores = []
  if (swap.wallpaperWin.hasPendingSwap()) restores.push(Promise.resolve(swap.wallpaperWin.restoreWallpaper()))
  if (swap.desktopWallpaper?.hasPendingSwap()) restores.push(Promise.resolve(swap.desktopWallpaper.restoreWallpaper()))
  if (!restores.length) return null
  swap.restoring = true
  return Promise.all(restores)
}

function restorePending() {
  const restores = beginRestore()
  return restores ? restores.then(() => {}, () => {}) : Promise.resolve()
}

function registerDominationMediaHandlers({ ipcMain, app, wallpaperWin, desktopWallpaper, domVideo, mainLog }) {
  // OS wallpaper swap. The buffer lane is the consented domination effect; the
  // path lane is the explicit `setWallpaper` IPC. Both are async, time-bounded
  // and resolve to a structured result — a desktop command never blocks the
  // renderer and never throws across the bridge.
  ipcMain.handle('wallpaper:set-data', (_event, buf, mime) =>
    wallpaperWin.setWallpaperFromBuffer(Buffer.from(buf), String(mime || '')))
  ipcMain.handle('wallpaper:restore', () => wallpaperWin.restoreWallpaper())
  ipcMain.handle('wallpaper:cleanup-files', () => { wallpaperWin.cleanupWallpaperFiles(); return { ok: true } })

  // Cross-platform desktop wallpaper: Windows registry + TranscodedWallpaper,
  // Linux gsettings (GNOME) with a KDE qdbus fallback. Unsupported desktops
  // get `{ ok: false, reason: 'unsupported-desktop' }` instead of a rejection.
  ipcMain.handle('wallpaper:set', (_event, source) =>
    desktopWallpaper
      ? desktopWallpaper.setWallpaper(source)
      : Promise.resolve({ ok: false, reason: 'unsupported-desktop' }))

  // A domination wallpaper that outlives the app is the worst failure mode of
  // this feature: the victim closes gMatch and their desktop is still
  // somebody else's picture, with the only copy of the original living in this
  // process. Nothing called restore on the way out (cleanup-files only deletes
  // temp files, it does not put the wallpaper back), so close it here — for
  // both the Windows buffer path and the cross-platform path.
  swap = { wallpaperWin, desktopWallpaper, restoring: false }
  app.on('before-quit', (event) => {
    const restores = beginRestore()
    if (!restores) return
    // Hold the quit until BOTH restores have settled. The re-entrant quit is
    // allowed through by `restoring`, so each restore runs exactly once.
    event.preventDefault()
    void restores.then(() => app.quit(), () => app.quit())
  })

  // Dedicated player window for consented popup_video effects: a real OS window
  // (works while gMatch is minimized), sandboxed, muted, auto-closing at the
  // effect duration. The window lifecycle IS the execution outcome the renderer
  // reports back. URL is https-validated here on the privileged side.
  let domVideoWin = null
  app.on('before-quit', () => {
    if (!domVideoWin) return
    try { domVideoWin.destroy() } catch { /* gone */ }
    domVideoWin = null
  })

  ipcMain.handle('dom-video:open', (_event, url, durationMs) => {
    return new Promise((resolve) => {
      const valid = domVideo.validVideoUrl(url)
      if (!valid) return resolve({ ok: false, reason: 'invalid-url' })
      let settled = false
      const finish = (ok, reason) => { if (!settled) { settled = true; resolve({ ok, reason }) } }
      try {
        if (domVideoWin) { try { domVideoWin.destroy() } catch { /* already gone */ } domVideoWin = null }
        const geo = domVideo.windowGeometry(screen.getPrimaryDisplay()?.workArea)
        domVideoWin = new BrowserWindow({
          ...geo,
          title: 'gMatch',
          backgroundColor: '#000000',
          autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
        })
        let timer = null
        domVideoWin.on('closed', () => {
          domVideoWin = null
          if (timer) clearTimeout(timer)
          finish(true)
        })
        domVideoWin.webContents.on('did-fail-load', () => { try { domVideoWin?.close() } catch { /* gone */ } })
        timer = setTimeout(() => { try { domVideoWin?.close() } catch { /* gone */ } }, domVideo.clampDurationMs(durationMs))
        domVideoWin.loadURL(domVideo.playerPageUrl(valid)).catch(() => { try { domVideoWin?.close() } catch { /* gone */ } })
      } catch (err) {
        mainLog(`dom-video:open failed: ${err?.message || err}`)
        finish(false, err?.message || 'error')
      }
    })
  })
}

module.exports = registerDominationMediaHandlers
module.exports.restorePending = restorePending