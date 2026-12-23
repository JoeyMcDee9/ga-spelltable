// npm run test:tabletop [-- <screenshot folder>]      (MP_BUILT=1 tests the built app in dist/)
// End-to-end check of the virtual tabletop in a match. Starts `app:mp-test --debug --spectator`
// and drives the windows: Player 1 plays on the virtual tabletop (in place of a camera),
// Player 2 on the fake camera table. Checks that Player 2 receives the tabletop as video,
// identifies a face-up card on it, can't identify a face-down one, and that pointing works.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connectWindow } from './e2e-window.mjs';

const shots = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ah-tt-'));
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failures++;
};

const DECK = `# Material Deck
1 Spirit of Fire
1 Polkhawk, Boisterous Riot

# Main Deck
4 Slime Eruption
4 Scorched Conquest
4 Flamewreath Call
4 Shatter the Brittle
4 Forging Heat

# Sideboard
2 Forging Heat
`;

const child = spawn(process.execPath, ['scripts/mp-test.mjs', '--debug', '--spectator', ...(process.env.MP_BUILT ? ['--built'] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (d) => process.env.VERBOSE && process.stdout.write(d));
child.stderr.on('data', (d) => process.env.VERBOSE && process.stderr.write(d));

const text = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '')`;
/** Centre of an element (screen pixels). */
const centre = (sel) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`;
/** A's board (in A's window): screen point of board units (x, y). */
const boardPoint = (x, y) => `(() => { const r = document.querySelector('.tt-board').getBoundingClientRect(); const k = r.width / 1600; return { x: r.left + ${x} * k, y: r.top + ${y} * k }; })()`;

// The test windows keep their settings between runs: Player 1 goes back to its camera at the end.
const RESTORE = `(() => { for (const k of ['archived-historia.decks', 'archived-historia.table', 'archived-historia.sleeve', 'archived-historia.camera.source']) localStorage.removeItem(k); })()`;
let a, b, c;
try {
  [a, b, c] = [await connectWindow(9401, shots), await connectWindow(9402, shots), await connectWindow(9403, shots)];
  check((await a.waitFor(`!!document.querySelector('.lobby')`)) && (await b.waitFor(`!!document.querySelector('.lobby')`)), 'both windows open on the lobby');

  // A chooses the virtual tabletop as its camera (what the camera menu saves), from a fresh table.
  await a.eval(`(() => { for (const k of ['archived-historia.decks', 'archived-historia.table', 'archived-historia.sleeve']) localStorage.removeItem(k); localStorage.setItem('archived-historia.camera.source', 'tabletop'); localStorage.setItem('archived-historia.mp.display', 'both'); location.reload(); })()`);
  await sleep(1500);
  check(await a.waitFor(`!!document.querySelector('.lobby')`), "A's app reopens on the lobby");

  // A creates a private room; B joins with the code.
  await a.eval(`document.querySelector('.lobby-field input').select()`);
  await a.type('.lobby-field input', 'Alice');
  await a.click('.create-btn');
  check(await a.waitFor(`/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(${text('.banner-code')})`), 'A created a room');
  const code = await a.eval(text('.banner-code'));
  await b.eval(`document.querySelector('.lobby-field input').select()`);
  await b.type('.lobby-field input', 'Bob');
  await b.type('.code-input', code);
  await b.click('.code-row button.primary');
  const connected = `!document.querySelector('.status-banner') && !!document.querySelector('.match')`;
  check((await a.waitFor(connected, 30000)) && (await b.waitFor(connected, 30000)), 'both connected');

  check(await a.waitFor(`!!document.querySelector('.tile.host .tabletop')`), "A's own tile is the tabletop, not a video");
  // In a match, the camera menu offers the tabletop (ticked) beside the cameras.
  await a.click('.camera-menu button');
  check(
    await a.waitFor(`[...document.querySelectorAll('.camera-list button')].some((b) => b.innerText.includes('Virtual tabletop') && b.getAttribute('aria-checked') === 'true')`),
    "A's camera menu in the match lists Virtual tabletop, ticked",
  );
  await a.click('.camera-menu button');
  check(
    await b.waitFor(`(() => { const v = document.querySelector('.tile.host video'); return !!v && v.videoWidth >= 640 && Math.abs(v.videoWidth / v.videoHeight - 16 / 9) < 0.02 && !v.paused; })()`, 20000),
    "B receives A's tabletop as a 16:9 video",
  );
  check(await a.waitFor(`(() => { const v = document.querySelector('.tile.guest video'); return !!v && v.videoWidth > 0; })()`), "A still receives B's camera");
  console.log(`      (B gets the tabletop at ${await b.eval(`(() => { const v = document.querySelector('.tile.host video'); return v.videoWidth + ' × ' + v.videoHeight; })()`)})`);

  // A imports a deck and starts a game: the champion is out, nothing drawn.
  await a.waitFor(`!!document.querySelector('.tt-empty button')`, 30000);
  await a.click('.tt-empty button');
  await a.eval(`(() => { const t = document.querySelector('.tt-decks textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(DECK)}); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await a.click('.tt-import');
  // The deck check: deck on top, sideboard below. A moves one Forging Heat into the main deck.
  check(await a.waitFor(`!!document.querySelector('.tt-setup') && /Sideboard · 2/.test(${text('.tt-setup-row.side')}) && /Main deck · 20/.test(${text('.tt-setup-row.main')})`), 'importing opens the deck check, with the sideboard below');
  check(await a.eval(`document.querySelectorAll('.tt-field').length === 0`), 'nothing is on the table before the game starts');
  await a.click('.tt-setup-row.side .tt-setup-card');
  check(await a.waitFor(`/Main deck · 21/.test(${text('.tt-setup-row.main')}) && /Sideboard · 1/.test(${text('.tt-setup-row.side')})`), 'a click moves a sideboard card into the main deck');
  check(await a.waitFor(`[...document.querySelectorAll('.tt-setup-card img')].every((i) => i.complete && i.naturalWidth > 0)`, 15000), 'the deck check shows the card pictures');
  await a.shot('tt-0-deck-check');
  await a.click('.tt-setup-start');
  check(await a.waitFor(`JSON.parse(localStorage.getItem('archived-historia.table')).side.main.length === 21`, 5000), 'the game starts with the changed deck');
  check(await a.eval(`JSON.parse(localStorage.getItem('archived-historia.decks'))[0].side[0].qty === 1`), 'the deck remembers the swap');
  check(await a.waitFor(`document.querySelectorAll('.tt-field').length === 1 && document.querySelectorAll('.tt-hand-card').length === 0`), 'A starts a game: champion on the field, empty hand');
  check(await a.waitFor(`JSON.parse(localStorage.getItem('archived-historia.table')).side.field[0]?.faceDown === true`, 5000), 'the champion starts face down');

  // 7 draws seven, and doesn't switch A's view (1–4 pick views in a match).
  await a.key('7', 'Digit7', 55);
  await a.key('2', 'Digit2', 50);
  check(await a.waitFor(`document.querySelectorAll('.tt-hand-card').length === 9`), 'keys 7 then 2 draw nine cards');
  check(await a.eval(`localStorage.getItem('archived-historia.mp.display') === 'both'`), "the number keys didn't change A's view");

  // A plays one card face up and one face down. (The hand slides into place after a draw.)
  await sleep(600);
  const champion = (await a.eval(`JSON.parse(localStorage.getItem('archived-historia.table')).side.field[0].id`));
  let from = await a.eval(centre('.tt-hand-card'));
  let to = await a.eval(boardPoint(450, 300));
  await a.drag(from.x, from.y, to.x, to.y);
  await sleep(400);
  from = await a.eval(centre('.tt-hand-card'));
  await a.hover(from.x, from.y);
  await a.key('f', 'KeyF', 70);
  to = await a.eval(boardPoint(1100, 300));
  await a.drag(from.x, from.y, to.x, to.y);
  await sleep(500);
  const side = await a.eval(`JSON.parse(localStorage.getItem('archived-historia.table')).side`);
  const up = side.field.find((x) => !x.faceDown && x.id !== champion);
  const down = side.field.find((x) => x.faceDown && x.id !== champion);
  check(!!up && !!down && side.hand.length === 7, 'A has a face-up and a face-down card on the field');
  const nameOf = (card) => a.eval(`(async () => (await (await fetch('index/cards-v1.json')).json()).entries.find((e) => e.e === ${JSON.stringify(card.edition)}).n)()`);
  const upName = await nameOf(up);
  const downName = await nameOf(down);
  await a.shot('tt-1-alice-tabletop');

  // B clicks the face-up card on A's video: A's app answers from its game state.
  await a.eval(`(() => { const o = RTCDataChannel.prototype.send; window.__sent = []; RTCDataChannel.prototype.send = function (d) { try { window.__sent.push(JSON.parse(d).t); } catch {} return o.call(this, d); }; })()`);
  await b.waitFor(`!document.querySelector('.search-open:disabled')`, 30000);
  await sleep(600); // a few frames of the new picture
  let pt = await b.tilePoint('host', (up.x + 60) / 1600, (up.y + 84) / 900);
  await b.mouse(pt.x, pt.y);
  check(await b.waitFor(`${text('.card-view h2')} === ${JSON.stringify(upName)}`, 10000), `B identifies A's face-up card ("${upName}")`);
  check(await a.eval(`window.__sent.includes('scanRes')`), "A's app answered B's click");
  await b.shot('tt-2-bob-sees-tabletop');

  // The face-down card, and A's hand: B is told there's no card, never its name.
  pt = await b.tilePoint('host', (down.x + 60) / 1600, (down.y + 84) / 900);
  await b.mouse(pt.x, pt.y);
  await sleep(1500);
  check((await b.eval(text('.card-view h2'))) === upName, `B can't identify the face-down card (still shows "${await b.eval(text('.card-view h2'))}")`);
  pt = await b.tilePoint('host', 0.5, 850 / 900);
  await b.mouse(pt.x, pt.y);
  await sleep(1500);
  check(
    !(await b.eval(`document.body.innerText.includes(${JSON.stringify(downName)})`)) || downName === upName,
    `the face-down card's name ("${downName}") never shows on B's screen`,
  );

  // A puts two buff counters on the face-up card and reveals the last card in hand: B can click that card on A's video and see it.
  const upAt = await a.eval(boardPoint(up.x + 60, up.y + 84));
  await a.hover(upAt.x, upAt.y);
  await a.key('b', 'KeyB', 66);
  await a.key('b', 'KeyB', 66);
  const last = await a.eval(`(() => { const l = document.querySelectorAll('.tt-hand-card'); const r = l[l.length - 1].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await a.hover(last.x, last.y);
  await a.key('v', 'KeyV', 86);
  await sleep(500);
  const side2 = await a.eval(`JSON.parse(localStorage.getItem('archived-historia.table')).side`);
  check(side2.field.find((x) => x.id === up.id)?.counters?.find((c) => c.kind === 'buff')?.n === 2, 'the B key puts buff counters on the card under the pointer');
  const shown = side2.hand.filter((x) => x.revealed);
  check(shown.length === 1 && shown[0].id === side2.hand[side2.hand.length - 1].id, 'V reveals the card in hand under the pointer');
  const shownName = await nameOf(shown[0]);
  // The last of seven hand cards in the streamed picture (as tableCanvas streamHandSlot lays them out).
  const n = side2.hand.length;
  const hw = 84 * 120 / 168, step = Math.min(hw + 6, (1340 - hw) / (n - 1)), left = 130 + (1340 - (hw + step * (n - 1))) / 2;
  await sleep(600);
  pt = await b.tilePoint('host', (left + step * (n - 1) + hw / 2) / 1600, 850 / 900);
  await b.mouse(pt.x, pt.y);
  check(await b.waitFor(`${text('.card-view h2')} === ${JSON.stringify(shownName)}`, 10000), `B identifies A's revealed hand card ("${shownName}")`);
  await b.shot('tt-2b-bob-sees-counters-and-reveal');

  // Ctrl+Z undoes the reveal.
  await a.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await sleep(500);
  check(!(await a.eval(`JSON.parse(localStorage.getItem('archived-historia.table')).side.hand.some((x) => x.revealed)`)), 'Ctrl+Z undoes the reveal');

  // Pointing both ways.
  pt = await b.tilePoint('host', 0.5, 0.4);
  await b.mouse(pt.x, pt.y, 'right');
  check(await a.waitFor(`[...document.querySelectorAll('.tabletop .ping .ping-label')].some((t) => t.textContent === 'Bob')`, 5000), "B points at A's tabletop and A sees Bob's marker on it");
  await a.shot('tt-3-alice-sees-marker');
  const own = await a.eval(boardPoint(800, 200));
  await a.mouse(own.x, own.y, 'right');
  check(await b.waitFor(`[...document.querySelectorAll('.tile.host .ping .ping-label')].some((t) => t.textContent === 'Alice')`, 5000), "A points on her own tabletop and B sees it");

  // No Zoom button (the large picture is always on); the phase diagram is on the board.
  check(await a.eval(`![...document.querySelectorAll('.tt-toolbar button')].some((b) => b.textContent.trim() === 'Zoom') && /Turn Phases/.test(${text('.tt-phases')}) && /5b\. Combat/.test(${text('.tt-phases')})`), 'no Zoom button, and the turn phases are on the board');

  // Selecting several field cards: a box drawn on the bare field, then dragging one moves them all.
  const field0 = await a.eval(`JSON.parse(localStorage.getItem('archived-historia.table')).side.field`);
  let p0 = await a.eval(boardPoint(200, 220));
  let p1 = await a.eval(boardPoint(1350, 540));
  await a.drag(p0.x, p0.y, p1.x, p1.y);
  check(await a.waitFor(`document.querySelectorAll('.tt-field.selected').length === ${field0.length}`), `a box on the field selects its ${field0.length} cards`);
  await a.shot('tt-6-selection');
  const grabbed = field0.find((x) => x.id === champion);
  p0 = await a.eval(boardPoint(grabbed.x + 60, grabbed.y + 84));
  p1 = await a.eval(boardPoint(grabbed.x + 60, grabbed.y + 84 - 100));
  await a.drag(p0.x, p0.y, p1.x, p1.y);
  check(
    await a.waitFor(`(() => { const f = JSON.parse(localStorage.getItem('archived-historia.table')).side.field; const was = ${JSON.stringify(field0)}; return f.length === was.length && was.every((w) => { const n = f.find((x) => x.id === w.id); return n && Math.abs(n.x - w.x) < 3 && Math.abs(n.y - (w.y - 100)) < 4; }); })()`, 5000),
    'dragging one selected card moves the whole selection',
  );
  // Ctrl+click takes a card out of the selection (and puts it back); Escape ends it.
  const upNow = await a.eval(centre(`[data-card="${up.id}"]`));
  await a.mouse(upNow.x, upNow.y, 'left', 2);
  check(await a.waitFor(`document.querySelectorAll('.tt-field.selected').length === ${field0.length - 1} && !document.querySelector('[data-card="${up.id}"]').classList.contains('selected')`), 'Ctrl+click deselects a selected card');
  await a.mouse(upNow.x, upNow.y, 'left', 2);
  check(await a.waitFor(`document.querySelector('[data-card="${up.id}"]').classList.contains('selected')`), 'Ctrl+click selects it again');
  await a.key('Escape', 'Escape', 27);
  check(await a.waitFor(`!document.querySelector('.tt-field.selected')`), 'Escape clears the selection');

  // Recollect: two hand cards into memory, then the button on the memory box puts them back.
  const handBefore = await a.eval(`document.querySelectorAll('.tt-hand-card').length`);
  for (let i = 0; i < 2; i++) {
    const h = await a.eval(centre('.tt-hand-card'));
    const m = await a.eval(boardPoint(800, 690));
    await a.drag(h.x, h.y, m.x, m.y);
    await sleep(300);
  }
  check(await a.waitFor(`JSON.parse(localStorage.getItem('archived-historia.table')).side.memory.length === 2 && !!document.querySelector('.tt-recollect')`, 5000), 'A puts two cards in memory, and Recollect appears');
  await a.click('.tt-recollect');
  check(
    await a.waitFor(`(() => { const s = JSON.parse(localStorage.getItem('archived-historia.table')).side; return s.memory.length === 0 && s.hand.length === ${handBefore}; })() && !document.querySelector('.tt-recollect')`, 5000),
    'Recollect puts every memory card back in the hand',
  );

  // B looks through A's graveyard: A puts two hand cards there; B clicks the pile on A's video.
  for (let i = 0; i < 2; i++) {
    const h = await a.eval(centre('.tt-hand-card'));
    const g = await a.eval(boardPoint(90, 405));
    await a.drag(h.x, h.y, g.x, g.y);
    await sleep(300);
  }
  check(await a.waitFor(`JSON.parse(localStorage.getItem('archived-historia.table')).side.graveyard.length === 2`, 5000), 'A puts two cards in her graveyard');
  await sleep(800); // a few frames of the new picture
  pt = await b.tilePoint('host', 90 / 1600, 405 / 900);
  await b.mouse(pt.x, pt.y);
  check(await b.waitFor(`/Graveyard · 2 cards/.test(${text('.pile-list .label')}) && document.querySelectorAll('.pile-grid button img').length === 2`, 10000), "B clicks A's graveyard and sees both cards in it");
  await b.click('.pile-grid button:last-child');
  const bottomName = await nameOf(await a.eval(`JSON.parse(localStorage.getItem('archived-historia.table')).side.graveyard[0]`));
  check(await b.waitFor(`${text('.card-view h2')} === ${JSON.stringify(bottomName)}`, 5000), `B reads the bottom card of the graveyard ("${bottomName}")`);
  await b.shot('tt-5-bob-looks-at-graveyard');

  // A focuses Bob: her tabletop shrinks to the picture-in-picture tile, and its expand button
  // must take clicks (the tabletop's toolbar sits in the same corner).
  await a.eval(`[...document.querySelectorAll('.rail-btn')].find((x) => x.textContent.includes('Player 2')).click()`);
  check(await a.waitFor(`!!document.querySelector('.tile.host.pip .tile-expand')`), "focusing Bob puts A's tabletop in the small tile");
  check(
    await a.eval(`(() => { const btn = document.querySelector('.tile.host.pip .tile-expand'); const r = btn.getBoundingClientRect(); return [[0.5, 0.5], [0.15, 0.15], [0.85, 0.85]].every(([fx, fy]) => document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy) === btn); })()`),
    "nothing covers the small tile's expand button",
  );
  await a.click('.tile.host.pip .tile-expand');
  check(await a.waitFor(`!!document.querySelector('.tile.host.big')`), "clicking it brings A's tabletop back large");

  // A spectator sees the tabletop video too.
  await c.waitFor(`!!document.querySelector('.lobby')`);
  await c.eval(`document.querySelector('.lobby-field input').select()`);
  await c.type('.lobby-field input', 'Carol');
  await c.type('.code-input', code);
  const watch = await c.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /watch/i.test(x.innerText)); return !!b; })()`);
  if (watch) {
    await c.eval(`[...document.querySelectorAll('button')].find((x) => /watch/i.test(x.innerText)).click()`);
    check(
      await c.waitFor(`[...document.querySelectorAll('.tile.host video')].some((v) => v.videoWidth >= 640 && Math.abs(v.videoWidth / v.videoHeight - 16 / 9) < 0.02)`, 30000),
      'a spectator sees the tabletop video',
    );
    await c.shot('tt-4-spectator');
  } else console.log('      (no Watch button found; spectator check skipped)');

  const errs = [...a.errors, ...b.errors, ...c.errors];
  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
} catch (err) {
  console.error(err);
  failures++;
} finally {
  await a?.eval(RESTORE).catch(() => undefined);
  await sleep(2500); // the browser saves localStorage to disk a moment later
  for (const w of [a, b, c]) w?.close();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill();
  console.log(`\nScreenshots: ${shots}`);
  console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
  setTimeout(() => process.exit(failures ? 1 : 0), 1500);
}
