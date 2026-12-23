import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { IMAGE_HOST } from '../recog/match/loadMatcher';
import { DeckPanel } from './DeckPanel';
import { DeckSetupPanel } from './DeckSetupPanel';
import { DEFAULT_BACK, HAND_STRIP, MEMORY, PHASE_DIAGRAM, PHASE_MAIN, PHASES, SLOTS, STREAM_H, STREAM_W, memoryX } from './layout';
import { PeekPanel } from './PeekPanel';
import type { StageMarker } from '../app/VideoStage';
import type { CardLookup } from './deckList';
import {
  BOARD_H, BOARD_W, CARD_H, CARD_W, COUNTER_COLORS, PILES, ZONE_NAMES, cardCounters, counterInk, counterText, findCard, newCardId,
  type Counter, type PileZone, type TCard, type TableAction, type Zone,
} from './table';
import { streamHandSlot } from './tableCanvas';
import type { SavedDeck, TableHook } from './useTable';
import './tabletop.css';

/** Screen pixels kept above the board for its toolbar. */
const TOOLBAR_H = 46;
/** Keys for counters on the card under the pointer (Shift: take one off). */
const COUNTER_KEYS: Record<string, string> = { b: 'buff', d: 'damage', c: 'other' };
const KEY_OF: Record<string, string> = { buff: 'B', damage: 'D', other: 'C' };
/** Counter types the player has made, offered again under + Counter. */
const COUNTER_TYPES_KEY = 'archived-historia.tabletop.counterTypes';
type CounterType = { label: string; color: string };
function loadCounterTypes(): CounterType[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(COUNTER_TYPES_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((t): t is CounterType => typeof t?.label === 'string' && typeof t?.color === 'string' && /^#[0-9a-f]{6}$/i.test(t.color)).slice(0, 8) : [];
  } catch {
    return [];
  }
}


interface Props {
  table: TableHook;
  lookup: CardLookup | null;
  lookupError: string | null;
  /** Show a card in the sidebar. */
  onShowCard: (edition: string) => void;
  /** "Look here" markers (multiplayer), at x, y = 0..1 of the streamed picture. */
  markers?: StageMarker[];
  /** Right-click: point at a spot, x, y = 0..1 of the streamed picture. */
  onPoint?: (x: number, y: number) => void;
}

interface Grab {
  card: TCard;
  from: Zone;
  /** Where on the card it was grabbed (0..1). */
  fx: number;
  fy: number;
  w: number;
  h: number;
  /** The other selected field cards, moving with it: where each lies from it (board units). */
  group?: { card: TCard; dx: number; dy: number }[];
  /** Screen pixels per board unit when it was grabbed. */
  k: number;
}

/** A selection box being drawn on the field (board units), and what was selected before it (Ctrl adds to that). */
interface SelectBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  base: string[];
}

/** Field cards a box (board units) touches, a rested card by its turned outline. */
function cardsInBox(field: TCard[], b: SelectBox): string[] {
  const [l, r] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1)];
  const [t, bt] = [Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
  return field
    .filter((c) => {
      const w = c.rested ? CARD_H : CARD_W;
      const h = c.rested ? CARD_W : CARD_H;
      const cx = c.x + CARD_W / 2;
      const cy = c.y + CARD_H / 2;
      return cx + w / 2 >= l && cx - w / 2 <= r && cy + h / 2 >= t && cy - h / 2 <= bt;
    })
    .map((c) => c.id);
}

export function Tabletop({ table, lookup, lookupError, onShowCard, markers, onPoint }: Props) {
  const { side, dispatch, sleeve } = table;
  const wrapRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ k: 1, x: 0, y: 0 });
  const [drag, setDrag] = useState<(Grab & { x: number; y: number }) | null>(null);
  const [viewer, setViewer] = useState<PileZone | null>(null);
  const [decksOpen, setDecksOpen] = useState(false);
  /** The deck check before a new game: the deck, and a note for the player (e.g. lines of the import that weren't cards). */
  const [setup, setSetup] = useState<{ deck: SavedDeck; notice?: string } | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  /** Selected field cards (Ctrl+click, or a box drawn on the field): they move and turn together. */
  const [selection, setSelection] = useState<string[]>([]);
  const [box, setBox] = useState<SelectBox | null>(null);
  const boxRef = useRef(box);
  boxRef.current = box;
  const [toast, setToast] = useState<string | null>(null);
  /** The main deck's right-click menu, at a point in the board area; `glimpse`: only the Glimpse row (from the deck's Glimpse button). */
  const [menu, setMenu] = useState<{ x: number; y: number; glimpse?: boolean } | null>(null);
  const [peekCount, setPeekCount] = useState(3);
  /** Cards being looked at from the top of the main deck (top first). */
  const [peek, setPeek] = useState<string[] | null>(null);
  /** A card's right-click menu. */
  const [cardMenu, setCardMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  /** A large picture of the card under the pointer, on the side away from it. */
  const [zoom, setZoom] = useState<{ id: string; right: boolean } | null>(null);
  const hoverRight = useRef(false);
  const [counterTypes, setCounterTypes] = useState(loadCounterTypes);
  const rememberCounter = useCallback((t: CounterType) => {
    setCounterTypes((list) => {
      const next = [t, ...list.filter((x) => x.label.toLowerCase() !== t.label.toLowerCase())].slice(0, 8);
      localStorage.setItem(COUNTER_TYPES_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const pending = useRef<(Grab & { x0: number; y0: number }) | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  // The board keeps its proportions and fills the space it has below the toolbar (which would
  // otherwise cover the phase diagram and any card along the top).
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const h = Math.max(1, el.clientHeight - TOOLBAR_H);
      const k = Math.min(el.clientWidth / BOARD_W, h / BOARD_H);
      setFit({ k, x: (el.clientWidth - BOARD_W * k) / 2, y: TOOLBAR_H + (h - BOARD_H * k) / 2 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const img = useCallback((edition: string) => {
    const e = lookup?.byEdition.get(edition);
    return e ? IMAGE_HOST + e.img : '';
  }, [lookup]);
  const nameOf = (c: TCard) => lookup?.byEdition.get(c.edition)?.n ?? 'Card';

  /** The selection as it stands: only cards still on the field. */
  const selected = useMemo(() => new Set(selection.filter((id) => side.field.some((c) => c.id === id))), [selection, side.field]);
  /** The field cards a key acts on: the whole selection if the card under the pointer is in it, else just that card. */
  const groupOf = useCallback(
    (id: string): TCard[] | null => (selected.size > 1 && selected.has(id) ? side.field.filter((c) => selected.has(c.id)) : null),
    [selected, side.field],
  );

  const draw = useCallback(
    (n: number) => {
      if (!side.main.length) return setToast('Your main deck is empty.');
      dispatch({ t: 'draw', n });
      setToast(n === 1 ? 'Drew a card' : `Drew ${Math.min(n, side.main.length)} cards`);
    },
    [dispatch, side.main.length],
  );

  const undo = useCallback(() => {
    if (!table.canUndo) return setToast('Nothing to undo.');
    table.undo();
    setToast('Undone');
  }, [table]);
  const redo = useCallback(() => {
    if (!table.canRedo) return setToast('Nothing to redo.');
    table.redo();
    setToast('Redone');
  }, [table]);

  // Keys: 1–9 draw that many; with the pointer on a card, F flips it, R rests it, B / D / C
  // add counters and V reveals it. Ctrl+Z undoes, Ctrl+Y (or Ctrl+Shift+Z) redoes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (peek || setup) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'y')) {
        if (k === 'y' || e.shiftKey) redo();
        else undo();
        setMenu(null);
        setCardMenu(null);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (menu || cardMenu) {
        if (e.key === 'Escape') {
          setMenu(null);
          setCardMenu(null);
          e.stopImmediatePropagation();
        }
        return;
      }
      const group = hoverId ? groupOf(hoverId) : null;
      if (hoverId && COUNTER_KEYS[k] && side.field.some((c) => c.id === hoverId)) {
        const ids = group ? group.map((c) => c.id) : [hoverId];
        dispatch({ t: 'batch', actions: ids.map((id) => ({ t: 'counter', id, kind: COUNTER_KEYS[k], delta: e.shiftKey ? -1 : 1 })) });
        e.stopPropagation();
        return;
      }
      // A selection turns together: all face up if all were face down, else all face down (the same for rest / wake).
      if (group && (k === 'f' || k === 'r')) {
        const all = group.every((c) => (k === 'f' ? c.faceDown : c.rested));
        const turn = group.filter((c) => (k === 'f' ? c.faceDown : c.rested) === all);
        dispatch({ t: 'batch', actions: turn.map((c) => ({ t: k === 'f' ? 'flip' : 'rest', id: c.id }) as TableAction) });
        return;
      }
      if (k === 'v' && hoverId && (side.hand.some((c) => c.id === hoverId) || side.memory.some((c) => c.id === hoverId))) {
        dispatch({ t: 'reveal', id: hoverId });
        e.stopPropagation();
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        draw(Number(e.key));
        e.preventDefault();
        // Not also a match's view keys.
        e.stopPropagation();
      } else if (e.key.toLowerCase() === 'f' && hoverId) dispatch({ t: 'flip', id: hoverId });
      else if (e.key.toLowerCase() === 'r' && hoverId) dispatch({ t: 'rest', id: hoverId });
      else if (e.key === 'Escape' && (viewer || decksOpen)) {
        setViewer(null);
        setDecksOpen(false);
        e.stopImmediatePropagation();
      } else if (e.key === 'Escape' && selected.size) {
        setSelection([]);
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [draw, dispatch, hoverId, viewer, decksOpen, peek, setup, menu, cardMenu, side, undo, redo, groupOf, selected]);

  // Menus close on a press anywhere else.
  useEffect(() => {
    if (!menu && !cardMenu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.tt-menu')) {
        setMenu(null);
        setCardMenu(null);
      }
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [menu, cardMenu]);

  // The large picture follows the pointer after a moment, so sweeping across the table doesn't flash it.
  useEffect(() => {
    if (!hoverId || drag || cardMenu) return setZoom(null);
    const t = setTimeout(() => setZoom({ id: hoverId, right: hoverRight.current }), 300);
    return () => clearTimeout(t);
  }, [hoverId, drag, cardMenu]);

  /** Right-click on a card in the field, hand or memory: its menu. */
  const openCardMenu = (e: React.MouseEvent, card: TCard) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(null);
    const r = wrapRef.current!.getBoundingClientRect();
    setCardMenu({ id: card.id, x: e.clientX - r.left, y: e.clientY - r.top });
  };

  /** Where a card is in the streamed picture (0..1), to point at it. */
  const streamSpot = (id: string): [number, number] | null => {
    const f = findCard(side, id);
    if (!f) return null;
    if (f.zone === 'field') return [(f.card.x + CARD_W / 2) / STREAM_W, (f.card.y + CARD_H / 2) / STREAM_H];
    if (f.zone === 'memory') return [(memoryX(f.index, side.memory.length) + CARD_W / 2) / STREAM_W, (MEMORY.y + CARD_H / 2) / STREAM_H];
    if (f.zone === 'hand') {
      const r = streamHandSlot(f.index, side.hand.length);
      return [(r.x + r.w / 2) / STREAM_W, (r.y + r.h / 2) / STREAM_H];
    }
    return null;
  };

  const lookAtTop = (n: number) => {
    setMenu(null);
    const count = Math.max(1, Math.min(n, side.main.length));
    if (!side.main.length) return setToast('Your main deck is empty.');
    setPeek(side.main.slice(-count).reverse().map((c) => c.id));
  };

  const click = useCallback(
    (g: Grab) => {
      setSelection([]);
      if (g.from === 'main') return;
      if (g.from === 'material' || g.from === 'graveyard' || g.from === 'banishment') {
        if (!viewer) return setViewer(g.from);
      }
      onShowCard(g.card.edition);
    },
    [onShowCard, viewer],
  );

  /** Where a card dropped at a screen point goes. */
  const drop = useCallback(
    (g: Grab, x: number, y: number) => {
      const target = document.elementsFromPoint(x, y).find((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.drop);
      if (!target) return;
      const to = target.dataset.drop as Zone;
      if (g.group) {
        // The selection moves as one: on the field, keeping their places around the grabbed card and
        // their order front to back; elsewhere, one after another.
        const all = [{ card: g.card, dx: 0, dy: 0 }, ...g.group];
        const order = new Map(side.field.map((c, i) => [c.id, i]));
        all.sort((a, b) => (order.get(a.card.id) ?? 0) - (order.get(b.card.id) ?? 0));
        let actions: TableAction[];
        if (to === 'field') {
          const r = boardRef.current!.getBoundingClientRect();
          const k = r.width / BOARD_W;
          const bx = (x - r.left) / k - g.fx * CARD_W;
          const by = (y - r.top) / k - g.fy * CARD_H;
          actions = all.map((m) => ({ t: 'move', id: m.card.id, to, x: bx + m.dx, y: by + m.dy }));
        } else if (to === 'hand' || to === 'memory') {
          const centres = [...target.querySelectorAll<HTMLElement>('[data-card]')].map((el) => {
            const r = el.getBoundingClientRect();
            return r.left + r.width / 2;
          });
          const at = centres.filter((c) => c < x).length;
          // Left to right as they lay on the field.
          actions = [...all].sort((a, b) => a.dx - b.dx).map((m, i) => ({ t: 'move', id: m.card.id, to, index: at + i }));
        } else actions = all.map((m) => ({ t: 'move', id: m.card.id, to }));
        dispatch({ t: 'batch', actions });
        return;
      }
      if (to === 'field') {
        const r = boardRef.current!.getBoundingClientRect();
        const k = r.width / BOARD_W;
        dispatch({ t: 'move', id: g.card.id, to, x: (x - r.left) / k - g.fx * CARD_W, y: (y - r.top) / k - g.fy * CARD_H });
      } else if (to === 'hand' || to === 'memory') {
        // Between the cards it's dropped between.
        const centres = [...target.querySelectorAll<HTMLElement>('[data-card]')]
          .filter((el) => el.dataset.card !== g.card.id)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return r.left + r.width / 2;
          });
        dispatch({ t: 'move', id: g.card.id, to, index: centres.filter((c) => c < x).length });
      } else dispatch({ t: 'move', id: g.card.id, to });
    },
    [dispatch, side.field],
  );

  // Press on a card, then either let go (a click) or move a few pixels (a drag).
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = pending.current;
      if (!p) return;
      if (!dragRef.current && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < 6) return;
      if (!dragRef.current) setViewer(null);
      setDrag({ ...p, x: e.clientX, y: e.clientY });
    };
    const up = (e: PointerEvent) => {
      const p = pending.current;
      pending.current = null;
      if (!p) return;
      if (dragRef.current) {
        setDrag(null);
        drop(p, e.clientX, e.clientY);
      } else click(p);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [click, drop]);

  const grab = (e: ReactPointerEvent<HTMLElement>, card: TCard, from: Zone) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    // Ctrl+click: add the field card to the selection, or take it out.
    if (from === 'field' && (e.ctrlKey || e.metaKey)) {
      setSelection(selected.has(card.id) ? [...selected].filter((id) => id !== card.id) : [...selected, card.id]);
      return;
    }
    // A selected card brings the rest of the selection with it; any other card ends the selection.
    const group =
      from === 'field' && selected.size > 1 && selected.has(card.id)
        ? side.field.filter((c) => selected.has(c.id) && c.id !== card.id).map((c) => ({ card: c, dx: c.x - card.x, dy: c.y - card.y }))
        : undefined;
    if (!group && selected.size) setSelection([]);
    const r = e.currentTarget.getBoundingClientRect();
    const k = (boardRef.current?.getBoundingClientRect().width ?? BOARD_W) / BOARD_W;
    pending.current = { card, from, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height, w: r.width, h: r.height, x0: e.clientX, y0: e.clientY, group, k };
  };

  /** Board units under a screen point. */
  const boardAt = (x: number, y: number) => {
    const r = boardRef.current!.getBoundingClientRect();
    const k = r.width / BOARD_W;
    return { x: (x - r.left) / k, y: (y - r.top) / k };
  };
  // Drawing a selection box on the field, like on a desktop.
  useEffect(() => {
    if (!box) return;
    const move = (e: PointerEvent) => {
      const b = boxRef.current;
      if (!b) return;
      const p = boardAt(e.clientX, e.clientY);
      const next = { ...b, x1: p.x, y1: p.y };
      setBox(next);
      const inBox = cardsInBox(side.field, next);
      setSelection([...b.base, ...inBox.filter((id) => !b.base.includes(id))]);
    };
    const up = () => setBox(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [box !== null, side.field]); // eslint-disable-line react-hooks/exhaustive-deps
  const startBox = (e: ReactPointerEvent<HTMLElement>) => {
    // Only on the bare field (cards and piles take their own presses).
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    e.preventDefault();
    const p = boardAt(e.clientX, e.clientY);
    const base = e.ctrlKey || e.metaKey ? [...selected] : [];
    setSelection(base);
    setBox({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, base });
  };
  const hover = (card: TCard) => ({
    onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => {
      const w = wrapRef.current?.getBoundingClientRect();
      hoverRight.current = !!w && e.clientX < w.left + w.width / 2;
      setHoverId(card.id);
    },
    onPointerLeave: () => setHoverId((h) => (h === card.id ? null : h)),
  });

  const face = (c: TCard, { back = false } = {}) =>
    back ? (
      <CardBack sleeve={sleeve} />
    ) : (
      <>
        <img src={img(c.edition)} alt={nameOf(c)} draggable={false} />
        {c.revealed ? (
          <span className="tt-shown" title="Revealed: your opponent sees it (V to hide it again)">Revealed</span>
        ) : (
          c.faceDown && <span className="tt-hidden" title="Face down: only you see it">Face down</span>
        )}
        {c.counters && <Counters card={c} />}
      </>
    );

  const dragging = drag?.card.id;
  /** Cards being dragged: hidden where they lie, shown under the pointer. */
  const draggingIds = new Set(drag ? [drag.card.id, ...(drag.group ?? []).map((m) => m.card.id)] : []);

  return (
    <div className="tabletop">
      <div className="tt-board-wrap" ref={wrapRef}>
        <div
          className="tt-board"
          ref={boardRef}
          data-drop="field"
          style={{ width: BOARD_W, height: BOARD_H, transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.k})` }}
          onPointerDown={startBox}
          onContextMenu={(e) => {
            if (!onPoint) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            const k = r.width / BOARD_W;
            onPoint(Math.min(1, Math.max(0, (e.clientX - r.left) / k / STREAM_W)), Math.min(1, Math.max(0, (e.clientY - r.top) / k / STREAM_H)));
          }}
        >
          <PhaseDiagram />
          {PILES.map((z) => {
            const pile = side[z];
            const top = pile[pile.length - 1];
            const hidden = z === 'main' || z === 'material';
            return (
              <div key={z} className={`tt-slot tt-pile${pile.length ? '' : ' tt-pile-empty'}`} data-drop={z} style={{ left: SLOTS[z].x, top: SLOTS[z].y }}>
                {pile.length > 1 && <div className="tt-card tt-under">{hidden ? <CardBack sleeve={sleeve} /> : <img src={img(pile[pile.length - 2].edition)} alt="" draggable={false} />}</div>}
                {top && top.id !== dragging && (
                  <div
                    className="tt-card"
                    data-card={top.id}
                    onPointerDown={(e) => grab(e, top, z)}
                    onDoubleClick={z === 'main' ? () => draw(1) : undefined}
                    onContextMenu={
                      z === 'main'
                        ? (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const r = wrapRef.current!.getBoundingClientRect();
                            setMenu({ x: e.clientX - r.left, y: e.clientY - r.top });
                          }
                        : undefined
                    }
                    title={z === 'main' ? 'Double-click to draw · right-click for more · keys 1–9 draw that many' : z === 'material' ? 'Click to look through · drag the top card out' : 'Click to look through'}
                    {...hover(top)}
                  >
                    {hidden ? <CardBack sleeve={sleeve} /> : face(top, { back: top.faceDown })}
                  </div>
                )}
                <div className="tt-label">
                  {ZONE_NAMES[z]} <b>{pile.length}</b>
                </div>
                <div className="tt-pile-tools" hidden={!!menu}>
                  {z === 'main' && (
                    <>
                      <button type="button" onClick={() => draw(1)} title="Draw a card">Draw</button>
                      <button
                        type="button"
                        title="Look at the top cards of your deck, reorder them or put them on the bottom"
                        onClick={(e) => {
                          const w = wrapRef.current!.getBoundingClientRect();
                          const r = e.currentTarget.getBoundingClientRect();
                          setMenu({ x: r.left - w.left, y: r.top - w.top - 4, glimpse: true });
                        }}
                      >
                        Glimpse
                      </button>
                      <button type="button" onClick={() => (dispatch({ t: 'shuffle', zone: 'main' }), setToast('Shuffled the main deck'))} title="Shuffle">Shuffle</button>
                    </>
                  )}
                  {pile.length > 0 && (
                    <button type="button" onClick={() => setViewer(z)} title="Look through">{z === 'main' ? 'Search' : 'Look'}</button>
                  )}
                </div>
              </div>
            );
          })}

          <div className="tt-slot tt-memory" data-drop="memory" style={{ left: MEMORY.x, top: MEMORY.y, width: MEMORY.w, height: MEMORY.h }}>
            {side.memory.map((c, i) =>
              c.id === dragging ? null : (
                <div
                  key={c.id}
                  className="tt-card"
                  data-card={c.id}
                  style={{ left: memoryX(i, side.memory.length) - MEMORY.x, top: 0 }}
                  onPointerDown={(e) => grab(e, c, 'memory')}
                  onContextMenu={(e) => openCardMenu(e, c)}
                  {...hover(c)}
                >
                  {face(c)}
                </div>
              ),
            )}
            <div className="tt-label">
              Memory <b>{side.memory.length}</b>
            </div>
            {side.memory.length > 0 && (
              <button
                type="button"
                className="tt-recollect"
                title="Recollection: put every card in your memory back into your hand"
                onClick={() => {
                  const n = side.memory.length;
                  dispatch({ t: 'batch', actions: side.memory.map((c): TableAction => ({ t: 'move', id: c.id, to: 'hand' })) });
                  setToast(n === 1 ? 'Recollected a card' : `Recollected ${n} cards`);
                }}
              >
                Recollect
              </button>
            )}
          </div>

          {side.field.map((c) =>
            draggingIds.has(c.id) ? null : (
              <div
                key={c.id}
                className={`tt-card tt-field${c.rested ? ' rested' : ''}${hoverId === c.id ? ' hover' : ''}${selected.has(c.id) ? ' selected' : ''}`}
                data-card={c.id}
                style={{ left: c.x, top: c.y }}
                onPointerDown={(e) => grab(e, c, 'field')}
                onContextMenu={(e) => openCardMenu(e, c)}
                {...hover(c)}
              >
                {face(c)}
              </div>
            ),
          )}

          {box && (
            <div
              className="tt-marquee"
              style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }}
            />
          )}

          {markers && markers.length > 0 && (
            <svg className="overlay tt-markers" width={BOARD_W} height={BOARD_H}>
              {markers
                .filter((m) => m.y * STREAM_H <= BOARD_H)
                .map((m) => (
                  <g key={m.id} className={`ping ${m.tone}`} transform={`translate(${m.x * STREAM_W} ${m.y * STREAM_H}) scale(${1 / Math.max(0.3, fit.k)})`}>
                    <circle className="ping-wave" r={10} />
                    <circle className="ping-wave late" r={10} />
                    <circle className="ping-ring" r={15} />
                    <circle className="ping-dot" r={6} />
                    <text className="ping-label" y={-23} textAnchor="middle">
                      {m.label}
                    </text>
                  </g>
                ))}
            </svg>
          )}

          {!side.field.length && !side.main.length && !side.hand.length && (
            <div className="tt-empty">
              {lookupError ? (
                <p className="error">{lookupError}</p>
              ) : !lookup ? (
                <p>Loading cards…</p>
              ) : (
                <>
                  <p>{table.decks.length ? 'Choose a deck to start a game.' : 'Import a deck to start playing.'}</p>
                  <button type="button" onClick={() => setDecksOpen(true)}>{table.decks.length ? 'Choose a deck' : 'Import a deck'}</button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="tt-toolbar">
          <button type="button" onClick={() => setDecksOpen((o) => !o)} className={decksOpen ? 'active' : undefined}>
            {table.deck ? table.deck.name : 'Decks'} ▾
          </button>
          <button type="button" onClick={redo} disabled={!table.canRedo} title="Redo (Ctrl+Y)">Redo</button>
          <button type="button" onClick={undo} disabled={!table.canUndo} title="Undo (Ctrl+Z)">Undo</button>
          {side.field.some((c) => c.rested) && (
            <button type="button" onClick={() => dispatch({ t: 'wakeAll' })} title="Wake every rested card">Wake all</button>
          )}
          <span className="tt-keys" title="With the pointer on a card: F flip · R rest · B buff · D damage · C counter (Shift takes one off) · V reveal from hand or memory · right-click for more">
            1–9 draw · F flip · R rest · B/D/C counters · V reveal · right-click for more
          </span>
        </div>

        {viewer && (
          <div className="tt-viewer" onPointerDown={(e) => e.target === e.currentTarget && setViewer(null)}>
            <div className="tt-viewer-box">
              <div className="tt-viewer-head">
                <b>{ZONE_NAMES[viewer]}</b> <span>{side[viewer].length} cards{viewer === 'main' || viewer === 'material' ? ' · only you see these' : ''} · top first</span>
                {(viewer === 'main' || viewer === 'material') && (
                  <button type="button" onClick={() => (dispatch({ t: 'shuffle', zone: viewer }), setToast(`Shuffled the ${ZONE_NAMES[viewer].toLowerCase()}`), setViewer(null))}>
                    Shuffle and close
                  </button>
                )}
                <button type="button" className="close" onClick={() => setViewer(null)} aria-label="Close">×</button>
              </div>
              <div className="tt-viewer-grid">
                {[...side[viewer]].reverse().map((c) => (
                  <div key={c.id} className="tt-card tt-viewer-card" data-card={c.id} onPointerDown={(e) => grab(e, c, viewer)} title="Drag it out, or click to read it">
                    <img src={img(c.edition)} alt={nameOf(c)} draggable={false} />
                  </div>
                ))}
                {!side[viewer].length && <p className="tt-viewer-empty">Empty.</p>}
              </div>
            </div>
          </div>
        )}

        {menu && (
          <div className="tt-menu" role="menu" style={{ left: menu.x, bottom: `calc(100% - ${menu.y}px)` }}>
            {!menu.glimpse && <button type="button" role="menuitem" onClick={() => (setMenu(null), draw(1))}>Draw a card</button>}
            <div className="tt-menu-look">
              <button type="button" role="menuitem" onClick={() => lookAtTop(peekCount)} title="Look at the top cards, reorder them or put them on the bottom">
                Glimpse
              </button>
              <input
                autoFocus={menu.glimpse}
                onFocus={(e) => e.currentTarget.select()}
                type="number"
                min={1}
                max={side.main.length}
                value={peekCount}
                onChange={(e) => setPeekCount(Math.max(1, Math.min(99, Math.floor(Number(e.target.value) || 1))))}
                onKeyDown={(e) => e.key === 'Enter' && lookAtTop(peekCount)}
                aria-label="How many cards"
              />
              <span>cards</span>
            </div>
            {!menu.glimpse && (
              <>
                <button type="button" role="menuitem" onClick={() => (setMenu(null), setViewer('main'))}>Search the deck</button>
                <button type="button" role="menuitem" onClick={() => (setMenu(null), dispatch({ t: 'shuffle', zone: 'main' }), setToast('Shuffled the main deck'))}>
                  Shuffle
                </button>
              </>
            )}
          </div>
        )}

        {cardMenu && (
          <CardMenu
            card={findCard(side, cardMenu.id)}
            at={cardMenu}
            onAct={(a) => dispatch(a)}
            onClose={() => setCardMenu(null)}
            onShow={onShowCard}
            counterTypes={counterTypes}
            onRememberCounter={rememberCounter}
            onPoint={
              onPoint &&
              (() => {
                const p = streamSpot(cardMenu.id);
                if (p) onPoint(p[0], p[1]);
                setCardMenu(null);
              })
            }
          />
        )}

        {zoom && (() => {
          const f = findCard(side, zoom.id);
          // Not the backs of the main and material decks.
          if (!f || f.zone === 'main' || f.zone === 'material') return null;
          return (
            <div className={`tt-zoom ${zoom.right ? 'right' : 'left'}`} aria-hidden>
              <img src={img(f.card.edition)} alt="" />
              {f.card.counters && <Counters card={f.card} />}
            </div>
          );
        })()}

        {peek && (
          <PeekPanel
            cards={peek.map((id) => side.main.find((c) => c.id === id)).filter((c): c is TCard => !!c)}
            img={img}
            nameOf={nameOf}
            onShow={onShowCard}
            onDone={(top, bottom) => {
              dispatch({ t: 'arrange', top, bottom });
              setPeek(null);
              if (bottom.length) setToast(bottom.length === 1 ? 'Put a card on the bottom' : `Put ${bottom.length} cards on the bottom`);
            }}
          />
        )}

        {decksOpen && lookup && (
          <DeckPanel
            table={table}
            lookup={lookup}
            onClose={() => setDecksOpen(false)}
            onSetup={(deck, notice) => {
              setDecksOpen(false);
              setSetup({ deck, notice });
            }}
          />
        )}
        {setup && lookup && (
          <DeckSetupPanel
            deck={setup.deck}
            lookup={lookup}
            img={img}
            notice={setup.notice}
            inGame={side.field.length + side.hand.length + side.main.length > 0}
            onShow={onShowCard}
            onCancel={() => setSetup(null)}
            onStart={(parts) => {
              const deck = { ...setup.deck, ...parts };
              table.saveDeck(deck);
              table.newGame(deck);
              setSetup(null);
            }}
          />
        )}
        {toast && <div className="toast">{toast}</div>}
      </div>

      <Hand
        cards={side.hand}
        dragging={dragging}
        hoverId={hoverId}
        face={face}
        grab={grab}
        hover={hover}
        onCardMenu={openCardMenu}
        markers={markers?.filter((m) => m.y * STREAM_H > HAND_STRIP.y)}
        onPoint={onPoint && ((fx) => onPoint(fx, (HAND_STRIP.y + HAND_STRIP.h / 2) / STREAM_H))}
      />

      {drag && (
        <div
          className={`tt-card tt-ghost${drag.card.rested ? ' rested' : ''}`}
          style={{ width: drag.w, height: drag.h, left: drag.x - drag.fx * drag.w, top: drag.y - drag.fy * drag.h }}
        >
          {(drag.from === 'main' || drag.from === 'material') && drag.card.faceDown && !viewer ? <CardBack sleeve={sleeve} /> : face(drag.card)}
        </div>
      )}
      {drag?.group?.map((m) => {
        // Placed around the grabbed card as they lay on the field (its picture's centre is the grabbed card's).
        const w = CARD_W * drag.k;
        const h = CARD_H * drag.k;
        const left = drag.x - drag.fx * drag.w + drag.w / 2 - w / 2 + m.dx * drag.k;
        const top = drag.y - drag.fy * drag.h + drag.h / 2 - h / 2 + m.dy * drag.k;
        return (
          <div key={m.card.id} className={`tt-card tt-ghost${m.card.rested ? ' rested' : ''}`} style={{ width: w, height: h, left, top }}>
            {face(m.card)}
          </div>
        );
      })}
    </div>
  );
}

function Hand(props: {
  cards: TCard[];
  dragging: string | undefined;
  hoverId: string | null;
  face: (c: TCard) => React.ReactNode;
  grab: (e: ReactPointerEvent<HTMLElement>, card: TCard, from: Zone) => void;
  hover: (c: TCard) => { onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => void; onPointerLeave: () => void };
  onCardMenu: (e: React.MouseEvent, c: TCard) => void;
  markers?: StageMarker[];
  onPoint?: (x: number) => void;
}) {
  const { cards, dragging, hoverId, face, grab, hover, onCardMenu, markers, onPoint } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 180 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const ch = Math.max(36, size.h - Math.min(26, size.h * 0.15));
  const cw = (ch * CARD_W) / CARD_H;
  const room = size.w - 140;
  const shown = cards.filter((c) => c.id !== dragging);
  const step = shown.length > 1 ? Math.min(cw + 8, (room - cw) / (shown.length - 1)) : 0;
  const left = 120 + (room - (cw + step * Math.max(0, shown.length - 1))) / 2;
  return (
    <div
      className="tt-hand"
      data-drop="hand"
      ref={ref}
      onContextMenu={(e) => {
        if (!onPoint) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        onPoint((e.clientX - r.left) / r.width);
      }}
    >
      {markers && markers.length > 0 && (
        <svg className="overlay tt-markers" width={size.w} height={size.h}>
          {markers.map((m) => (
            <g key={m.id} className={`ping ${m.tone}`} transform={`translate(${m.x * size.w} ${size.h / 2})`}>
              <circle className="ping-wave" r={10} />
              <circle className="ping-ring" r={15} />
              <circle className="ping-dot" r={6} />
              <text className="ping-label" y={-23} textAnchor="middle">
                {m.label}
              </text>
            </g>
          ))}
        </svg>
      )}
      <div className="tt-hand-label">
        Hand <b>{cards.length}</b>
      </div>
      {shown.map((c, i) => (
        <div
          key={c.id}
          className={`tt-card tt-hand-card${hoverId === c.id ? ' hover' : ''}`}
          data-card={c.id}
          style={{ left: left + i * step, top: (size.h - ch) / 2, width: cw, height: ch, zIndex: hoverId === c.id ? 50 : i }}
          onPointerDown={(e) => grab(e, c, 'hand')}
          onContextMenu={(e) => onCardMenu(e, c)}
          title="Drag to play · F: play it face down · V: reveal it · right-click for more"
          {...hover(c)}
        >
          {face(c)}
        </div>
      ))}
      {!cards.length && <div className="tt-hand-empty">Your hand is empty. Keys 1–9 draw that many cards.</div>}
    </div>
  );
}

/** A card's counters as badges in its middle (upright on a rested card), each in its colour. */
function Counters({ card }: { card: TCard }) {
  const list = (card.counters ?? []).filter((c) => c.n > 0);
  if (!list.length) return null;
  return (
    <div className={`tt-counters${list.length > 4 ? ' many' : ''}`}>
      {list.map((c) => (
        <span key={c.kind} style={{ background: c.color, color: counterInk(c.color) }} title={`${c.n} × ${c.label}`}>
          {counterText(c)}
        </span>
      ))}
    </div>
  );
}

/** A counter's name, edited in place; saved on Enter, on leaving the box, or when the menu closes. */
function CounterName({ value, autoFocus, onSave }: { value: string; autoFocus: boolean; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  const latest = useRef({ text, value, onSave });
  latest.current = { text, value, onSave };
  useEffect(() => setText(value), [value]);
  useEffect(
    () => () => {
      const l = latest.current;
      if (l.text.trim() && l.text.trim() !== l.value) l.onSave(l.text.trim());
    },
    [],
  );
  const save = () => (text.trim() ? text.trim() !== value && onSave(text.trim()) : setText(value));
  return (
    <input
      className="tt-counter-name"
      value={text}
      maxLength={20}
      autoFocus={autoFocus}
      onFocus={(e) => autoFocus && e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && (save(), e.currentTarget.blur())}
      aria-label="Counter name"
    />
  );
}

/** One counter in the card menu: colour, name, − count +, and its key (or × for your own). */
function CounterRow(props: { card: TCard; c: Counter; act: (a: TableAction) => void; focus: boolean; onRemember: (t: CounterType) => void }) {
  const { card, c, act, focus, onRemember } = props;
  const [colours, setColours] = useState(false);
  const own = !KEY_OF[c.kind];
  return (
    <>
      <div className="tt-menu-counter">
        <button
          type="button"
          className="tt-swatch"
          style={{ background: c.color }}
          onClick={() => setColours((o) => !o)}
          aria-label={`Colour of ${c.label}`}
          aria-expanded={colours}
          title="Choose a colour"
        />
        {own ? (
          <CounterName
            value={c.label}
            autoFocus={focus}
            onSave={(label) => {
              act({ t: 'counterStyle', id: card.id, kind: c.kind, label });
              onRemember({ label, color: c.color });
            }}
          />
        ) : (
          <span>{c.label}</span>
        )}
        <button type="button" aria-label={`Remove a ${c.label} counter`} disabled={!c.n} onClick={() => act({ t: 'counter', id: card.id, kind: c.kind, delta: -1 })}>−</button>
        <b>{c.n}</b>
        <button type="button" aria-label={`Add a ${c.label} counter`} onClick={() => act({ t: 'counter', id: card.id, kind: c.kind, delta: 1 })}>+</button>
        {own ? (
          <button type="button" className="tt-counter-x" aria-label={`Take the ${c.label} counters off`} title="Take this counter off the card" onClick={() => act({ t: 'counterRemove', id: card.id, kind: c.kind })}>×</button>
        ) : (
          <kbd>{KEY_OF[c.kind]}</kbd>
        )}
      </div>
      {colours && (
        <div className="tt-colours" role="group" aria-label={`Colours for ${c.label}`}>
          {COUNTER_COLORS.map((col) => (
            <button
              key={col}
              type="button"
              className={col === c.color ? 'on' : undefined}
              style={{ background: col }}
              aria-label={col}
              onClick={() => {
                act({ t: 'counterStyle', id: card.id, kind: c.kind, color: col });
                if (own) onRemember({ label: c.label, color: col });
                setColours(false);
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}

/** Right-click on a card: flip, rest, counters, reveal, and sending it to another zone. */
function CardMenu(props: {
  card: ReturnType<typeof findCard>;
  at: { x: number; y: number };
  onAct: (a: import('./table').TableAction) => void;
  onClose: () => void;
  onShow: (edition: string) => void;
  counterTypes: CounterType[];
  onRememberCounter: (t: CounterType) => void;
  onPoint?: () => void;
}) {
  const { card: found, at, onAct, onClose, onShow, counterTypes, onRememberCounter, onPoint } = props;
  const [adding, setAdding] = useState(false);
  /** A counter just added, whose name box gets the focus. */
  const [fresh, setFresh] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  // Kept inside the table area.
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    setPos({ left: Math.max(4, Math.min(at.x, box.clientWidth - el.offsetWidth - 4)), top: Math.max(4, Math.min(at.y, box.clientHeight - el.offsetHeight - 4)) });
  }, [at.x, at.y, found?.zone, found?.card.counters?.length, adding]);
  if (!found) return null;
  const { zone, card } = found;
  const act = (a: import('./table').TableAction, close = true) => {
    onAct(a);
    if (close) onClose();
  };
  const send = (to: Zone, label: string, index?: number) => (
    <button type="button" role="menuitem" onClick={() => act({ t: 'move', id: card.id, to, index })}>
      {label}
    </button>
  );
  return (
    <div className="tt-menu tt-card-menu" role="menu" ref={ref} style={pos}>
      <button type="button" role="menuitem" onClick={() => (onShow(card.edition), onClose())}>Show in the sidebar</button>
      {zone === 'field' && (
        <>
          <button type="button" role="menuitem" onClick={() => act({ t: 'flip', id: card.id })}>{card.faceDown ? 'Turn face up' : 'Turn face down'} <kbd>F</kbd></button>
          <button type="button" role="menuitem" onClick={() => act({ t: 'rest', id: card.id })}>{card.rested ? 'Wake' : 'Rest'} <kbd>R</kbd></button>
          <div className="tt-menu-sep" />
          {cardCounters(card).map((c) => (
            <CounterRow key={c.kind} card={card} c={c} act={(a) => act(a, false)} focus={fresh === c.kind} onRemember={onRememberCounter} />
          ))}
          {(() => {
            const onCard = new Set(cardCounters(card).map((c) => c.label.toLowerCase()));
            const offers = counterTypes.filter((t) => !onCard.has(t.label.toLowerCase()));
            const add = (t: CounterType) => {
              const kind = 'x' + newCardId();
              act({ t: 'counter', id: card.id, kind, delta: 1, label: t.label, color: t.color }, false);
              setAdding(false);
              return kind;
            };
            const makeNew = () => {
              const used = new Set(cardCounters(card).map((c) => c.color));
              const color = COUNTER_COLORS.find((c) => !used.has(c)) ?? COUNTER_COLORS[3];
              let n = 2;
              while (onCard.has(`counter ${n}`)) n++;
              setFresh(add({ label: `Counter ${n}`, color }));
            };
            return (card.counters?.length ?? 0) >= 12 ? null : !adding ? (
              <button type="button" className="tt-add-counter" onClick={() => (offers.length ? setAdding(true) : makeNew())} title="Put another kind of counter on this card">
                + Counter
              </button>
            ) : (
              <div className="tt-counter-offers">
                {offers.map((t) => (
                  <button key={t.label} type="button" onClick={() => (add(t), onRememberCounter(t))} style={{ borderColor: t.color }}>
                    <i style={{ background: t.color }} /> {t.label}
                  </button>
                ))}
                <button type="button" onClick={makeNew}>New counter…</button>
              </div>
            );
          })()}
        </>
      )}
      {(zone === 'hand' || zone === 'memory') && (
        <button type="button" role="menuitem" onClick={() => act({ t: 'reveal', id: card.id })}>
          {card.revealed ? 'Stop revealing it' : 'Reveal it to your opponent'} <kbd>V</kbd>
        </button>
      )}
      {zone === 'hand' && (
        <button type="button" role="menuitem" onClick={() => act({ t: 'flip', id: card.id })}>
          {card.faceDown ? 'Play it face up' : 'Play it face down'} <kbd>F</kbd>
          <small>{card.faceDown ? 'it goes down face down' : 'when it goes on the table'}</small>
        </button>
      )}
      {onPoint && (
        <button type="button" role="menuitem" onClick={onPoint}>Point at it</button>
      )}
      <div className="tt-menu-sep" />
      <div className="tt-menu-head">Put it…</div>
      {zone !== 'hand' && send('hand', 'Into your hand')}
      {send('graveyard', 'In the graveyard')}
      {send('banishment', 'In banishment')}
      {zone !== 'memory' && send('memory', 'In memory')}
      {send('main', 'On top of the main deck')}
      {send('main', 'On the bottom of the main deck', 0)}
    </div>
  );
}

/** The card back: your sleeve image, or the app's own. */
export function CardBack({ sleeve }: { sleeve: string | null }) {
  // Without a sleeve, the official card back; the app's own if that can't be loaded (offline).
  const [failed, setFailed] = useState<string | null>(null);
  const src = sleeve ?? DEFAULT_BACK;
  return failed === src ? (
    <div className="tt-back tt-back-default" aria-label="Card back" />
  ) : (
    <img className="tt-back" src={src} alt="Card back" draggable={false} onError={() => setFailed(src)} />
  );
}

/** The turn phases along the top of the play area, as printed on Grand Archive's playmat. Cards lie over it. */
function PhaseDiagram() {
  return (
    <div className="tt-phases" style={{ left: PHASE_DIAGRAM.x, top: PHASE_DIAGRAM.y }} aria-label="Turn phases">
      <div className="tt-phases-title">Turn Phases</div>
      <div className="tt-phases-row">
        {PHASES.map((p, i) => (
          <span key={p} className="tt-phase">
            {i > 0 && <span className="tt-phases-arrow">→</span>}
            <span className="tt-phase-name">
              {i + 1}. {p}
              {i === PHASE_MAIN && (
                <span className="tt-phases-combat">
                  <span>↓↑</span>
                  5b. Combat
                </span>
              )}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
