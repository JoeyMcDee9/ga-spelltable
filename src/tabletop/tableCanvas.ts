import { HAND_STRIP, MEMORY, PHASE_DIAGRAM, PHASE_MAIN, PHASES, SLOTS, STREAM_H, STREAM_W, memoryX } from './layout';
import { BOARD_H, BOARD_W, CARD_H, CARD_W, PILES, counterInk, counterText, ZONE_NAMES, type TCard, type TableSide } from './table';

/**
 * The other player's view of a tabletop, drawn on a canvas that is sent as the player's
 * camera: cards face down to them (hand, memory, decks, cards played face down) are drawn as
 * the card back, so the picture never shows them.
 */

type Pt = [number, number];

/** A card's corners in the streamed picture (clockwise from top-left), turned for a rested card. */
function corners(x: number, y: number, rested: boolean): Pt[] {
  if (!rested)
    return [
      [x, y],
      [x + CARD_W, y],
      [x + CARD_W, y + CARD_H],
      [x, y + CARD_H],
    ];
  // Turned 90° clockwise about its centre.
  const cx = x + CARD_W / 2;
  const cy = y + CARD_H / 2;
  return [
    [cx + CARD_H / 2, cy - CARD_W / 2],
    [cx + CARD_H / 2, cy + CARD_W / 2],
    [cx - CARD_H / 2, cy + CARD_W / 2],
    [cx - CARD_H / 2, cy - CARD_W / 2],
  ];
}

/** Where hand card `i` of `n` is drawn in the streamed picture (cards as small backs in the strip below the board). */
export function streamHandSlot(i: number, n: number): { x: number; y: number; w: number; h: number } {
  const hs = HAND_STRIP;
  const h = hs.h - 16;
  const w = (h * CARD_W) / CARD_H;
  const room = STREAM_W - 260;
  const step = n > 1 ? Math.min(w + 6, (room - w) / (n - 1)) : 0;
  const left = 130 + (room - (w + step * Math.max(0, n - 1))) / 2;
  return { x: left + i * step, y: hs.y + 8, w, h };
}

const rectCorners = (x: number, y: number, w: number, h: number): Pt[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

/**
 * The face-up card the other player sees at (x, y) in the streamed picture, if any: the front
 * field card there, the top of the graveyard or banishment, or a revealed card in hand or
 * memory. Never a hidden card.
 */
export function publicCardAt(side: TableSide, x: number, y: number): { card: TCard; corners: Pt[] } | null {
  for (let i = side.field.length - 1; i >= 0; i--) {
    const c = side.field[i];
    const w = c.rested ? CARD_H : CARD_W;
    const h = c.rested ? CARD_W : CARD_H;
    const cx = c.x + CARD_W / 2;
    const cy = c.y + CARD_H / 2;
    if (Math.abs(x - cx) <= w / 2 && Math.abs(y - cy) <= h / 2) return c.faceDown ? null : { card: c, corners: corners(c.x, c.y, c.rested) };
  }
  for (const z of ['graveyard', 'banishment'] as const) {
    const top = side[z][side[z].length - 1];
    const s = SLOTS[z];
    if (top && !top.faceDown && x >= s.x && x <= s.x + CARD_W && y >= s.y && y <= s.y + CARD_H) return { card: top, corners: corners(s.x, s.y, false) };
  }
  // Memory and hand: later cards lie over earlier ones.
  for (let i = side.memory.length - 1; i >= 0; i--) {
    const mx = memoryX(i, side.memory.length);
    if (x >= mx && x <= mx + CARD_W && y >= MEMORY.y && y <= MEMORY.y + CARD_H) {
      const c = side.memory[i];
      return c.revealed ? { card: c, corners: corners(mx, MEMORY.y, false) } : null;
    }
  }
  for (let i = side.hand.length - 1; i >= 0; i--) {
    const r = streamHandSlot(i, side.hand.length);
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      const c = side.hand[i];
      return c.revealed ? { card: c, corners: rectCorners(r.x, r.y, r.w, r.h) } : null;
    }
  }
  return null;
}

/**
 * The graveyard or banishment at (x, y) in the streamed picture, for the other player to look
 * through: every card, top first, with face-down ones (banished face down) as null.
 */
export function publicPileAt(side: TableSide, x: number, y: number): { zone: 'graveyard' | 'banishment'; cards: (TCard | null)[] } | null {
  for (const zone of ['graveyard', 'banishment'] as const) {
    const s = SLOTS[zone];
    if (side[zone].length && x >= s.x && x <= s.x + CARD_W && y >= s.y && y <= s.y + CARD_H)
      return { zone, cards: [...side[zone]].reverse().map((c) => (c.faceDown ? null : c)) };
  }
  return null;
}

export interface DrawImages {
  /** A card's picture, if loaded. */
  face: (edition: string) => CanvasImageSource | null;
  /** The sleeve picture, if any and loaded. */
  back: CanvasImageSource | null;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawBack(ctx: CanvasRenderingContext2D, img: CanvasImageSource | null, x: number, y: number, w: number, h: number) {
  const r = Math.max(3, w * 0.06);
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  if (img) ctx.drawImage(img, x, y, w, h);
  else {
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#2a2140');
    g.addColorStop(1, '#151020');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(242, 193, 78, 0.35)';
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, w * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3b2f55';
    ctx.lineWidth = Math.max(2, w * 0.035);
    ctx.strokeRect(x, y, w, h);
  }
  ctx.restore();
}

function drawFace(ctx: CanvasRenderingContext2D, img: CanvasImageSource | null, x: number, y: number, w: number, h: number) {
  ctx.save();
  roundRect(ctx, x, y, w, h, Math.max(3, w * 0.06));
  ctx.clip();
  if (img) ctx.drawImage(img, x, y, w, h);
  else {
    ctx.fillStyle = '#2a303b';
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

/** A card's counters, stacked in the middle of it (cx, cy), upright even on a rested card, each in its colour. */
function drawCounters(ctx: CanvasRenderingContext2D, card: TCard, cx: number, cy: number) {
  const list = (card.counters ?? []).filter((c) => c.n > 0);
  if (!list.length) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Many kinds: smaller badges, so they stay on the card.
  const h = list.length > 4 ? 22 : 30;
  ctx.font = `bold ${list.length > 4 ? 15 : 20}px "Segoe UI", system-ui, sans-serif`;
  const gap = 4;
  let y = cy - (list.length * h + (list.length - 1) * gap) / 2;
  for (const c of list) {
    const text = counterText(c);
    const w = Math.max(h + 10, ctx.measureText(text).width + 18);
    ctx.fillStyle = c.color;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 2;
    roundRect(ctx, cx - w / 2, y, w, h, h / 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = counterInk(c.color);
    ctx.fillText(text, cx, y + h / 2 + 1);
    y += h + gap;
  }
  ctx.restore();
}

/** A revealed card: face up, ringed in gold. */
function drawRevealed(ctx: CanvasRenderingContext2D, img: CanvasImageSource | null, x: number, y: number, w: number, h: number) {
  drawFace(ctx, img, x, y, w, h);
  ctx.save();
  ctx.strokeStyle = '#f2c14e';
  ctx.lineWidth = 3;
  roundRect(ctx, x - 1.5, y - 1.5, w + 3, h + 3, Math.max(4, w * 0.07));
  ctx.stroke();
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, text: string, count: number, x: number, y: number) {
  ctx.font = '15px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.textBaseline = 'top';
  ctx.fillText(text, x, y);
  const w = ctx.measureText(text + ' ').width;
  ctx.font = 'bold 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#e9ecf1';
  ctx.fillText(String(count), x + w, y);
}

/** The turn phases along the top of the play area, as the board shows them (.tt-phases). */
function drawPhases(ctx: CanvasRenderingContext2D) {
  const font = (px: number, bold = false) => `${bold ? 'bold ' : ''}${px}px Georgia, "Times New Roman", serif`;
  ctx.save();
  ctx.fillStyle = 'rgba(226, 232, 240, 0.6)';
  ctx.textBaseline = 'top';
  ctx.font = font(18);
  const names = PHASES.map((p, i) => `${i + 1}. ${p}`);
  const arrow = '→';
  const pad = 9;
  const arrowW = ctx.measureText(arrow).width + 2 * pad;
  const widths = names.map((n) => ctx.measureText(n).width);
  const total = widths.reduce((a, b) => a + b, 0) + arrowW * (names.length - 1);
  const left = PHASE_DIAGRAM.x - total / 2;
  const rowY = PHASE_DIAGRAM.y + 28 + 3;
  ctx.font = font(19, true);
  ctx.fillText('Turn Phases', left, PHASE_DIAGRAM.y + 3);
  ctx.font = font(18);
  let x = left;
  let mainX = 0;
  names.forEach((n, i) => {
    if (i > 0) {
      ctx.fillText(arrow, x + pad, rowY);
      x += arrowW;
    }
    ctx.fillText(n, x, rowY);
    if (i === PHASE_MAIN) mainX = x + widths[i] / 2;
    x += widths[i];
  });
  ctx.textAlign = 'center';
  ctx.fillText('↓↑', mainX, rowY + 24);
  ctx.fillText('5b. Combat', mainX, rowY + 44);
  ctx.restore();
}

/** Draws the other player's view of `side` (STREAM_W × STREAM_H). */
export function drawPublicView(ctx: CanvasRenderingContext2D, side: TableSide, images: DrawImages) {
  ctx.clearRect(0, 0, STREAM_W, STREAM_H);
  ctx.fillStyle = '#0b0d11';
  ctx.fillRect(0, 0, STREAM_W, STREAM_H);
  const bg = ctx.createLinearGradient(0, 0, BOARD_W * 0.6, BOARD_H);
  bg.addColorStop(0, '#1b2430');
  bg.addColorStop(0.6, '#121820');
  bg.addColorStop(1, '#0f141b');
  ctx.fillStyle = bg;
  roundRect(ctx, 0, 0, BOARD_W, BOARD_H, 18);
  ctx.fill();
  ctx.strokeStyle = '#263140';
  ctx.lineWidth = 2;
  ctx.stroke();

  drawPhases(ctx);

  // Slots and piles.
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 2;
  for (const z of PILES) {
    ctx.strokeStyle = '#334155';
    roundRect(ctx, SLOTS[z].x, SLOTS[z].y, CARD_W, CARD_H, 9);
    ctx.stroke();
  }
  ctx.strokeStyle = '#2b4a7a';
  roundRect(ctx, MEMORY.x, MEMORY.y, MEMORY.w, MEMORY.h, 9);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const z of PILES) {
    const pile = side[z];
    const { x, y } = SLOTS[z];
    const top = pile[pile.length - 1];
    const hidden = z === 'main' || z === 'material';
    if (pile.length > 1) drawBack(ctx, hidden ? images.back : null, x + 3, y + 3, CARD_W, CARD_H);
    if (top) {
      if (hidden || top.faceDown) drawBack(ctx, images.back, x, y, CARD_W, CARD_H);
      else drawFace(ctx, images.face(top.edition), x, y, CARD_W, CARD_H);
    }
    label(ctx, ZONE_NAMES[z], pile.length, x, y + CARD_H + 4);
  }

  side.memory.forEach((c, i) => {
    const x = memoryX(i, side.memory.length);
    if (c.revealed) drawRevealed(ctx, images.face(c.edition), x, MEMORY.y, CARD_W, CARD_H);
    else drawBack(ctx, images.back, x, MEMORY.y, CARD_W, CARD_H);
  });
  label(ctx, 'Memory', side.memory.length, MEMORY.x, MEMORY.y + CARD_H + 4);

  for (const c of side.field) {
    ctx.save();
    ctx.translate(c.x + CARD_W / 2, c.y + CARD_H / 2);
    if (c.rested) ctx.rotate(Math.PI / 2);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    if (c.faceDown) drawBack(ctx, images.back, -CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H);
    else drawFace(ctx, images.face(c.edition), -CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H);
    ctx.restore();
    drawCounters(ctx, c, c.x + CARD_W / 2, c.y + CARD_H / 2);
  }

  // The hand, as backs.
  const hs = HAND_STRIP;
  ctx.fillStyle = '#10141a';
  ctx.fillRect(0, hs.y, STREAM_W, hs.h);
  ctx.fillStyle = '#232934';
  ctx.fillRect(0, hs.y, STREAM_W, 1);
  const n = side.hand.length;
  label(ctx, 'Hand', n, 20, hs.y + hs.h / 2 - 9);
  side.hand.forEach((c, i) => {
    const r = streamHandSlot(i, n);
    if (c.revealed) drawRevealed(ctx, images.face(c.edition), r.x, r.y, r.w, r.h);
    else drawBack(ctx, images.back, r.x, r.y, r.w, r.h);
  });
}
