import { useEffect, useRef, useState } from 'react';
import { deckSize, parseDeckList, type CardLookup } from './deckList';
import { newCardId } from './table';
import { CardBack } from './Tabletop';
import { sleeveFromFile, type TableHook } from './useTable';

const SAMPLE = `# Material Deck
1 Spark Alight
1 Lorraine, Wandering Warrior

# Main Deck
4 Spirit of Fire
…`;

/** Decks (import, pick, delete), a new game, and the card back. */
export function DeckPanel({ table, lookup, onClose }: { table: TableHook; lookup: CardLookup; onClose: () => void }) {
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const sleeveRef = useRef<HTMLInputElement>(null);

  // A two-click confirm ("click again") that cancels itself.
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(null), 3000);
    return () => clearTimeout(t);
  }, [confirm]);
  const sure = (id: string, run: () => void) => {
    if (confirm === id) {
      setConfirm(null);
      run();
    } else setConfirm(id);
  };
  const inGame = table.side.field.length + table.side.hand.length + table.side.main.length > 0;

  const importDeck = () => {
    const parsed = parseDeckList(text, lookup);
    const cards = deckSize(parsed.main) + deckSize(parsed.material);
    if (!cards) return setProblem(parsed.unknown.length ? `No cards found. Unknown: ${parsed.unknown.slice(0, 3).join('; ')}` : 'Paste a deck list first.');
    const deck = { id: newCardId(), name: name.trim() || parsed.name || `Deck ${table.decks.length + 1}`, text, material: parsed.material, main: parsed.main };
    table.saveDeck(deck);
    table.newGame(deck);
    setText('');
    setName('');
    setProblem(parsed.unknown.length ? `Imported. These lines weren't cards and were left out: ${parsed.unknown.join('; ')}` : null);
    if (!parsed.unknown.length) onClose();
  };

  return (
    <div className="settings tt-decks" role="dialog" aria-label="Decks">
      <div className="settings-head">
        <b>Decks</b>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </div>

      {table.deck && (
        <div className="tt-row">
          <span>
            Playing <b>{table.deck.name}</b>
          </span>
          <button type="button" onClick={() => (inGame ? sure('restart', () => table.newGame()) : table.newGame())}>
            {confirm === 'restart' ? 'Click again to restart' : 'New game'}
          </button>
        </div>
      )}

      {table.decks.length > 0 && (
        <div className="tt-deck-list">
          {table.decks.map((d) => (
            <div key={d.id} className={`tt-deck${table.deck?.id === d.id ? ' active' : ''}`}>
              <div>
                <b>{d.name}</b>
                <span>
                  {deckSize(d.material)} material · {deckSize(d.main)} main
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (inGame) sure(`play-${d.id}`, () => (table.newGame(d), onClose()));
                  else (table.newGame(d), onClose());
                }}
              >
                {confirm === `play-${d.id}` ? 'Click again' : 'Play'}
              </button>
              <button type="button" className="tt-del" onClick={() => sure(`del-${d.id}`, () => table.deleteDeck(d.id))} title="Delete this deck">
                {confirm === `del-${d.id}` ? 'Delete?' : '×'}
              </button>
            </div>
          ))}
        </div>
      )}

      <label>
        Import a deck list
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={SAMPLE} rows={7} spellCheck={false} />
      </label>
      <p className="hint">Paste an Omnidex list (from shoutatyourdecks.com, or ga-scanner's Copy deck list), or any "4 Card Name" lines.</p>
      <div className="tt-row">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Deck name (optional)" />
        <button type="button" onClick={() => fileRef.current?.click()}>Open file…</button>
      </div>
      <button type="button" className="tt-import" onClick={importDeck}>
        Import and play
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".txt,text/plain"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setText(await f.text());
          if (!name) setName(f.name.replace(/\.[^.]+$/, ''));
        }}
      />
      {problem && <p className="hint tt-problem">{problem}</p>}

      <div className="tt-sleeve">
        <div className="tt-sleeve-preview">
          <CardBack sleeve={table.sleeve} />
        </div>
        <div>
          <b>Card back (sleeve)</b>
          <p className="hint">{table.sleeve ? "Your own picture, cropped to card shape." : 'The Grand Archive back. Choose any picture to use your own sleeve.'}</p>
          <div className="tt-row">
            <button type="button" onClick={() => sleeveRef.current?.click()}>Choose image…</button>
            {table.sleeve && <button type="button" onClick={() => table.setSleeve(null)}>Use the Grand Archive back</button>}
          </div>
        </div>
      </div>
      <input
        ref={sleeveRef}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            table.setSleeve(await sleeveFromFile(f));
          } catch {
            setProblem("That picture couldn't be read.");
          }
        }}
      />
    </div>
  );
}
