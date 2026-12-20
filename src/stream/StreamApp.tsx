import { useEffect, useState } from 'react';
import { useCamera } from '../camera/useCamera';
import { ChampionPicker, championFromCard } from '../app/ChampionPicker';
import { LifeCounter } from '../app/LifeCounter';
import { SettingsPanel } from '../app/SettingsPanel';
import { Sidebar } from '../app/Sidebar';
import { useClickScan } from '../app/useClickScan';
import { useLife, type Side } from '../app/useLife';
import { useSettings } from '../app/useSettings';
import { VideoStage } from '../app/VideoStage';
import { Tabletop } from '../tabletop/Tabletop';
import { useCardLookup, useTable } from '../tabletop/useTable';

export function StreamApp({ onHome }: { onHome?: () => void }) {
  const [settings, update] = useSettings();
  const camera = useCamera(settings.resolution, { tabletop: true });
  const { state, scan, show, search, searchChampions, cardByEdition, clear, dismissMessage } = useClickScan();
  const cards = useCardLookup();
  const table = useTable(cards.lookup);
  const { life, add, set, setChampion, reset } = useLife();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [choosingFor, setChoosingFor] = useState<Side | null>(null);
  const chooseChampion = (side: Side) => {
    setSettingsOpen(false);
    setChoosingFor(side);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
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
      else if (e.key === 'Escape') {
        // Esc closes an open popup first; only then does it clear the shown card.
        if (choosingFor) setChoosingFor(null);
        else if (!document.querySelector('.keyword-pop, .camera-list')) clear();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clear, add, choosingFor]);

  // Messages ("Couldn't find a card there") fade on their own.
  useEffect(() => {
    if (!state.message) return;
    const t = setTimeout(dismissMessage, 3500);
    return () => clearTimeout(t);
  }, [state.message, dismissMessage]);

  return (
    <div className={`app sidebar-${settings.sidebarSide}`}>
      <main className="stage-wrap">
        {settings.showLife && <LifeCounter life={life} add={add} greenSide={settings.greenSide} onChooseChampion={chooseChampion} />}
        <div className="stage-area">
          {camera.tabletop ? (
            <Tabletop
              table={table}
              lookup={cards.lookup}
              lookupError={cards.error}
              onShowCard={(edition) => {
                const c = cardByEdition(edition);
                if (c) show(c);
              }}
            />
          ) : (
            <VideoStage
              stream={camera.stream}
              mirrored={settings.mirrored}
              showOutlines={settings.showOutlines}
              outline={state.outline}
              scanning={state.scanning}
              onPick={(video, p) => void scan(video, p)}
            />
          )}
          {!camera.tabletop && camera.status !== 'live' && (
            <div className="camera-status">
              {camera.status === 'requesting' || camera.status === 'idle' ? 'Starting camera…' : camera.error}
              {camera.status !== 'requesting' && camera.status !== 'idle' && (
                <button type="button" onClick={() => void camera.start()}>Try again</button>
              )}
              {camera.status !== 'requesting' && camera.status !== 'idle' && (
                <button type="button" onClick={camera.useTabletop}>Use the virtual tabletop</button>
              )}
            </div>
          )}
          {state.message && <div className="toast">{state.message}</div>}
          {settingsOpen && (
            <SettingsPanel
              settings={settings}
              update={update}
              camera={camera}
              life={life}
              setLife={set}
              resetLife={reset}
              onChooseChampion={chooseChampion}
              onClose={() => setSettingsOpen(false)}
              onHome={onHome}
            />
          )}
          {choosingFor && state.ready && (
            <ChampionPicker
              player={life[choosingFor]}
              searchChampions={searchChampions}
              onPick={(champ) => {
                setChampion(choosingFor, champ);
                setChoosingFor(null);
              }}
              onClose={() => setChoosingFor(null)}
            />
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
        scanInfo={state.lastScan}
        onAddToTable={camera.tabletop ? (card) => table.generate(card.key, card.entry.e) : undefined}
        onShow={show}
        search={search}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        camera={camera}
        onOpenSettings={() => setSettingsOpen((o) => !o)}
        life={life}
        onSetChampion={(side, card) => setChampion(side, championFromCard(card))}
      />
    </div>
  );
}
