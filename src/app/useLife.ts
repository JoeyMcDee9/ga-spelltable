import { useCallback, useEffect, useState } from 'react';

export interface PlayerLife {
  name: string;
  /** Damage taken: counts up from zero. */
  damage: number;
  /** The champion's life: the bar is full (meets the centre) at this much damage. */
  life: number;
}

export interface LifeState {
  left: PlayerLife;
  right: PlayerLife;
}

export type Side = keyof LifeState;

const KEY = 'archived-historia.life';
const DEFAULTS: LifeState = {
  left: { name: 'Player 1', damage: 0, life: 20 },
  right: { name: 'Player 2', damage: 0, life: 20 },
};
const MAX_DAMAGE = 999;

/** Both players' damage counters, kept in localStorage so a page reload mid-stream loses nothing. */
export function useLife() {
  const [state, setState] = useState<LifeState>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<LifeState>;
      return { left: { ...DEFAULTS.left, ...saved.left }, right: { ...DEFAULTS.right, ...saved.right } };
    } catch {
      return DEFAULTS;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(state)), [state]);

  const add = useCallback((side: Side, n: number) => {
    setState((s) => ({ ...s, [side]: { ...s[side], damage: Math.max(0, Math.min(MAX_DAMAGE, s[side].damage + n)) } }));
  }, []);
  const set = useCallback((side: Side, patch: Partial<PlayerLife>) => {
    setState((s) => ({ ...s, [side]: { ...s[side], ...patch } }));
  }, []);
  /** New game: damage back to zero (names and life totals are kept). */
  const reset = useCallback(() => {
    setState((s) => ({ left: { ...s.left, damage: 0 }, right: { ...s.right, damage: 0 } }));
  }, []);

  return { life: state, add, set, reset };
}
