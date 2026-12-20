import type React from 'react';
import type { CameraState, Resolution } from '../camera/useCamera';
import type { LifeState, PlayerLife, Side } from './useLife';
import type { Settings } from './useSettings';

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  camera: CameraState;
  life: LifeState;
  setLife: (side: Side, patch: Partial<PlayerLife>) => void;
  resetLife: () => void;
  onChooseChampion: (side: Side) => void;
  onClose: () => void;
  /** Back to the home screen (mode picker). */
  onHome?: () => void;
  /** Multiplayer keeps life in the shared game, so it hides this panel's life section. */
  lifeSection?: boolean;
  /** Extra section(s) shown above the keys hint. */
  extra?: React.ReactNode;
  /** Replaces the keys hint at the bottom. */
  hint?: React.ReactNode;
}

/** Off-stream controls (toggle with H). */
export function SettingsPanel({ settings, update, camera, life, setLife, resetLife, onChooseChampion, onClose, onHome, lifeSection = true, extra, hint }: Props) {
  return (
    <div className="settings" onClick={(e) => e.stopPropagation()}>
      <div className="settings-head">
        <strong>Settings</strong>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </div>
      <label>
        Camera
        <select value={camera.activeDeviceId ?? ''} onChange={(e) => void camera.start(e.target.value)}>
          {camera.devices.length === 0 && <option value="">(none found)</option>}
          {camera.devices.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>
          ))}
        </select>
      </label>
      <label>
        Resolution
        <select value={settings.resolution} onChange={(e) => update({ resolution: Number(e.target.value) as Resolution })}>
          <option value={720}>720p</option>
          <option value={1080}>1080p</option>
          <option value={2160}>4K (if the camera has it)</option>
        </select>
      </label>
      <label>
        Sidebar
        <select value={settings.sidebarSide} onChange={(e) => update({ sidebarSide: e.target.value as Settings['sidebarSide'] })}>
          <option value="right">Right</option>
          <option value="left">Left</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.mirrored} onChange={(e) => update({ mirrored: e.target.checked })} />
        Mirror video
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.showOutlines} onChange={(e) => update({ showOutlines: e.target.checked })} />
        Outline scanned cards
      </label>
      <label>
        Card finding
        <select value={settings.detection} onChange={(e) => update({ detection: e.target.value as Settings['detection'] })}>
          <option value="classic">Classic (edges and outlines)</option>
          <option value="border">Black border search (experimental)</option>
        </select>
      </label>
      {lifeSection && (
      <div className="settings-section">
        <label className="check">
          <input type="checkbox" checked={settings.showLife} onChange={(e) => update({ showLife: e.target.checked })} />
          Life counter
        </label>
        {(['left', 'right'] as const).map((side) => (
          <div key={side} className="life-player-setting">
          <div className="life-setting">
            <input
              aria-label={`${side} player name`}
              value={life[side].name}
              maxLength={24}
              onChange={(e) => setLife(side, { name: e.target.value })}
            />
            <label className="inline">
              Life
              <input
                type="number"
                min={1}
                max={99}
                value={life[side].life}
                onChange={(e) => setLife(side, { life: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })}
              />
            </label>
            <span className={`swatch ${settings.greenSide === side ? 'green' : 'red'}`} />
          </div>
          <button type="button" className="champion-btn" onClick={() => onChooseChampion(side)}>
            {life[side].champion ? (
              <>
                Champion: <strong>{life[side].champion.name}</strong>
                {life[side].champion.life !== life[side].life && <span className="muted"> (life changed by hand)</span>}
              </>
            ) : (
              'Choose champion…'
            )}
          </button>
          </div>
        ))}
        <p className="hint">The champion sets the life total. You can still change the number by hand.</p>
        <div className="settings-buttons">
          <button type="button" onClick={() => update({ greenSide: settings.greenSide === 'left' ? 'right' : 'left' })}>Swap colours</button>
          <button type="button" onClick={resetLife}>New game (damage to 0)</button>
        </div>
      </div>
      )}
      {extra}
      {hint ?? (
      <p className="hint">
        Keys: <kbd>H</kbd> settings · <kbd>Esc</kbd> clear card · <kbd>Q</kbd>/<kbd>A</kbd> left player ±1 damage · <kbd>P</kbd>/<kbd>L</kbd> right player ±1 (hold <kbd>Shift</kbd> for 5). You can also click a counter (+1) or right-click it (−1). For OBS, capture this window; add <code>?layout=1080p</code> to the address for a fixed 1920×1080 page.
      </p>
      )}
      {onHome && (
        <button type="button" className="settings-home" onClick={onHome}>
          ← Main menu
        </button>
      )}
    </div>
  );
}
