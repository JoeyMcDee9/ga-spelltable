import { execFileSync } from 'node:child_process';
// npm run test:mp [-- <screenshot folder>]      (MP_BUILT=1 tests the built app in dist/ instead)
// End-to-end check of multiplayer on one computer. Starts `app:mp-test --debug` (relay, Vite,
// two windows with fake camera tables) and drives both windows over the DevTools protocol:
// create a room, join it, compare safety words, chat, start, scan a card on the OTHER
// player's table, end turn, change damage and champion, and switch display modes.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const shots = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ah-mp-'));
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failures++;
};

const child = spawn(process.execPath, ['scripts/mp-test.mjs', '--debug', '--fake-mic', '--spectator', ...(process.env.MP_BUILT ? ['--built'] : []), ...(process.env.MP_SIGNAL ? [`--signal=${process.env.MP_SIGNAL}`] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (d) => process.env.VERBOSE && process.stdout.write(d));
child.stderr.on('data', (d) => process.env.VERBOSE && process.stderr.write(d));

async function connect(port) {
  let page;
  for (let i = 0; i < 120 && !page; i++) {
    try {
      page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    } catch {
      /* not up yet */
    }
    if (!page) await sleep(500);
  }
  if (!page) throw new Error(`no page on port ${port}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  });
  const send = (method, params = {}) =>
    new Promise((r) => {
      const i = ++id;
      pending.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send('Runtime.enable');
  const evalv = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.result?.value;
  const w = {
    errors,
    eval: evalv,
    async waitFor(expr, ms = 20000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await evalv(expr)) return true;
        await sleep(250);
      }
      return false;
    },
    async click(selector) {
      const r = await evalv(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({block:'nearest'}); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      if (!r) throw new Error(`no element ${selector}`);
      await w.mouse(r.x, r.y);
    },
    async mouse(x, y, button = 'left') {
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
    },
    async type(selector, text) {
      await evalv(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).select?.()`);
      await send('Input.insertText', { text });
    },
    async key(key, code, vk) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text: key.length === 1 ? key : key === 'Enter' ? '\r' : undefined });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
    },
    async shot(name) {
      const s = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(s.result.data, 'base64'));
    },
    /** Screen point of (fx, fy) (0..1 of the video frame) in the tile for `seat` ('host' | 'guest'). */
    async tilePoint(seat, fx, fy) {
      return evalv(`(() => { const v = document.querySelector('.tile.${seat} video'); if (!v || !v.videoWidth) return null; const r = v.getBoundingClientRect(); const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight); const ox = r.left + (r.width - v.videoWidth * s) / 2, oy = r.top + (r.height - v.videoHeight * s) / 2; return { x: ox + v.videoWidth * ${fx} * s, y: oy + v.videoHeight * ${fy} * s }; })()`);
    },
    close: () => ws.close(),
  };
  return w;
}

const text = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '')`;

try {
  const [a, b, c] = [await connect(9401), await connect(9402), await connect(9403)];
  // MP_DETECT=border|classic: how the windows find a clicked card (Settings → Card finding).
  if (process.env.MP_DETECT) {
    for (const w of [a, b, c]) {
      await w.waitFor(`!!document.querySelector('.lobby')`);
      await w.eval(`(() => { const k = 'archived-historia.settings'; const s = JSON.parse(localStorage.getItem(k) || '{}'); s.detection = ${JSON.stringify(process.env.MP_DETECT)}; localStorage.setItem(k, JSON.stringify(s)); })()`);
    }
  }
  check(await a.waitFor(`!!document.querySelector('.lobby')`) && (await b.waitFor(`!!document.querySelector('.lobby')`)), 'both windows open on the multiplayer lobby');

  // A creates a public room.
  const ROOM_NAME = "Alice's test table";
  await a.eval(`(() => { const i = document.querySelector('.lobby-field input'); i.select(); })()`);
  await a.type('.lobby-field input', 'Alice');
  await a.click('.visibility button:first-child');
  await a.type('.room-name-input', ROOM_NAME);
  await a.click('.create-btn');
  check(await a.waitFor(`/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(${text('.banner-code')})`), 'A created a room and shows a code');
  check(await a.waitFor(`${text('.banner-public strong')} === ${JSON.stringify(ROOM_NAME)}`), 'A is told the room is listed under its name');
  const code = await a.eval(text('.banner-code'));
  await a.shot('1-waiting-for-opponent');
  await a.click('.status-banner .copy-code');
  check(await a.waitFor(`document.querySelector('.status-banner .copy-code')?.innerText.includes('Copied')`), 'Copy code button copies the code');
  if (process.platform === 'win32') {
    const clip = execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { encoding: 'utf8' }).trim();
    check(clip === code, `the clipboard holds the room code ("${clip}")`);
  }

  // B finds the room in the lobby list and joins it from there.
  await b.eval(`(() => { const i = document.querySelector('.lobby-field input'); i.select(); })()`);
  await b.type('.lobby-field input', 'Bob');
  const listed = `[...document.querySelectorAll('.room-row')].some((r) => r.querySelector('.room-row-name')?.innerText === ${JSON.stringify(ROOM_NAME)} && r.querySelector('.room-row-meta')?.innerText.startsWith('Alice'))`;
  check(await b.waitFor(listed), "B sees Alice's public room in the lobby list");
  await b.shot('1-lobby-list');
  await b.eval(`[...document.querySelectorAll('.room-row')].find((r) => r.querySelector('.room-row-name')?.innerText === ${JSON.stringify(ROOM_NAME)}).querySelector('button.primary').click()`);

  const connected = `!document.querySelector('.status-banner') && !!document.querySelector('.match')`;
  check((await a.waitFor(connected, 30000)) && (await b.waitFor(connected, 30000)), 'both reached "connected" (direct WebRTC link up)');
  check(await a.waitFor(`document.querySelector('.tile.guest .tile-name')?.innerText === 'Bob'`), "A sees Bob's name on his table");
  check(await b.waitFor(`document.querySelector('.tile.host .tile-name')?.innerText === 'Alice'`), "B sees Alice's name on her table");
  check(await a.waitFor(`(() => { const v = document.querySelector('.tile.guest video'); return !!v && v.videoWidth > 0 && !v.paused; })()`), "A receives B's camera video");
  check(await b.waitFor(`(() => { const v = document.querySelector('.tile.host video'); return !!v && v.videoWidth > 0 && !v.paused; })()`), "B receives A's camera video");

  // Voice: each side receives the other's (test) microphone.
  // A remote track is 'muted' until audio packets actually arrive. (Dev builds can also count bytes.)
  const audioIn = `(async () => { const t = document.querySelector('audio')?.srcObject?.getAudioTracks()[0]; if (!t || t.muted || t.readyState !== 'live') return false; const pc = window.__ahPeer?.pc; if (!pc) return true; let bytes = 0; (await pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') bytes += r.bytesReceived; }); return bytes > 2000; })()`;
  check(await a.waitFor(audioIn), "A receives B's voice (audio arriving)");
  check(await b.waitFor(audioIn), "B receives A's voice (audio arriving)");
  check(await a.eval(`(() => { const el = document.querySelector('audio'); return !!el && !!el.srcObject && el.srcObject.getAudioTracks().length > 0 && !el.paused; })()`), "B's voice is playing in A's window");
  await a.key('m', 'KeyM', 77);
  check(await b.waitFor(`!!document.querySelector('.tile.host .tile-muted')`), 'A mutes (M) and B sees the muted icon on her table');
  await a.key('m', 'KeyM', 77);
  check(await b.waitFor(`!document.querySelector('.tile.host .tile-muted')`), 'A unmutes and the icon goes away');

  // The Room menu shows the code, not the safety words; those are in settings.
  await a.click('.room-btn');
  check(await a.waitFor(`!!document.querySelector('.room-pop') && !document.querySelector('.room-pop .safety-words') && document.querySelector('.room-pop .room-code')?.innerText === ${JSON.stringify(code)}`), 'Room menu shows the code without safety words');
  await a.shot('2-room-menu');
  await a.click('.room-btn');
  // Safety words match on both sides (settings).
  await a.key('h', 'KeyH', 72);
  await b.key('h', 'KeyH', 72);
  await a.waitFor(`!!document.querySelector('.safety-words')`);
  await b.waitFor(`!!document.querySelector('.safety-words')`);
  const [wa, wb] = [await a.eval(text('.safety-words')), await b.eval(text('.safety-words'))];
  check(!!wa && wa === wb, `safety words match ("${wa}")`);
  await a.shot('2-settings-safety');
  await a.key('h', 'KeyH', 72);
  await b.key('h', 'KeyH', 72);
  check(await a.waitFor(`!document.querySelector('.settings')`), 'settings close again');
  check(await a.eval(`[...document.querySelectorAll('.rail-btn span')].map(e => e.innerText).slice(0, 2).join('|') === 'Player 1|Player 2' && document.querySelector('.tile.host .tile-seat')?.innerText === 'Player 1'`), 'seats are labelled "Player 1" / "Player 2"');

  // Dice: B rolls a D20, A picks 1..50; both logs show the same results.
  await b.click('.dice-btn');
  check(await b.waitFor(`document.querySelectorAll('.dice-die').length === 6`), 'dice menu opens with D4, D6, D8, D10, D12, D20');
  await b.shot('2-dice-menu');
  await b.eval(`[...document.querySelectorAll('.dice-die')].find(x => x.innerText === 'D20').click()`);
  const rollLine = `(() => { const l = [...document.querySelectorAll('.chat-line.roll')].pop(); return l ? l.querySelector('.roll-text').innerText.replace(/^\\S+ /, '') + '=' + l.querySelector('.roll-result').innerText : ''; })()`;
  check(await a.waitFor(`${rollLine}.startsWith('rolled a D20=')`), "B's D20 roll shows in A's chat");
  const [ra, rb] = [await a.eval(rollLine), await b.eval(rollLine)];
  const d20 = Number(ra.split('=')[1]);
  check(ra === rb && d20 >= 1 && d20 <= 20, `both see the same D20 result (${d20})`);
  await a.click('.dice-btn');
  await a.eval(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; for (const [sel, v] of [['.rng-count', '3'], ['.rng-max', '50']]) { const i = document.querySelector(sel); set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
  await sleep(100);
  await a.click('.dice-pick');
  await sleep(300);
  await a.shot('2-after-pick');
  check(await b.waitFor(`${rollLine}.startsWith('picked 3 numbers from 1 to 50=')`), "A's 3 numbers from 1 to 50 show in B's chat");
  const picked = (await b.eval(rollLine)).split('=')[1].split(', ').map(Number);
  check(picked.length === 3 && new Set(picked).size === 3 && picked.every((v) => v >= 1 && v <= 50) && (await a.eval(rollLine)) === (await b.eval(rollLine)), `both see the same 3 different numbers (${picked.join(', ')})`);

  // Chat both ways.
  await b.type('.chat-form input', 'hello from Bob');
  await b.key('Enter', 'Enter', 13);
  check(await a.waitFor(`[...document.querySelectorAll('.chat-text')].some(e => e.innerText === 'hello from Bob')`), 'chat from B arrives at A');
  await a.type('.chat-form input', 'hi Bob, gl hf');
  await a.key('Enter', 'Enter', 13);
  check(await b.waitFor(`[...document.querySelectorAll('.chat-text')].some(e => e.innerText === 'hi Bob, gl hf')`), 'chat from A arrives at B');

  // A (host) starts; A goes first.
  await a.click('.turn-bar button');
  check(await b.waitFor(`${text('.turn-who')} === "Alice's turn"`), 'B sees "Alice\'s turn" after A starts the game');

  // Pointing: A right-clicks a spot on B's table; both see the marker there.
  await a.key('3', 'Digit3', 51);
  await sleep(400);
  const spot = await a.tilePoint('guest', 0.5, 0.5);
  await a.mouse(spot.x, spot.y, 'right');
  check(await b.waitFor(`[...document.querySelectorAll('.tile.guest .ping .ping-label')].some((t) => t.textContent === 'Alice')`, 5000), "A right-clicks B's table and B sees Alice's marker on his own table");
  check(await a.eval(`[...document.querySelectorAll('.tile.guest .ping .ping-label')].some((t) => t.textContent === 'You')`), 'A sees the marker too ("You")');
  const pingPos = (who) => `(() => { const g = document.querySelector('.tile.guest .ping'); const r = document.querySelector('.tile.guest .stage').getBoundingClientRect(); const m = g?.getAttribute('transform')?.match(/translate\\(([\\d.]+) ([\\d.]+)\\)/); return m ? [Number(m[1]) / r.width, Number(m[2]) / r.height] : null; })()`;
  const [pa, pb] = [await a.eval(pingPos()), await b.eval(pingPos())];
  check(!!pa && !!pb && Math.abs(pa[0] - pb[0]) < 0.03 && Math.abs(pa[1] - pb[1]) < 0.03, `the marker is at the same spot on both screens (${JSON.stringify(pa)} vs ${JSON.stringify(pb)})`);
  await b.shot('3-pointing');
  const ownSpot = await b.tilePoint('host', 0.3, 0.6);
  await sleep(300);
  await b.mouse(ownSpot.x, ownSpot.y, 'right');
  check(await a.waitFor(`[...document.querySelectorAll('.tile.host .ping.p2 .ping-label')].some((t) => t.textContent === 'Bob')`, 5000), "B points at A's table and A sees Bob's (red) marker");
  check(await a.waitFor(`!document.querySelector('.tile .ping')`, 6000), 'markers fade away after a few seconds');

  // A clicks a card on B's table: the request must be answered by B's app.
  await b.eval(`(() => { const o = RTCDataChannel.prototype.send; window.__sent = []; RTCDataChannel.prototype.send = function (d) { try { window.__sent.push(JSON.parse(d).t); } catch {} return o.call(this, d); }; })()`);
  await a.waitFor(`!document.querySelector('.search-open:disabled')`, 30000);
  await b.waitFor(`!document.querySelector('.search-open:disabled')`, 30000);
  await a.key('3', 'Digit3', 51);
  await sleep(500);
  const pt = await a.tilePoint('guest', 1 / 6, 0.38);
  await a.mouse(pt.x, pt.y);
  check(await a.waitFor(`${text('.card-view h2')} === 'Tonoris, Lone Mercenary'`, 15000), `A identified the card on B's table (got "${await a.eval(text('.card-view h2'))}")`);
  check(await b.eval(`window.__sent.includes('scanRes')`), "B's app answered the scan from its own camera");
  await a.shot('3-scanned-opponent-card');

  // A scans a card on their own table too.
  const own = await a.tilePoint('host', 0.25, 0.38);
  await a.mouse(own.x, own.y);
  check(await a.waitFor(`${text('.card-view h2')} === 'Spirit of Fire'`, 15000), 'A identified a card on their own table');
  console.log(`      (${await a.eval(text('.scan-info'))})`);
  if (process.env.MP_DETECT === 'border') check(await a.eval(`${text('.scan-info')}.startsWith('Found by Border search')`), 'A found it with the border search');

  // Damage and champion sync.
  for (let i = 0; i < 3; i++) await a.key('p', 'KeyP', 80);
  check(await b.waitFor(`document.querySelector('.life-player.right .life-value')?.innerText === '3'`), 'damage A gave P2 shows on B');
  await b.click('.life-player.right .life-who');
  await b.waitFor(`!!document.querySelector('.champion-picker input')`);
  await b.type('.champion-picker input', 'lorraine crux');
  await sleep(400);
  await b.key('Enter', 'Enter', 13);
  check(await a.waitFor(`${text('.life-player.right .life-champion')}.includes('Lorraine, Crux Knight') && ${text('.life-player.right .life-of')}.includes('28')`), "B's champion pick (and 28 life) shows on A");

  // ---- A spectator (Carol) finds the game in the lobby and watches ----
  await c.waitFor(`!!document.querySelector('.lobby')`);
  await c.eval(`(() => { const i = document.querySelector('.lobby-field input'); i.select(); })()`);
  await c.type('.lobby-field input', 'Carol');
  const playing = `[...document.querySelectorAll('.room-row')].find((r) => r.querySelector('.room-row-name')?.innerText === ${JSON.stringify(ROOM_NAME)})`;
  check(await c.waitFor(`(() => { const r = ${playing}; return !!r && r.innerText.includes('Alice vs Bob') && !!r.querySelector('.watch-btn') && !r.querySelector('button.primary'); })()`), 'C sees the game listed as in progress ("Alice vs Bob") with only a Watch button');
  await c.shot('5-lobby-watch');
  await c.eval(`${playing}.querySelector('.watch-btn').click()`);
  check(await c.waitFor(`!!document.querySelector('.match.spectating')`), 'C opens the spectator view');
  const playingVideo = (seat) => `(() => { const v = document.querySelector('.tile.${seat} video'); return !!v && v.videoWidth > 0 && !v.paused; })()`;
  check((await c.waitFor(playingVideo('host'), 30000)) && (await c.waitFor(playingVideo('guest'), 30000)), "C receives both players' cameras");
  check(await c.waitFor(`document.querySelector('.tile.host .tile-name')?.innerText === 'Alice' && document.querySelector('.tile.guest .tile-name')?.innerText === 'Bob'`), "C sees both players' names");
  check(
    await c.waitFor(`document.querySelector('.life-player.right .life-value')?.innerText === '3' && ${text('.life-player.right .life-champion')}.includes('Lorraine') && ${text('.turn-who')} === "Alice's turn"`),
    'C gets the game as it stands (damage, champion, turn)',
  );
  check(await c.waitFor(`[...document.querySelectorAll('.chat-text')].some((e) => e.innerText === 'hello from Bob')`), 'C gets the recent chat');
  check(
    await c.waitFor(`[...document.querySelectorAll('audio')].filter((a) => { const t = a.srcObject?.getAudioTracks()[0]; return t && !t.muted && t.readyState === 'live'; }).length === 2`),
    'C hears both players',
  );
  const told = `[...document.querySelectorAll('.chat-line.system')].some((e) => e.innerText === 'Carol is watching.')`;
  check((await a.waitFor(told)) && (await b.waitFor(told)), 'both players are told "Carol is watching."');
  check(await a.waitFor(`${text('.watch-count')}.includes('1 watching')`), 'A sees "1 watching"');
  check(
    await c.eval(`!document.querySelector('.dice-btn') && !document.querySelector('.end-turn') && !document.querySelector('.turn-bar button') && !document.querySelector('.rail-btn[title*="icrophone"]')`),
    "C has no dice, turn, mic or camera controls",
  );

  await c.type('.chat-form input', 'gl both');
  await c.key('Enter', 'Enter', 13);
  const specLine = `[...document.querySelectorAll('.chat-line.spectator')].some((l) => l.innerText.includes('Carol') && l.innerText.includes('gl both'))`;
  check((await a.waitFor(specLine)) && (await b.waitFor(specLine)), "C's chat reaches both players, marked as a spectator");
  await b.type('.chat-form input', 'thanks Carol');
  await b.key('Enter', 'Enter', 13);
  check(await c.waitFor(`[...document.querySelectorAll('.chat-text')].some((e) => e.innerText === 'thanks Carol')`), "B's chat reaches C");

  await a.key('q', 'KeyQ', 81);
  check(await c.waitFor(`document.querySelector('.life-player.left .life-value')?.innerText === '1'`), 'damage on Alice shows on C straight away');
  const bTable = await a.tilePoint('guest', 0.7, 0.5);
  await sleep(300);
  await a.mouse(bTable.x, bTable.y, 'right');
  check(await c.waitFor(`[...document.querySelectorAll('.tile.guest .ping .ping-label')].some((t) => t.textContent === 'Alice')`, 5000), "C sees Alice's pointer on Bob's table");

  await c.key('3', 'Digit3', 51);
  await c.waitFor(`!document.querySelector('.search-open:disabled')`, 30000);
  await sleep(500);
  const cPt = await c.tilePoint('guest', 1 / 6, 0.38);
  await c.mouse(cPt.x, cPt.y);
  check(await c.waitFor(`${text('.card-view h2')} === 'Tonoris, Lone Mercenary'`, 15000), `C identified a card on Bob's table (got "${await c.eval(text('.card-view h2'))}")`);
  check(await c.eval(`!document.querySelector('.set-champion')`), "C can't set champions");
  await c.shot('6-spectator-view');
  await a.shot('6-player-with-spectator');

  await c.click('.rail-btn.leave');
  const gone = `[...document.querySelectorAll('.chat-line.system')].some((e) => e.innerText === 'Carol stopped watching.')`;
  check((await a.waitFor(gone)) && (await b.waitFor(gone)), 'both players see "Carol stopped watching." when she leaves');
  check(await a.waitFor(`!document.querySelector('.watch-count')`), 'the watcher count goes away');
  await a.key('a', 'KeyA', 65); // undo the test damage

  // End turn: A → B; "turn" view follows.
  await a.key('4', 'Digit4', 52);
  check(await a.waitFor(`!!document.querySelector('.tile.host.big')`), 'turn view focuses Alice (her turn)');
  await a.key('e', 'KeyE', 69);
  check(await b.waitFor(`${text('.turn-who')} === 'Your turn'`), 'B sees "Your turn" after A ends the turn');
  check(await a.waitFor(`!!document.querySelector('.tile.guest.big')`), "turn view on A switches to Bob's table");
  await a.shot('4-view-turn');
  await a.key('1', 'Digit1', 49);
  await sleep(300);
  check(await a.eval(`!!document.querySelector('.tile.host.big') && !!document.querySelector('.tile.guest.pip')`), 'focus P1: Alice big, Bob picture-in-picture');
  await a.shot('5-view-p1');
  await a.key('2', 'Digit2', 50);
  await sleep(300);
  check(await a.eval(`!!document.querySelector('.tile.guest.big') && !!document.querySelector('.tile.host.pip')`), 'focus P2: Bob big, Alice picture-in-picture');
  await a.shot('6-view-p2');
  await a.key('3', 'Digit3', 51);
  await sleep(300);
  check(await a.eval(`(() => { const [h, g] = ['.tile.host.half', '.tile.guest.half'].map((q) => document.querySelector(q)?.getBoundingClientRect()); return !!h && !!g && Math.abs(h.height - g.height) < 2 && Math.abs(h.left - g.left) < 2 && g.top >= h.bottom; })()`), 'both: two equal tables, Player 1 on top, Player 2 below');
  await a.shot('7-view-both');
  await b.shot('8-player2-view');

  // B leaves and comes back with the same code; the game carries on from the host's copy.
  await b.click('.rail-btn.leave');
  check(await b.waitFor(`!!document.querySelector('.lobby') && document.querySelector('.code-input')?.value === ${JSON.stringify(code)}`), 'B is back in the lobby with the code filled in');
  check(await b.waitFor(listed), "Alice's room is listed again while she waits");
  check(await a.waitFor(`document.querySelector('.status-banner.peer-left')?.innerText.includes('Bob left')`), 'A sees that Bob left');
  await b.click('.code-row button.primary');
  check((await a.waitFor(connected, 30000)) && (await b.waitFor(connected, 30000)), 'B rejoined and both are connected again');
  check(await b.waitFor(`document.querySelector('.life-player.right .life-value')?.innerText === '3' && ${text('.turn-who')} === 'Your turn'`), 'B got the game back (damage 3, still his turn)');
  check(await a.waitFor(`[...document.querySelectorAll('.chat-line.system')].some(e => e.innerText === 'Bob is back.')`), 'A sees "Bob is back."');

  // B's app "crashes" (page reload, no goodbye) and joins again by typing the code.
  await b.eval('location.reload()');
  await sleep(1500);
  check(await b.waitFor(`!!document.querySelector('.lobby')`), "B's reloaded app opens on the lobby");
  check(await b.eval(`document.querySelector('.lobby-field input')?.value === 'Bob'`), 'B\'s name was remembered');
  await b.type('.code-input', code);
  await b.click('.code-row button.primary');
  check((await a.waitFor(connected, 45000)) && (await b.waitFor(connected, 45000)), 'after a crash, B rejoins and both connect again');
  check(await b.waitFor(`document.querySelector('.life-player.right .life-value')?.innerText === '3'`), 'B gets the game state back from A after the crash');
  await a.type('.chat-form input', 'welcome back');
  await a.key('Enter', 'Enter', 13);
  check(await b.waitFor(`[...document.querySelectorAll('.chat-text')].some(e => e.innerText === 'welcome back')`), 'chat works again after the crash');

  const errs = [...a.errors, ...b.errors, ...c.errors];
  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  a.close();
  b.close();
  c.close();
} catch (err) {
  console.error(err);
  failures++;
} finally {
  // Close both windows (this also stops the relay and Vite).
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill();
  console.log(`\nScreenshots: ${shots}`);
  console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
  setTimeout(() => process.exit(failures ? 1 : 0), 1500);
}
