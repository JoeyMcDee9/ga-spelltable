// Electron main process: a desktop window around the same web app that runs in the browser.
//
// Dev:       npm run app:dev    (Vite dev server with hot reload, loaded into the window)
// Packaged:  the built app in dist/ is served from app://archived-historia/ (see serveDist).
//
// Command-line flags (also work on the packaged exe):
//   --1080p              fixed 1920x1080 page and window, for OBS Window Capture
//   --testtable[=ids]    fake camera showing card images, for trying it without a webcam
//   --stream / --mp      open Stream (Discord) or Multiplayer directly, skipping the home screen
//   --fake-mic           a built-in test microphone (a beep) instead of a real one (tests)
//   --multi=<n>          allow several windows at once, each with its own settings (n = 1, 2, …),
//                        to try multiplayer against yourself on one computer
//   --signal=<url>       matchmaking server for this run (ws:// or wss://), instead of the built-in one
import { app, BrowserWindow, Menu, net, protocol, session, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startUpdates, updatesWanted } from './updates.mjs';

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const SCHEME = 'app';
const HOST = 'archived-historia';

// OBS captures this window while other windows cover it. Chromium normally stops painting
// covered or background windows, which freezes the captured image, so keep it rendering.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// A standard, secure scheme gives the page a real origin: camera access, fetch,
// module workers and localStorage all behave like they do on https.
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function readFlags(argv) {
  const flags = { fixed1080p: false, testtable: null, mode: null, multi: null, fakeMic: false, signal: null };
  for (const arg of argv) {
    if (arg === '--1080p' || arg === '--layout=1080p') flags.fixed1080p = true;
    else if (arg === '--testtable') flags.testtable = '';
    else if (arg.startsWith('--testtable=')) flags.testtable = arg.slice('--testtable='.length);
    else if (arg === '--stream') flags.mode = 'stream';
    else if (arg === '--mp') flags.mode = 'mp';
    else if (arg === '--fake-mic') flags.fakeMic = true;
    else if (arg.startsWith('--signal=') && /^wss?:\/\//.test(arg.slice(9))) flags.signal = arg.slice(9);
    else if (arg === '--multi') flags.multi = '2';
    else if (arg.startsWith('--multi=')) flags.multi = arg.slice('--multi='.length).replace(/[^\w-]/g, '') || '2';
  }
  return flags;
}

function pageUrl(flags) {
  const url = new URL(DEV_URL ?? `${SCHEME}://${HOST}/index.html`);
  if (flags.fixed1080p) url.searchParams.set('layout', '1080p');
  if (flags.testtable !== null) url.searchParams.set('testtable', flags.testtable);
  if (flags.mode) url.searchParams.set('mode', flags.mode);
  if (flags.fakeMic) url.searchParams.set('fakemic', '');
  if (flags.signal) url.searchParams.set('signal', flags.signal);
  // URLSearchParams writes "testtable=" for a bare flag; the app treats both the same.
  return url.toString();
}

function serveDist() {
  const root = path.join(app.getAppPath(), 'dist');
  protocol.handle(SCHEME, (request) => {
    const { host, pathname } = new URL(request.url);
    const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    const file = path.normalize(path.join(root, rel));
    if (host !== HOST || !file.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

function lockDownSession() {
  const ses = session.defaultSession;
  // Camera and microphone, plus writing to the clipboard (the "Copy code" button). Reading
  // the clipboard is not allowed.
  const allowed = new Set(['media', 'clipboard-sanitized-write']);
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
}

function createWindow(flags) {
  const win = new BrowserWindow({
    title: flags.multi ? `Archived Historia (${flags.multi})` : 'Archived Historia',
    width: flags.fixed1080p ? 1920 : 1600,
    height: flags.fixed1080p ? 1080 : 900,
    useContentSize: true,
    resizable: !flags.fixed1080p,
    backgroundColor: '#0d0f14',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      backgroundThrottling: false,
      // The opponent's voice should play without waiting for a click.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  // Links (if any) open in the normal browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== new URL(pageUrl(flags)).origin) event.preventDefault();
  });

  // Page shortcuts: F11 fullscreen, Ctrl+R reload, Ctrl+Shift+I dev tools.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.control && !input.shift && input.key.toLowerCase() === 'r') {
      win.webContents.reload();
      event.preventDefault();
    } else if (input.control && input.shift && input.key.toLowerCase() === 'i') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  // Keep our window title (with the --multi number) instead of the page's.
  win.on('page-title-updated', (e) => e.preventDefault());
  void win.loadURL(pageUrl(flags));
  return win;
}

const flags = readFlags(process.argv);
if (flags.fakeMic) app.commandLine.appendSwitch('use-fake-device-for-media-stream');
// --multi=<n>: its own settings folder, so two windows don't share localStorage.
if (flags.multi) app.setPath('userData', `${app.getPath('userData')}-${flags.multi}`);

// One window only (a second launch focuses the first), unless --multi.
if (!flags.multi && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    lockDownSession();
    if (!DEV_URL) serveDist();
    win = createWindow(flags);
    if (updatesWanted(flags)) startUpdates(() => win);
  });
  app.on('window-all-closed', () => app.quit());
}
