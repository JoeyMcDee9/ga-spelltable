import { useCallback, useEffect, useState } from 'react';

/** The champion a player is on; its life (from the GA API card data) sets the player's life total. */
export interface ChampionPick {
  /** Card key (card id, or "<id>:back"). */
  key: string;
  name: string;
  /** Image path on the API host. */
  img: string;
  level: number | null;
  life: number;
}

export interface PlayerLife {
  name: string;
  /** Damage taken: counts up from zero. */
  damage: number;
  /** Life total: the bar is full (reaches the edge) at this much damage. Set from the champion. */
  life: number;
  champion: ChampionPick | null;
}

export interface LifeState {
  left: PlayerLife;
  right: PlayerLife;
}

export type Side = keyof LifeState;

const KEY = 'archived-historia.life';
const DEFAULTS: LifeState = {
  left: { name: 'Player 1', damage: 0, life: 20, champion: null },
  right: { name: 'Player 2', damage: 0, life: 20, champion: null },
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
  /**
   * Put a player on a champion: their life total becomes its life. Damage is kept, so this
   * also works for levelling up mid-game. `null` clears the champion (the life total stays).
   */
  const setChampion = useCallback((side: Side, champion: ChampionPick | null) => {
    setState((s) => ({ ...s, [side]: { ...s[side], champion, life: champion ? champion.life : s[side].life } }));
  }, []);
  /** New game: damage back to zero (names and life totals are kept). */
  const reset = useCallback(() => {
    setState((s) => ({ left: { ...s.left, damage: 0 }, right: { ...s.right, damage: 0 } }));
  }, []);

  return { life: state, add, set, setChampion, reset };
}
