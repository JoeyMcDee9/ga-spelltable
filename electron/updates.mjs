// Automatic updates (installed app only): every time the app starts, it looks for a newer
// release, downloads it in the background, and tells the page so it can offer "Restart to
// update". If nobody restarts, it installs when the app quits.
//
// Releases are on GitHub (package.json build.publish; `npm run release:win` makes one). Each
// holds latest.yml (version, file name, SHA-512) and the installer; the download is checked
// against that checksum.
import { app, ipcMain } from 'electron';
import updaterPkg from 'electron-updater';

const { autoUpdater } = updaterPkg;

/** @param {() => import('electron').BrowserWindow | null} getWindow */
export function startUpdates(getWindow) {
  /** @type {{state: 'downloading' | 'ready', version: string} | null} */
  let status = null;
  const tell = () => {
    const win = getWindow();
    if (status && win && !win.isDestroyed()) win.webContents.send('update', status);
  };

  ipcMain.on('update:get', tell);
  ipcMain.on('update:install', () => {
    if (status?.state === 'ready') autoUpdater.quitAndInstall(true, true);
  });

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  autoUpdater.on('update-available', (info) => {
    status = { state: 'downloading', version: info.version };
    tell();
  });
  autoUpdater.on('update-downloaded', (info) => {
    status = { state: 'ready', version: info.version };
    tell();
  });
  // No release yet, offline, etc.: try again next start-up, quietly.
  autoUpdater.on('error', () => undefined);

  autoUpdater.checkForUpdates().catch(() => undefined);
}

/** Only the installed app updates itself (not dev runs, test windows or `electron .`). */
export const updatesWanted = (flags) => app.isPackaged && !flags.multi;
