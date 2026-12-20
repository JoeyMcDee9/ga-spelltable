import { useState } from 'react';
import { UpdateBanner } from './app/UpdateBanner';
import { HomeScreen } from './home/HomeScreen';
import { MultiplayerApp } from './mp/MultiplayerApp';
import { StreamApp } from './stream/StreamApp';

export type Mode = 'home' | 'stream' | 'multiplayer';

/** ?mode=stream (or the OBS layout) opens Stream mode directly; ?mode=mp opens Multiplayer. */
function initialMode(): Mode {
  const p = new URLSearchParams(location.search);
  const m = p.get('mode');
  if (m === 'stream' || p.get('layout') === '1080p') return 'stream';
  if (m === 'mp' || m === 'multiplayer') return 'multiplayer';
  return 'home';
}

export function App() {
  const [mode, setMode] = useState<Mode>(initialMode);
  const home = () => setMode('home');
  if (mode === 'stream') return <StreamApp onHome={home} />;
  if (mode === 'multiplayer') return <MultiplayerApp onHome={home} />;
  return (
    <>
      <HomeScreen onPick={setMode} />
      <UpdateBanner />
    </>
  );
}
