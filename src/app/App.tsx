import { useEffect, useState } from 'react';
import { useCamera } from '../camera/useCamera';
import { LifeCounter } from './LifeCounter';
import { SettingsPanel } from './SettingsPanel';
import { Sidebar } from './Sidebar';
import { useClickScan } from './useClickScan';
import { useLife } from './useLife';
import { useSettings } from './useSettings';
import { VideoStage } from './VideoStage';

export function App() {
  const [settings, update] = useSettings();
  const camera = useCamera(settings.resolution);
  const { state, scan, show, search, clear, dismissMessage } = useClickScan();
  const { life, add, set, reset } = useLife();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      const n = e.shiftKey ? 5 : 1;
      // Card search: / or Ctrl+F.
      if (e.key === '/' || ((e.ctrlKey || e.metaKey) && k === 'f')) {
        setSearchOpen(true);
        e.preventDefault();
      } else if (e.ctrlKey || e.metaKey || e.altKey) return;
      else if (k === 'h') setSettingsOpen((o) => !o);
      // Damage: Q / A for the left player, P / L for the right (Shift: 5 at a time).
      else if (k === 'q') add('left', n);
      else if (k === 'a') add('left', -n);
      else if (k === 'p') add('right', n);
      else if (k === 'l') add('right', -n);
      else if (e.key === 'Escape' && !document.querySelector('.keyword-pop')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clear, add]);

  // Messages ("Couldn't find a card there") fade on their own.
  useEffect(() => {
    if (!state.message) return;
    const t = setTimeout(dismissMessage, 3500);
    return () => clearTimeout(t);
  }, [state.message, dismissMessage]);

  return (
    <div className={`app sidebar-${settings.sidebarSide}`}>
      <main className="stage-wrap">
        {settings.showLife && <LifeCounter life={life} add={add} greenSide={settings.greenSide} />}
        <div className="stage-area">
          <VideoStage
            stream={camera.stream}
            mirrored={settings.mirrored}
            showOutlines={settings.showOutlines}
            outline={state.outline}
            scanning={state.scanning}
            onPick={(video, p) => void scan(video, p)}
          />
          {camera.status !== 'live' && (
            <div className="camera-status">
              {camera.status === 'requesting' || camera.status === 'idle' ? 'Starting camera…' : camera.error}
              {camera.status !== 'requesting' && camera.status !== 'idle' && (
                <button type="button" onClick={() => void camera.start()}>Try again</button>
              )}
            </div>
          )}
          {state.message && <div className="toast">{state.message}</div>}
          {settingsOpen && (
            <SettingsPanel settings={settings} update={update} camera={camera} life={life} setLife={set} resetLife={reset} onClose={() => setSettingsOpen(false)} />
          )}
        </div>
      </main>
      <Sidebar
        current={state.current}
        confidence={state.confidence}
        alternatives={state.alternatives}
        history={state.history}
        ready={state.ready}
        loadError={state.loadError}
        onShow={show}
        search={search}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
      />
    </div>
  );
}
