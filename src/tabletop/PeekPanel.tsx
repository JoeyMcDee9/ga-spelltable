import { useCallback, useEffect, useRef, useState } from 'react';
import type { TCard } from './table';

type Row = 'top' | 'bottom';

/**
 * The top cards of the main deck, looked at: drag them into a new order, or to the bottom
 * row (or use the buttons). Done puts them back that way.
 */
export function PeekPanel(props: {
  /** The looked-at cards, top of the deck first. */
  cards: TCard[];
  img: (edition: string) => string;
  nameOf: (c: TCard) => string;
  onShow: (edition: string) => void;
  onDone: (top: string[], bottom: string[]) => void;
}) {
  const { cards, img, nameOf, onShow, onDone } = props;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const [rows, setRows] = useState<Record<Row, string[]>>({ top: cards.map((c) => c.id), bottom: [] });
  const [dragId, setDragId] = useState<string | null>(null);
  const press = useRef<{ id: string; x0: number; y0: number; moved: boolean } | null>(null);
  const rowRefs = { top: useRef<HTMLDivElement>(null), bottom: useRef<HTMLDivElement>(null) };
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const done = useCallback(() => onDone(rowsRef.current.top, rowsRef.current.bottom), [onDone]);

  /** Moves a card to `row` at `index`. */
  const place = (id: string, row: Row, index: number) =>
    setRows((r) => {
      const next = { top: r.top.filter((x) => x !== id), bottom: r.bottom.filter((x) => x !== id) };
      next[row] = [...next[row].slice(0, index), id, ...next[row].slice(index)];
      return next;
    });

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p) return;
      if (!p.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < 6) return;
      p.moved = true;
      setDragId(p.id);
      // The row under the pointer (else the nearer one), and the place among its cards.
      const rects = (['top', 'bottom'] as Row[]).map((row) => ({ row, r: rowRefs[row].current!.getBoundingClientRect() }));
      const hit = rects.find(({ r }) => e.clientY >= r.top && e.clientY <= r.bottom) ?? rects.reduce((a, b) => (Math.abs(e.clientY - (a.r.top + a.r.bottom) / 2) < Math.abs(e.clientY - (b.r.top + b.r.bottom) / 2) ? a : b));
      const centres = [...rowRefs[hit.row].current!.querySelectorAll<HTMLElement>('[data-peek]')]
        .filter((el) => el.dataset.peek !== p.id)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return r.left + r.width / 2;
        });
      const index = centres.filter((c) => c < e.clientX).length;
      if (rowsRef.current[hit.row].indexOf(p.id) !== index) place(p.id, hit.row, index);
    };
    const up = () => {
      const p = press.current;
      press.current = null;
      setDragId(null);
      if (p && !p.moved) onShow(byId.get(p.id)?.edition ?? '');
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.stopImmediatePropagation();
        e.preventDefault();
        done();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key, true);
    };
  });

  const row = (which: Row) => (
    <div className={`tt-peek-row${which === 'bottom' ? ' bottom' : ''}`} ref={rowRefs[which]}>
      <div className="tt-peek-row-name">{which === 'top' ? 'Top of deck' : 'Bottom of deck'}</div>
      {rows[which].map((id, i) => {
        const c = byId.get(id);
        if (!c) return null;
        return (
          <div key={id} className={`tt-peek-card${dragId === id ? ' dragging' : ''}`} data-peek={id}>
            <div
              className="tt-card"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                press.current = { id, x0: e.clientX, y0: e.clientY, moved: false };
              }}
              title="Drag to reorder or to the other row · click to read it"
            >
              <img src={img(c.edition)} alt={nameOf(c)} draggable={false} />
            </div>
            <div className="tt-peek-pos">
              {which === 'top' ? (i === 0 ? 'Top' : `${i + 1}`) : i === rows.bottom.length - 1 ? 'Bottom' : ''}
            </div>
            <button type="button" onClick={() => place(id, which === 'top' ? 'bottom' : 'top', which === 'top' ? rows.bottom.length : rows.top.length)}>
              {which === 'top' ? 'To bottom' : 'Back on top'}
            </button>
          </div>
        );
      })}
      {!rows[which].length && <div className="tt-peek-none">{which === 'bottom' ? 'Drag cards here to put them on the bottom.' : 'None on top.'}</div>}
    </div>
  );

  return (
    <div className="tt-viewer">
      <div className="tt-viewer-box tt-peek">
        <div className="tt-viewer-head">
          <b>Glimpse: the top {cards.length === 1 ? 'card' : `${cards.length} cards`} of your main deck</b>
          <span>Only you see these · the leftmost is the top card</span>
          <button type="button" className="tt-peek-done" onClick={done}>Done</button>
        </div>
        {row('top')}
        {row('bottom')}
      </div>
    </div>
  );
}
