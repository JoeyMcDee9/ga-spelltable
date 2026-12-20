// The page's only window into the main process: update status, and "restart to update".
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('archivedHistoria', {
  /** Calls back with {state: 'downloading' | 'ready', version}. Returns an unsubscribe. */
  onUpdate(cb) {
    const listener = (_e, info) => cb(info);
    ipcRenderer.on('update', listener);
    ipcRenderer.send('update:get');
    return () => ipcRenderer.removeListener('update', listener);
  },
  installUpdate() {
    ipcRenderer.send('update:install');
  },
});
