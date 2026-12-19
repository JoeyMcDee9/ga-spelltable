import { useEffect, useRef, useState } from 'react';
import { DICE, MAX_PICK, type Roll } from './protocol';

interface Props {
  disabled: boolean;
  onRoll: (kind: Roll['kind'], max: number) => void;
}

/** Dice and random-number menu, opened from the button next to the chat's Send. */
export function DiceMenu({ disabled, onRoll }: Props) {
  const [open, setOpen] = useState(false);
  const [max, setMax] = useState('10');
  const box = useRef<HTMLDivElement>(null);

  // Close on a click outside or Escape.
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  const n = Number(max);
  const validMax = Number.isInteger(n) && n >= 2 && n <= MAX_PICK;

  const roll = (kind: Roll['kind'], value: number) => {
    onRoll(kind, value);
    setOpen(false);
  };
  const pick = () => {
    if (validMax) roll('number', n);
  };

  return (
    <div className="dice-anchor" ref={box}>
      <button
        type="button"
        className={`dice-btn${open ? ' active' : ''}`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        title="Roll dice or pick a random number"
        aria-label="Dice and random number"
        aria-expanded={open}
      >
        <DieIcon />
      </button>
      {open && (
        <div className="dice-pop" role="dialog" aria-label="Dice and random number">
          <div className="dice-title">Roll a die</div>
          <div className="dice-grid">
            {DICE.map((d) => (
              <button key={d} type="button" className="dice-die" onClick={() => roll('die', d)}>
                D{d}
              </button>
            ))}
          </div>
          <div className="dice-title">Random number</div>
          {/* Not a <form>: this sits inside the chat's form, and forms can't nest. */}
          <div className="dice-rng">
            <span>1 to</span>
            <input
              type="number"
              inputMode="numeric"
              min={2}
              max={MAX_PICK}
              value={max}
              onChange={(e) => setMax(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault(); // don't send the chat message
                  pick();
                }
              }}
              aria-label="Highest number"
            />
            <button type="button" disabled={!validMax} onClick={pick}>
              Pick
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function DieIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="8.5" cy="8.5" r="1.6" fill="currentColor" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
      <circle cx="15.5" cy="15.5" r="1.6" fill="currentColor" />
    </svg>
  );
}
