// npm run app:mp-test [-- --real-camera] [-- --debug]
// Try multiplayer against yourself on one computer: starts the signaling relay, the Vite dev
// server and two app windows (Player 1 and Player 2). Each window gets its own settings and a
// fake camera table with different cards (two windows can't usually share one real webcam).
// Create a room in one window, join it from the other with the code. Close both to stop.
//   --real-camera   window 1 uses your real camera (window 2 keeps the fake table)
//   --debug         remote debugging on ports 9401 / 9402 (used by automated tests)
//   --fake-mic      both windows get a built-in test microphone (a beep), to check voice
//   --built         use the built app in dist/ (run `npm run build` first) instead of the dev server
//   --spectator     a third window, to watch the game as a spectator (debug port 9403)
//   --signal=URL    use this matchmaking server (e.g. wss://…/ws, or `wrangler dev`'s) instead of
//                   starting one here
import { spawn } from 'node:child_process';
import electronPath from 'electron';
import { createServer } from 'vite';
import { createSignalServer } from '../server/signal.mjs';

const args = process.argv.slice(2);
const realCamera = args.includes('--real-camera');
const debug = args.includes('--debug');
const fakeMic = args.includes('--fake-mic');
const built = args.includes('--built');
const spectator = args.includes('--spectator');
const signalUrl = args.find((a) => a.startsWith('--signal='))?.slice('--signal='.length);

const signal = signalUrl ? null : await createSignalServer({ port: Number(process.env.PORT) || 8787 });
const relay = signalUrl ?? `ws://localhost:${signal.port}/ws`;
console.log(`Signaling relay: ${relay}`);
const vite = built ? null : await createServer({ server: { port: 5175, strictPort: false } });
await vite?.listen();
const url = vite?.resolvedUrls.local[0];
console.log(vite ? `Vite dev server: ${url}` : 'Using the built app (dist/)');

const tables = ['', '9b5m6rgd6k,0ax9z2kca6,8lbewemhus'];
const windows = (spectator ? [1, 2, 3] : [1, 2]).map((n) => {
  const flags = ['.', '--mp', `--multi=${n}`, `--signal=${relay}`];
  // Window 3 is the spectator: no camera or microphone needed.
  if (n < 3 && !(realCamera && n === 1)) flags.push(tables[n - 1] ? `--testtable=${tables[n - 1]}` : '--testtable');
  if (debug) flags.push(`--remote-debugging-port=${9400 + n}`);
  if (fakeMic && n < 3) flags.push('--fake-mic');
  const env = { ...process.env };
  if (url) env.VITE_DEV_SERVER_URL = url;
  else delete env.VITE_DEV_SERVER_URL;
  return spawn(electronPath, flags, { stdio: 'inherit', env });
});

let open = windows.length;
for (const w of windows) {
  w.on('exit', async () => {
    if (--open > 0) return;
    await vite?.close();
    await signal?.close();
    process.exit(0);
  });
}
