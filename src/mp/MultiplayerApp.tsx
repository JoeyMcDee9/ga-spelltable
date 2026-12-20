import { useState } from 'react';
import { Lobby } from './Lobby';
import { MatchApp } from './MatchApp';
import { SpectateApp } from './SpectateApp';
import type { MatchOptions } from './useMatch';

/** Lobby until a room is created or joined, then the match. Leaving goes back to the lobby. */
export function MultiplayerApp({ onHome }: { onHome: () => void }) {
  const [session, setSession] = useState<(MatchOptions & { key: number }) | null>(null);
  const [lastCode, setLastCode] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  if (!session) {
    return (
      <Lobby
        onHome={onHome}
        initialCode={lastCode}
        notice={notice}
        onStart={(opts) => {
          setNotice(null);
          setSession({ ...opts, key: Date.now() });
        }}
      />
    );
  }
  if (session.spectate && session.joinCode) {
    const code = session.joinCode;
    return (
      <SpectateApp
        key={session.key}
        options={{ name: session.name, serverUrl: session.serverUrl, code }}
        onLeave={(why) => {
          setLastCode(code);
          setNotice(why ?? null);
          setSession(null);
        }}
      />
    );
  }
  return (
    <MatchApp
      key={session.key}
      options={session}
      onLeave={(code, why) => {
        setLastCode(code ?? '');
        setNotice(why ?? null);
        setSession(null);
      }}
    />
  );
}
