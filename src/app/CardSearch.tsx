import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { titleCase } from '../data/cardMeta';
import { IMAGE_HOST } from '../recog/match/loadMatcher';
import type { ShownCard } from './useClickScan';

interface Props {
  search: (query: string) => ShownCard[];
  onPick: (card: ShownCard) => void;
  onClose: () => void;
  placeholder?: string;
  /** Shown while nothing is typed and there are no results. */
  hint?: string;
  /** On the virtual tabletop: each result gets an "Add to field" button (also Shift+Enter). */
  onAdd?: (card: ShownCard) => void;
}

/** Look a card up by name: type, then click a result or use ↑/↓ and Enter. Esc closes. */
export function CardSearch({ search, onPick, onClose, placeholder = 'Card name…', hint = "Type part of a card's name. ↑/↓ and Enter to pick.", onAdd }: Props) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const results = useMemo(() => search(query), [search, query]);
  const list = useRef<HTMLUListElement>(null);
  /** The card just added to the field, for a moment's "Added" on its button. */
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(null), 1200);
    return () => clearTimeout(t);
  }, [added]);
  const add = (card: ShownCard) => {
    onAdd?.(card);
    setAdded(card.key);
  };

  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      setSelected((i) => Math.min(i + 1, results.length - 1));
      e.preventDefault();
    } else if (e.key === 'ArrowUp') {
      setSelected((i) => Math.max(i - 1, 0));
      e.preventDefault();
    } else if (e.key === 'Enter' && e.shiftKey && onAdd && results[selected]) {
      add(results[selected]);
      e.preventDefault();
    } else if (e.key === 'Enter' && results[selected]) {
      onPick(results[selected]);
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  return (
    <div className="card-search">
      <div className="search-box">
        <SearchIcon />
        <input
          autoFocus
          type="search"
          placeholder={placeholder}
          aria-label={placeholder.replace(/…$/, '')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="search-close" onClick={onClose} title="Close (Esc)">
          ×
        </button>
      </div>
      {results.length === 0 && query.trim() === '' ? (
        <div className="search-hint">{hint}</div>
      ) : results.length === 0 ? (
        <div className="search-hint">No cards match “{query.trim()}”.</div>
      ) : (
        <ul className="search-results" ref={list}>
          {results.map((card, i) => (
            <li key={card.key} className={onAdd ? 'with-add' : undefined}>
              <button
                type="button"
                className={i === selected ? 'selected' : undefined}
                onClick={() => onPick(card)}
                onMouseMove={() => setSelected(i)}
              >
                <img src={IMAGE_HOST + card.entry.img} alt="" loading="lazy" />
                <span className="result-text">
                  <span className="result-name">{card.entry.n}</span>
                  <span className="result-type">{typeLine(card)}</span>
                </span>
              </button>
              {onAdd && (
                <button
                  type="button"
                  className={`result-add${added === card.key ? ' done' : ''}`}
                  onClick={() => add(card)}
                  // Typing and ↑/↓ carry on in the search box.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setSelected(i)}
                  title="Put this card face up on your field (Shift+Enter)"
                >
                  {added === card.key ? 'Added ✓' : '+ Field'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function typeLine(card: ShownCard): string {
  const m = card.meta;
  if (!m) return card.entry.side === 'back' ? 'Back face' : '';
  const champion = m.ty.includes('CHAMPION') ? [m.lv !== null ? `Lv ${m.lv}` : '', m.li !== null ? `${m.li} life` : ''] : [];
  const parts = [m.el.filter((e) => e !== 'NORM').map(titleCase).join(' '), m.cl.map(titleCase).join(' '), m.ty.map(titleCase).join(' '), ...champion];
  return parts.filter(Boolean).join(' · ') + (card.entry.side === 'back' ? ' (back face)' : '');
}

export function SearchIcon() {
  return (
    <svg className="search-icon" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M12.6 12.6 17 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
