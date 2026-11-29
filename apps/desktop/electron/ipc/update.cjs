'use strict'
// Update check/install IPC (Settings). The updater itself is created in main
// (packaged only); this module owns only the IPC surface.
module.exports = function registerUpdateHandlers({ ipcMain, app, getUpdater }) {
  ipcMain.handle('update:check', () =>
    (getUpdater() ? getUpdater().check(true) : { phase: 'unsupported', current: app.getVersion() }))
  ipcMain.handle('update:state', () =>
    (getUpdater() ? getUpdater().getState() : { phase: 'unsupported', current: app.getVersion() }))
  ipcMain.handle('update:install', () => {
    const updater = getUpdater()
    if (!updater) return { ok: false, error: 'updates only work in packaged builds' }
    // The updater owns the quit: it quits only AFTER validation and after
    // handing the swap script to the OS. Quitting here killed the app on a
    // refused/failed install and double-quitted on success.
    return updater.install()
  })
}