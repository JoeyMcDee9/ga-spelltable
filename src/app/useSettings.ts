import { useEffect, useState } from 'react';
import type { Resolution } from '../camera/useCamera';

export interface Settings {
  mirrored: boolean;
  showOutlines: boolean;
  resolution: Resolution;
  sidebarSide: 'left' | 'right';
  showLife: boolean;
  /** Whose life bar is green (the other is red). */
  greenSide: 'left' | 'right';
}

const KEY = 'archived-historia.settings';
const DEFAULTS: Settings = { mirrored: false, showOutlines: true, resolution: 1080, sidebarSide: 'right', showLife: true, greenSide: 'left' };

/** App settings, kept in localStorage. */
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return DEFAULTS;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(settings)), [settings]);
  const update = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));
  return [settings, update] as const;
}
