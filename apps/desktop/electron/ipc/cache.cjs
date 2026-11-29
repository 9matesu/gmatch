'use strict'
// Encrypted picture cache (disk LRU) + the RAM feed index behind it.
module.exports = function registerCacheHandlers({ ipcMain, imageCache }) {
  ipcMain.handle('cache:image', (event, url, tags) => {
    // The renderer is the only audience for a "new picture landed" notice.
    // Inject its webContents so the cache can emit AFTER a real write (never
    // on a hit) — the open viewer and stats panel then re-read the index.
    imageCache.setWebContents(event.sender)
    return imageCache.cacheImage(url, tags).then((local) => ({ local }))
  })
  ipcMain.handle('cache:stats', () => imageCache.cacheStats())
  // What the device holds, newest first: the cache viewer's data source.
  ipcMain.handle('cache:list', () => ({ items: imageCache.list() }))
  ipcMain.handle('cache:clear', () => imageCache.clearCache())
  ipcMain.handle('cache:clear-feed', () => imageCache.clearFeedCache())
  ipcMain.handle('cache:evict', (_event, url) => ({ ok: imageCache.evict(String(url ?? '')) }))
}