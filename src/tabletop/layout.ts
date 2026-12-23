import { IMAGE_HOST } from '../recog/match/loadMatcher';
import { BOARD_H, BOARD_W, CARD_H, CARD_W, type PileZone } from './table';

/** The official Grand Archive card back (from the card API, like the card pictures): the back when no sleeve is chosen. */
export const DEFAULT_BACK = `${IMAGE_HOST}/cards/images/card-back.jpg`;

/** Where the piles and memory sit on the board, after Grand Archive's play-area conventions. */
export const SLOTS: Record<PileZone, { x: number; y: number }> = {
  banishment: { x: 30, y: 30 },
  graveyard: { x: 30, y: 321 },
  main: { x: 30, y: 612 },
  material: { x: BOARD_W - 30 - CARD_W, y: 612 },
};
export const MEMORY = { x: 330, y: 612, w: BOARD_W - 660, h: CARD_H };

/** The turn phases printed along the top of the play area, as on Grand Archive's playmat (5b, Combat, branches off Main). */
export const PHASES = ['Wake Up', 'Materialize', 'Recollection', 'Draw', 'Main', 'End'];
export const PHASE_MAIN = 4;
/** The phase diagram: centred on x, its title's top at y (board units). */
export const PHASE_DIAGRAM = { x: BOARD_W / 2, y: 22 };

/** Memory's cards side by side, centred: the left edge of card `i` of `n`. */
export function memoryX(i: number, n: number): number {
  const step = n > 1 ? Math.min(CARD_W + 10, (MEMORY.w - CARD_W) / (n - 1)) : 0;
  return MEMORY.x + (MEMORY.w - (CARD_W + step * Math.max(0, n - 1))) / 2 + i * step;
}

/** The streamed picture (what the other player sees): the board with a strip for the hand below it, 16:9. */
export const STREAM_W = BOARD_W;
export const STREAM_H = 900;
export const HAND_STRIP = { y: BOARD_H, h: STREAM_H - BOARD_H };
