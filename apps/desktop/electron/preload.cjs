// Preload: expose a minimal, typed bridge. Renderer never fetches boorus directly.
const { contextBridge, ipcRenderer } = require('electron')

// API sidecar base passed by main via additionalArguments (sandbox-safe).
const apiArg = process.argv.find((a) => a.startsWith('--api-base='))
if (apiArg) contextBridge.exposeInMainWorld('__API_BASE__', apiArg.slice('--api-base='.length))

contextBridge.exposeInMainWorld('gmatch', {
  // OS identifier for platform-specific copy (verification commands); the
  // renderer never branches on it for behaviour.
  platform: process.platform,
  booruFetch: (request) => ipcRenderer.invoke('booru:fetch', request),
  booruTimings: () => ipcRenderer.invoke('booru:timings'),
  // mediaq setup suite: status, one-shot install (streams progress), and the
  // start / stop / restart controls (Settings reports what actually happened).
  mediaqStatus: () => ipcRenderer.invoke('mediaq:status'),
  mediaqInstall: () => ipcRenderer.invoke('mediaq:install'),
  mediaqCancel: () => ipcRenderer.invoke('mediaq:cancel'),
  mediaqStart: () => ipcRenderer.invoke('mediaq:start'),
  mediaqStop: () => ipcRenderer.invoke('mediaq:stop'),
  mediaqRestart: () => ipcRenderer.invoke('mediaq:restart'),
  onMediaqProgress: (cb) => {
    const handler = (_e, p) => cb(p)
    ipcRenderer.on('mediaq:progress', handler)
    return () => ipcRenderer.removeListener('mediaq:progress', handler)
  },
  cacheImage: (url, tags) => ipcRenderer.invoke('cache:image', url, tags),
  cacheStats: () => ipcRenderer.invoke('cache:stats'),
  // What the device holds, newest first (the cache viewer reads this).
  cacheList: () => ipcRenderer.invoke('cache:list'),
  clearCache: () => ipcRenderer.invoke('cache:clear'),
  clearFeedCache: () => ipcRenderer.invoke('cache:clear-feed'),
  evictImage: (url) => ipcRenderer.invoke('cache:evict', url),
  // Emitted by main only after real bytes + the url index were written. The
  // subscriber re-LISTS the cache; it never downloads anything itself.
  onCacheUpdated: (cb) => {
    const listener = (_event, data) => { try { cb(data) } catch {} }
    ipcRenderer.on('cache:updated', listener)
    return () => ipcRenderer.removeListener('cache:updated', listener)
  },
  // Local media vault: the app's on-disk, encrypted, content-addressed store
  // for every received media byte (gallery keeps, cards, swarm, uploads).
  vaultGet: (url) => ipcRenderer.invoke('vault:get', url),
  vaultPin: (url) => ipcRenderer.invoke('vault:pin', url),
  vaultPinStream: (url) => ipcRenderer.invoke('vault:pin-stream', url),
  onVaultPinProgress: (cb) => {
    const l = (_event, data) => { try { cb(data) } catch {} }
    ipcRenderer.on('vault:pin-stream-progress', l)
    return () => ipcRenderer.removeListener('vault:pin-stream-progress', l)
  },
  vaultUnpin: (url) => ipcRenderer.invoke('vault:unpin', url),
  vaultRemove: (url) => ipcRenderer.invoke('vault:remove', url),
  vaultPutBytes: (hash, mime, data, alias) => ipcRenderer.invoke('vault:put-bytes', hash, mime, data, alias),
  vaultList: () => ipcRenderer.invoke('vault:list'),
  vaultStats: () => ipcRenderer.invoke('vault:stats'),
  vaultClear: () => ipcRenderer.invoke('vault:clear'),
  vaultHttpUrl: (url) => ipcRenderer.invoke('vault:http-url', url),
  // Player-owned idle folders (dialog-picked, served over idle-file://).
  customPickFolder: () => ipcRenderer.invoke('custom:pick-folder'),
  customListFolder: (id) => ipcRenderer.invoke('custom:list-folder', id),
  customRemoveFolder: (id) => ipcRenderer.invoke('custom:remove-folder', id),
  // Secure KV (B.3): DPAPI-backed storage for identity keys/threads/pfps.
  secureAvailable: () => ipcRenderer.invoke('secure:available'),
  secureGet: (key) => ipcRenderer.invoke('secure:get', key),
  secureSet: (key, value) => ipcRenderer.invoke('secure:set', key, value),
  secureDelete: (key) => ipcRenderer.invoke('secure:delete', key),
  serverState: () => ipcRenderer.invoke('server:state'),
  radminStatus: () => ipcRenderer.invoke('radmin:status'),
  radminJoin: (name, password) => ipcRenderer.invoke('radmin:join', { name, password }),
  claimAdminOwner: (orbitId) => ipcRenderer.invoke('server:claim-admin-owner', orbitId),
  // Frameless window controls (renderer draws its own titlebar; absence of
  // these = plain browser/dev, chrome hides the buttons).
  winMinimize: () => ipcRenderer.send('window:minimize'),
  winToggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  winClose: () => ipcRenderer.send('window:close'),
  /** The merged unread count; the main process owns what the OS shows. */
  notifySync: (payload) =>
    ipcRenderer.send('notify:sync', payload),
  notifyRead: () => ipcRenderer.send('notify:read'),
  /** Fired when the user clicks the native toast. */
  onNotifyOpened: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('notify:opened', handler)
    return () => ipcRenderer.removeListener('notify:opened', handler)
  },
  winReload: () => ipcRenderer.send('window:reload'),
  appVersion: () => ipcRenderer.invoke('app:version'),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  serverSet: (payload) => ipcRenderer.invoke('server:set', payload),
  // Switch the local world (host mode); takes effect on the next relaunch.
  serverSetWorld: (worldId) => ipcRenderer.invoke('server:set-world', worldId),
  serverRelaunch: () => ipcRenderer.invoke('server:relaunch'),
  // Settings diagnostics: respawn the bundled node without closing the window.
  restartSidecar: () => ipcRenderer.invoke('server:restart-sidecar'),
  serverProbe: (url) => ipcRenderer.invoke('server:probe', url),
  // Portable self-update (GitHub Releases).
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateState: () => ipcRenderer.invoke('update:state'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  onUpdateStatus: (cb) => {
    const listener = (_event, status) => cb(status)
    ipcRenderer.on('update:status', listener)
    return () => ipcRenderer.removeListener('update:status', listener)
  },
  // OS integration for consented domination effects (best-effort). The buffer
  // lane is the legacy Windows swap (now also serves Linux via gsettings/KDE);
  // setWallpaper is the path/data lane used by the cross-platform IPC.
  wallpaperSetData: (buf, mime) => ipcRenderer.invoke('wallpaper:set-data', buf, mime),
  wallpaperRestore: () => ipcRenderer.invoke('wallpaper:restore'),
  wallpaperCleanupFiles: () => ipcRenderer.invoke('wallpaper:cleanup-files'),
  /** Change the real desktop wallpaper. Source is an absolute local path, a
   *  file:// URI, or { data: ArrayBuffer, mime }. Resolves
   *  { ok, backend?, reason? } — never rejects on an unsupported desktop. */
  setWallpaper: (source) => ipcRenderer.invoke('wallpaper:set', source),
  grantCameraOnce: () => ipcRenderer.invoke('camera:grant-once'),
  // Native OS toast for consented domination message/banner effects
  // (main-process Electron Notification; works minimized). Best-effort.
  nativeNotify: (title, body) => ipcRenderer.invoke('notify:native', title, body),
  // Dedicated player window for consented popup_video effects. Resolves on
  // close (ok) / open failure (!ok); the renderer reports the outcome.
  domVideoOpen: (url, durationMs) => ipcRenderer.invoke('dom-video:open', url, durationMs),
  blocklistGet: () => ipcRenderer.invoke('blocklist:get'),
  blocklistSet: (data) => ipcRenderer.invoke('blocklist:set', data),
  // Ban terms for good: main merges them into the authoritative list and
  // returns it. The renderer never sends its own (possibly stale) full list.
  blocklistBan: (terms) => ipcRenderer.invoke('blocklist:ban', terms),
  blocklistReset: () => ipcRenderer.invoke('blocklist:reset'),
  pmvPlaylist: (id) => ipcRenderer.invoke('pmv:playlist', id),
  logError: (scope, msg) => { try { ipcRenderer.send('log:renderer', { scope: String(scope || ''), msg: String(msg || '') }) } catch { /* never log-loop */ } },
  // Startup timeline milestone (no payload beyond a label). Lands in main.log
  // next to the main-process boot marks.
  bootMark: (label) => { try { ipcRenderer.send('boot:mark', String(label || '').slice(0, 64)) } catch { /* never log-loop */ } },
  openLogFolder: () => ipcRenderer.invoke('app:open-log'),
})
