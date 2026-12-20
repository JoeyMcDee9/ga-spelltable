import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { IMAGE_HOST } from '../recog/match/loadMatcher';
import { DeckPanel } from './DeckPanel';
import { DEFAULT_BACK, HAND_STRIP, MEMORY, SLOTS, STREAM_H, STREAM_W, memoryX } from './layout';
import { PeekPanel } from './PeekPanel';
import type { StageMarker } from '../app/VideoStage';
import type { CardLookup } from './deckList';
import { BOARD_H, BOARD_W, CARD_H, CARD_W, PILES, ZONE_NAMES, type PileZone, type TCard, type Zone } from './table';
import type { TableHook } from './useTable';
import './tabletop.css';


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
}

export function Tabletop({ table, lookup, lookupError, onShowCard, markers, onPoint }: Props) {
  const { side, dispatch, sleeve } = table;
  const wrapRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ k: 1, x: 0, y: 0 });
  const [drag, setDrag] = useState<(Grab & { x: number; y: number }) | null>(null);
  const [viewer, setViewer] = useState<PileZone | null>(null);
  const [decksOpen, setDecksOpen] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** The main deck's right-click menu, at a point in the board area; `glimpse`: only the Glimpse row (from the deck's Glimpse button). */
  const [menu, setMenu] = useState<{ x: number; y: number; glimpse?: boolean } | null>(null);
  const [peekCount, setPeekCount] = useState(3);
  /** Cards being looked at from the top of the main deck (top first). */
  const [peek, setPeek] = useState<string[] | null>(null);
  const pending = useRef<(Grab & { x0: number; y0: number }) | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  // The board keeps its proportions and fills the space it has.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const k = Math.min(el.clientWidth / BOARD_W, el.clientHeight / BOARD_H);
      setFit({ k, x: (el.clientWidth - BOARD_W * k) / 2, y: (el.clientHeight - BOARD_H * k) / 2 });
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

  const draw = useCallback(
    (n: number) => {
      if (!side.main.length) return setToast('Your main deck is empty.');
      dispatch({ t: 'draw', n });
      setToast(n === 1 ? 'Drew a card' : `Drew ${Math.min(n, side.main.length)} cards`);
    },
    [dispatch, side.main.length],
  );

  // Keys: 1–9 draw that many; with the pointer on a card, F flips it and R rests it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || peek) return;
      if (menu) {
        if (e.key === 'Escape') {
          setMenu(null);
          e.stopImmediatePropagation();
        }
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
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [draw, dispatch, hoverId, viewer, decksOpen, peek, menu]);

  // The menu closes on a press anywhere else.
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.tt-menu')) setMenu(null);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [menu]);

  const lookAtTop = (n: number) => {
    setMenu(null);
    const count = Math.max(1, Math.min(n, side.main.length));
    if (!side.main.length) return setToast('Your main deck is empty.');
    setPeek(side.main.slice(-count).reverse().map((c) => c.id));
  };

  const click = useCallback(
    (g: Grab) => {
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
    [dispatch],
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
    const r = e.currentTarget.getBoundingClientRect();
    pending.current = { card, from, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height, w: r.width, h: r.height, x0: e.clientX, y0: e.clientY };
  };
  const hover = (card: TCard) => ({
    onPointerEnter: () => setHoverId(card.id),
    onPointerLeave: () => setHoverId((h) => (h === card.id ? null : h)),
  });

  const face = (c: TCard, { back = false } = {}) =>
    back ? (
      <CardBack sleeve={sleeve} />
    ) : (
      <>
        <img src={img(c.edition)} alt={nameOf(c)} draggable={false} />
        {c.faceDown && <span className="tt-hidden" title="Face down: only you see it">Face down</span>}
      </>
    );

  const dragging = drag?.card.id;

  return (
    <div className="tabletop">
      <div className="tt-board-wrap" ref={wrapRef}>
        <div
          className="tt-board"
          ref={boardRef}
          data-drop="field"
          style={{ width: BOARD_W, height: BOARD_H, transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.k})` }}
          onContextMenu={(e) => {
            if (!onPoint) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            const k = r.width / BOARD_W;
            onPoint(Math.min(1, Math.max(0, (e.clientX - r.left) / k / STREAM_W)), Math.min(1, Math.max(0, (e.clientY - r.top) / k / STREAM_H)));
          }}
        >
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
                <div key={c.id} className="tt-card" data-card={c.id} style={{ left: memoryX(i, side.memory.length) - MEMORY.x, top: 0 }} onPointerDown={(e) => grab(e, c, 'memory')} {...hover(c)}>
                  {face(c)}
                </div>
              ),
            )}
            <div className="tt-label">
              Memory <b>{side.memory.length}</b>
            </div>
          </div>

          {side.field.map((c) =>
            c.id === dragging ? null : (
              <div
                key={c.id}
                className={`tt-card tt-field${c.rested ? ' rested' : ''}${hoverId === c.id ? ' hover' : ''}`}
                data-card={c.id}
                style={{ left: c.x, top: c.y }}
                onPointerDown={(e) => grab(e, c, 'field')}
                {...hover(c)}
              >
                {face(c)}
              </div>
            ),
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
          {side.field.some((c) => c.rested) && (
            <button type="button" onClick={() => dispatch({ t: 'wakeAll' })} title="Wake every rested card">Wake all</button>
          )}
          <span className="tt-keys">1–9 draw · F flip · R rest · drag to move</span>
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

        {decksOpen && lookup && <DeckPanel table={table} lookup={lookup} onClose={() => setDecksOpen(false)} />}
        {toast && <div className="toast">{toast}</div>}
      </div>

      <Hand
        cards={side.hand}
        dragging={dragging}
        hoverId={hoverId}
        face={face}
        grab={grab}
        hover={hover}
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
    </div>
  );
}

function Hand(props: {
  cards: TCard[];
  dragging: string | undefined;
  hoverId: string | null;
  face: (c: TCard) => React.ReactNode;
  grab: (e: ReactPointerEvent<HTMLElement>, card: TCard, from: Zone) => void;
  hover: (c: TCard) => { onPointerEnter: () => void; onPointerLeave: () => void };
  markers?: StageMarker[];
  onPoint?: (x: number) => void;
}) {
  const { cards, dragging, hoverId, face, grab, hover, markers, onPoint } = props;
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
          title="Drag to play · F: play it face down"
          {...hover(c)}
        >
          {face(c)}
        </div>
      ))}
      {!cards.length && <div className="tt-hand-empty">Your hand is empty. Keys 1–9 draw that many cards.</div>}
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
