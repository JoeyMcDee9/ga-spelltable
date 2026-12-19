import type { MouseEvent } from 'react';
import type { LifeState, PlayerLife, Side } from './useLife';

interface Props {
  life: LifeState;
  add: (side: Side, n: number) => void;
  /** Which side's bar is green (the other is red). */
  greenSide: Side;
  onChooseChampion: (side: Side) => void;
}

/**
 * Damage counters for both players in a gold-edged band across the top of the table view.
 * Each counts up from zero; under them, each player's bar grows from the centre out toward
 * their edge of the screen, reaching it when the damage reaches their champion's life.
 */
export function LifeCounter({ life, add, greenSide, onChooseChampion, readOnly }: Props & { readOnly?: boolean }) {
  const frac = (p: PlayerLife) => Math.min(1, p.damage / Math.max(1, p.life));
  const colour = (side: Side) => (side === greenSide ? 'green' : 'red');
  return (
    <div className={`life-frame${readOnly ? ' readonly' : ''}`}>
      <div className="life-row">
        <PlayerPanel side="left" p={life.left} add={add} colour={colour('left')} onChoose={onChooseChampion} />
        <div className="life-vs">vs</div>
        <PlayerPanel side="right" p={life.right} add={add} colour={colour('right')} onChoose={onChooseChampion} />
      </div>
      <div className="life-track">
        {(['left', 'right'] as const).map((side) => {
          const p = life[side];
          const segments = { ['--segments' as string]: Math.max(1, p.life) };
          return (
            <div key={side} className={`life-half ${side}`}>
              <div className={`life-fill ${colour(side)}${p.damage >= p.life ? ' full' : ''}`} style={{ width: `${frac(p) * 100}%` }} />
              <div className="life-ticks" style={segments} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface PanelProps {
  side: Side;
  p: PlayerLife;
  add: (side: Side, n: number) => void;
  colour: string;
  onChoose: (side: Side) => void;
}

function PlayerPanel({ side, p, add, colour, onChoose }: PanelProps) {
  // Click the number for +1 damage, right-click for -1; shift for 5 at a time.
  const step = (e: MouseEvent) => (e.shiftKey ? 5 : 1);
  return (
    <div className={`life-player ${side} ${colour}`}>
      <button type="button" className="life-who" onClick={() => onChoose(side)} title="Choose champion (sets the life total)">
        <span className="life-name">{p.name}</span>
        {p.champion ? (
          <span className="life-champion">
            {p.champion.name}
            {p.champion.level !== null && <span className="life-level"> · Lv {p.champion.level}</span>}
          </span>
        ) : (
          <span className="life-champion unset">Choose champion</span>
        )}
      </button>
      <div className="life-controls">
        <button type="button" className="life-btn" onClick={(e) => add(side, -step(e))} aria-label={`${p.name}: remove damage`}>
          −
        </button>
        <button
          type="button"
          className="life-number"
          onClick={(e) => add(side, step(e))}
          onContextMenu={(e) => {
            e.preventDefault();
            add(side, -step(e));
          }}
          title="Click: +1 damage · Right-click: −1 · Shift: ×5"
        >
          <span key={p.damage} className="life-value">{p.damage}</span>
          <span className="life-of">/ {p.life}</span>
        </button>
        <button type="button" className="life-btn" onClick={(e) => add(side, step(e))} aria-label={`${p.name}: add damage`}>
          +
        </button>
      </div>
    </div>
  );
}
