import { useEffect, useRef, useState, type DragEvent } from 'react';
import { deckPartFor, deckSetup, deckSize, moveCopies, setupFromList, type CardLookup, type DeckPart, type DeckSetup } from './deckList';
import type { DeckEntry } from './table';
import type { SavedDeck } from './useTable';

const PART_NAMES: Record<DeckPart, string> = { material: 'Material deck', main: 'Main deck', side: 'Sideboard' };

/**
 * Before a new game: the deck on top (material and main decks), the sideboard below. Click or
 * drag a card to move a copy between them (Shift-click moves every copy). Start game sets the
 * table up with the deck as it is then, and the deck remembers it for its next game.
 */
export function DeckSetupPanel(props: {
  deck: SavedDeck;
  lookup: CardLookup;
  img: (edition: string) => string;
  /** Shown at the top, e.g. lines of an import that weren't cards. */
  notice?: string | null;
  /** A game is on the table: starting ends it. */
  inGame: boolean;
  onShow: (edition: string) => void;
  onStart: (setup: DeckSetup) => void;
  onCancel: () => void;
}) {
  const { deck, lookup, img, notice, inGame, onShow, onStart, onCancel } = props;
  const [setup, setSetup] = useState<DeckSetup>(() => deckSetup(deck, lookup));
  const [over, setOver] = useState<DeckPart | null>(null);
  const drag = useRef<{ key: string; from: DeckPart } | null>(null);
  const cards = deckSize(setup.material) + deckSize(setup.main);

  const nameOf = (c: DeckEntry) => lookup.byEdition.get(c.edition)?.n ?? 'Card';
  /** Out of the deck to the sideboard, or from the sideboard to its place in the deck. */
  const destination = (key: string, from: DeckPart): DeckPart => (from === 'side' ? deckPartFor(lookup.meta.cards[key]) : 'side');
  const move = (key: string, from: DeckPart, to: DeckPart = destination(key, from), n = 1) => setSetup((s) => moveCopies(s, key, from, to, n));

  const start = () => cards > 0 && onStart(setup);
  const startRef = useRef(start);
  startRef.current = start;

  // Enter starts, Escape cancels. Nothing else reaches the table while this is open.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Enter') startRef.current();
      else if (e.key === 'Escape') onCancel();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onCancel]);

  const dropOn = (part: DeckPart) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag.current || drag.current.from === part) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver(part);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === part ? null : o));
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const d = drag.current;
      drag.current = null;
      setOver(null);
      if (d) move(d.key, d.from, part);
    },
  });

  const row = (part: DeckPart) => (
    <div className={`tt-setup-row ${part}${over === part ? ' over' : ''}`} data-part={part} {...dropOn(part)}>
      <div className="tt-setup-row-name">
        {PART_NAMES[part]} · {deckSize(setup[part])}
      </div>
      {setup[part].map((c) => (
        <button
          key={c.key}
          type="button"
          className="tt-setup-card"
          data-key={c.key}
          draggable
          onDragStart={(e) => {
            drag.current = { key: c.key, from: part };
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', nameOf(c));
          }}
          onDragEnd={() => ((drag.current = null), setOver(null))}
          onClick={(e) => move(c.key, part, undefined, e.shiftKey ? c.qty : 1)}
          onContextMenu={(e) => (e.preventDefault(), onShow(c.edition))}
          title={`${nameOf(c)}\nClick: ${part === 'side' ? 'put one in the deck' : 'move one to the sideboard'} · Shift-click: all ${c.qty} · right-click: read it`}
        >
          <img src={img(c.edition)} alt={nameOf(c)} draggable={false} />
          {c.qty > 1 && <span className="tt-setup-qty">×{c.qty}</span>}
        </button>
      ))}
      {!setup[part].length && (
        <div className="tt-peek-none">{part === 'side' ? 'Click or drag cards here to take them out of the deck.' : 'No cards.'}</div>
      )}
    </div>
  );

  return (
    <div className="tt-viewer tt-setup-overlay">
      <div className="tt-viewer-box tt-setup" role="dialog" aria-label="Deck check">
        <div className="tt-viewer-head">
          <b>New game: {deck.name}</b>
          <span>Click a card to move one copy between the deck and the sideboard · Shift-click moves all · right-click reads it</span>
          <button type="button" className="close" onClick={onCancel} aria-label="Cancel">×</button>
        </div>
        {notice && <p className="hint tt-problem">{notice}</p>}
        <div className="tt-setup-deck">
          {row('material')}
          {row('main')}
        </div>
        {row('side')}
        <div className="tt-setup-foot">
          <button type="button" onClick={() => setSetup(setupFromList(deck.text, lookup))} title="Put every card back where the imported list had it">
            Reset to list
          </button>
          <span className="hint">{inGame ? 'Starting ends the game on the table.' : 'Your champion goes out when you start.'}</span>
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="button" className="tt-setup-start" onClick={start} disabled={!cards}>Start game</button>
        </div>
      </div>
    </div>
  );
}
