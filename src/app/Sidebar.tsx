import { useEffect, useState, type ReactNode } from 'react';
import type { CameraState } from '../camera/useCamera';
import { titleCase } from '../data/cardMeta';
import { IMAGE_HOST } from '../recog/match/loadMatcher';
import type { Confidence } from '../recog/match/types';
import { CameraMenu, GearIcon } from './CameraMenu';
import { CardSearch, SearchIcon } from './CardSearch';
import { championFromCard } from './ChampionPicker';
import type { LifeState, Side } from './useLife';
import { RulesText } from './RulesText';
import type { SeenPile, ShownCard } from './useClickScan';

interface Props {
  current: ShownCard | null;
  confidence: Confidence | null;
  alternatives: ShownCard[];
  history: ShownCard[];
  ready: boolean;
  loadError: string | null;
  onShow: (card: ShownCard, correction?: boolean) => void;
  search: (query: string) => ShownCard[];
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  /** Camera picker; left out where there's no camera (spectators). */
  camera?: CameraState;
  onOpenSettings?: () => void;
  life: LifeState;
  /** "Set as champion" buttons; left out where you can't change the life band (spectators). */
  onSetChampion?: (side: Side, card: ShownCard) => void;
  /** More buttons beside the camera button (multiplayer: microphone). */
  extraTools?: ReactNode;
  /** Shown under the card area (multiplayer: the chat log). */
  footer?: ReactNode;
  /** How the last scan found its card ("Border search · 34 ms"). */
  scanInfo?: string | null;
  /** On the virtual tabletop: put a card (from search or the card view) on your field. */
  onAddToTable?: (card: ShownCard) => void;
  /** Another player's graveyard or banishment (clicked on their virtual tabletop), to look through. */
  pile?: SeenPile | null;
}

const imageOf = (c: ShownCard) => IMAGE_HOST + c.entry.img;

export function Sidebar(props: Props) {
  const { current, confidence, alternatives, history, ready, loadError, onShow, search, searchOpen, setSearchOpen } = props;
  // A pick replaces an unsure scan result in the history, like a "Did you mean" pick.
  const pick = (card: ShownCard) => {
    onShow(card, confidence === 'possible');
    setSearchOpen(false);
  };
  return (
    <aside className="sidebar">
      {!searchOpen && (
        <div className="sidebar-tools">
          <button type="button" className="search-open" onClick={() => setSearchOpen(true)} disabled={!ready} title="Look up a card by name (/)">
            <SearchIcon />
            Search cards
            <kbd>/</kbd>
          </button>
          {props.camera && <CameraMenu camera={props.camera} />}
          {props.extraTools}
          {props.onOpenSettings && (
            <button type="button" className="tool-btn" onClick={props.onOpenSettings} title="Settings (H)">
              <GearIcon />
            </button>
          )}
        </div>
      )}
      <div className="sidebar-main">
        {ready && searchOpen ? (
          <CardSearch
            search={search}
            onPick={pick}
            onClose={() => setSearchOpen(false)}
            onAdd={props.onAddToTable}
            hint={props.onAddToTable ? "Type part of a card's name. Enter shows it; + Field (Shift+Enter) puts it on your tabletop." : undefined}
          />
        ) : loadError ? (
          <div className="empty error">{loadError}</div>
        ) : !ready ? (
          <div className="empty">Loading card recognition…</div>
        ) : current ? (
          <CardView card={current} life={props.life} onSetChampion={props.onSetChampion} onAddToTable={props.onAddToTable} />
        ) : (
          <div className="empty">Click a card on the table to see it here, or search for it by name.</div>
        )}
        {!searchOpen && confidence === 'possible' && alternatives.length > 0 && (
          <div className="alternatives">
            <div className="label">Not it? Did you mean</div>
            <div className="alt-list">
              {alternatives.map((a) => (
                <button key={a.key} type="button" onClick={() => onShow(a, true)} title={a.entry.n}>
                  <img src={imageOf(a)} alt={a.entry.n} loading="lazy" />
                  <span>{a.entry.n}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!searchOpen && current && props.scanInfo && <div className="scan-info">Found by {props.scanInfo}</div>}
        {!searchOpen && props.pile && <PileList pile={props.pile} current={current} onShow={onShow} />}
      </div>
      {history.length > 1 && (
        <div className="history">
          {history.map((h) => (
            <button key={h.key} type="button" className={h.key === current?.key ? 'active' : undefined} onClick={() => onShow(h)} title={h.entry.n}>
              <img src={imageOf(h)} alt={h.entry.n} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {props.footer}
    </aside>
  );
}

/** Another player's graveyard or banishment, top card first: click one to read it. Face-down cards stay unnamed. */
function PileList({ pile, current, onShow }: { pile: SeenPile; current: ShownCard | null; onShow: (card: ShownCard) => void }) {
  const n = pile.cards.length;
  return (
    <div className="pile-list">
      <div className="label">
        {pile.zone === 'graveyard' ? 'Graveyard' : 'Banishment'} · {n} {n === 1 ? 'card' : 'cards'} · top first
      </div>
      <div className="pile-grid">
        {pile.cards.map((c, i) =>
          c ? (
            <button key={i} type="button" className={c.key === current?.key ? 'active' : undefined} onClick={() => onShow(c)} title={c.entry.n}>
              <img src={imageOf(c)} alt={c.entry.n} loading="lazy" />
            </button>
          ) : (
            <div key={i} className="pile-hidden" title="Banished face down: only its owner sees it">
              Face down
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function CardView({
  card,
  life,
  onSetChampion,
  onAddToTable,
}: {
  card: ShownCard;
  life: LifeState;
  onSetChampion?: (side: Side, card: ShownCard) => void;
  onAddToTable?: (card: ShownCard) => void;
}) {
  const m = card.meta;
  const champion = championFromCard(card);
  const typeLine = m ? [m.ty.map(titleCase).join(' '), m.st.length ? `— ${m.st.map(titleCase).join(' ')}` : ''].join(' ').trim() : '';
  const stats: [string, number | null][] = m
    ? [
        ['Level', m.lv],
        ['Power', m.pw],
        ['Life', m.li],
        ['Durability', m.du],
      ]
    : [];
  return (
    <div className="card-view">
      <img key={card.entry.e} className="card-image" src={imageOf(card)} alt={card.entry.n} />
      <div className="card-head">
        <h2>{card.entry.n}</h2>
        {m && (m.cm !== null || m.cr !== null) && (
          <div className="costs">
            {m.cm !== null && <span className="cost memory" title="Memory cost">{m.cm}</span>}
            {m.cr !== null && <span className="cost reserve" title="Reserve cost">{m.cr}</span>}
          </div>
        )}
      </div>
      {m && (
        <>
          <div className="type-line">{typeLine}</div>
          <div className="tags">
            {m.el.map((e) => (
              <span key={e} className={`tag el-${e.toLowerCase()}`}>{titleCase(e)}</span>
            ))}
            {m.cl.map((c) => (
              <span key={c} className="tag">{titleCase(c)}</span>
            ))}
          </div>
          {stats.some(([, v]) => v !== null) && (
            <div className="stats">
              {stats.map(([k, v]) => v !== null && (
                <div key={k} className="stat">
                  <span className="stat-value">{v}</span>
                  <span className="stat-name">{k}</span>
                </div>
              ))}
            </div>
          )}
          {m.tx && <RulesText text={m.tx} />}
          {onAddToTable && <AddToTable card={card} onAdd={onAddToTable} />}
          {champion && onSetChampion && (
            <div className="set-champion">
              <span className="label">Set as champion for</span>
              {(['left', 'right'] as const).map((side) => {
                const on = life[side].champion?.key === champion.key;
                return (
                  <button key={side} type="button" className={on ? 'on' : undefined} disabled={on} onClick={() => onSetChampion(side, card)}>
                    {on ? '✓ ' : ''}
                    {life[side].name}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** "Add to my field" for the card shown, with a moment's confirmation. */
function AddToTable({ card, onAdd }: { card: ShownCard; onAdd: (card: ShownCard) => void }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1200);
    return () => clearTimeout(t);
  }, [done]);
  useEffect(() => setDone(false), [card.key]);
  return (
    <div className="set-champion add-to-table">
      <button
        type="button"
        className={done ? 'on' : undefined}
        onClick={() => {
          onAdd(card);
          setDone(true);
        }}
        title="Put this card face up on your virtual tabletop's field"
      >
        {done ? 'Added to your field ✓' : '+ Add to my field'}
      </button>
    </div>
  );
}
