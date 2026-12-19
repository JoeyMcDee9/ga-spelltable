import { useState, type FormEvent } from 'react';
import { loadSessionProfile, MAX_NAME_LENGTH, sanitizeName, saveSessionProfile } from '../profile/profile';
import { generateRoomCode, normalizeRoomCode } from './net/roomCode';
import type { MatchOptions } from './useMatch';

const SERVER_KEY = 'archived-historia.signal-url';
export const DEFAULT_SERVER: string = (import.meta.env.VITE_SIGNAL_URL as string | undefined) ?? 'ws://localhost:8787/ws';

interface Props {
  onStart: (opts: MatchOptions) => void;
  onHome: () => void;
  /** Pre-filled join code (e.g. after leaving a room). */
  initialCode?: string;
  /** Why we're back here, if something went wrong. */
  notice?: string | null;
}

/** Pick a name for this session, then create a room or join one with a code. */
export function Lobby({ onStart, onHome, initialCode = '', notice }: Props) {
  const [name, setName] = useState(() => loadSessionProfile().displayName);
  const [code, setCode] = useState(initialCode);
  const [server, setServer] = useState(() => localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER);
  const [advanced, setAdvanced] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const cleanName = sanitizeName(name);
  const go = (opts: Omit<MatchOptions, 'name' | 'serverUrl'>) => {
    if (!cleanName) {
      setProblem('Pick a name first.');
      return;
    }
    const url = server.trim();
    if (!/^wss?:\/\//.test(url)) {
      setProblem('The server address must start with ws:// or wss://.');
      setAdvanced(true);
      return;
    }
    saveSessionProfile({ displayName: cleanName });
    localStorage.setItem(SERVER_KEY, url);
    onStart({ ...opts, name: cleanName, serverUrl: url });
  };

  const join = (e: FormEvent) => {
    e.preventDefault();
    const c = normalizeRoomCode(code);
    if (!c) {
      setProblem('Room codes are 12 letters and numbers, like K7QF-M2XD-9PRA.');
      return;
    }
    go({ joinCode: c });
  };

  return (
    <div className="lobby">
      <button type="button" className="lobby-back" onClick={onHome}>
        ← Main menu
      </button>
      <div className="lobby-card">
        <h1>Multiplayer</h1>
        <p className="lobby-sub">Play a friend over webcam with voice and chat.</p>

        <label className="lobby-field">
          <span>Your name for this game</span>
          <input
            autoFocus={!cleanName}
            value={name}
            maxLength={MAX_NAME_LENGTH}
            placeholder="e.g. Lorraine's Biggest Fan"
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
          />
        </label>

        <div className="lobby-actions">
          <div className="lobby-box">
            <h2>Start a room</h2>
            <p>You get a code to send to your opponent.</p>
            <button type="button" className="primary" onClick={() => go({ createCode: generateRoomCode() })}>
              Create room
            </button>
          </div>
          <form className="lobby-box" onSubmit={join}>
            <h2>Join a room</h2>
            <input
              aria-label="Room code"
              className="code-input"
              value={code}
              placeholder="XXXX-XXXX-XXXX"
              autoFocus={!!cleanName && !!initialCode}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase());
                setProblem(null);
              }}
            />
            <button type="submit" className="primary">
              Join
            </button>
          </form>
        </div>

        {(problem || notice) && <div className="lobby-problem">{problem ?? notice}</div>}

        <p className="lobby-note">
          Video, voice, chat and the game go straight to the other player, encrypted. The matchmaking server only helps you find each other, and the
          room code keeps it from reading anything. Each player can see the other's IP address, as with any direct call.
        </p>

        <button type="button" className="lobby-advanced-toggle" onClick={() => setAdvanced((a) => !a)}>
          {advanced ? '▾' : '▸'} Advanced
        </button>
        {advanced && (
          <label className="lobby-field small">
            <span>Matchmaking server</span>
            <input value={server} onChange={(e) => setServer(e.target.value)} spellCheck={false} />
            <small>Both players must use the same server. For testing on one computer: run <code>npm run signal</code>.</small>
          </label>
        )}
      </div>
    </div>
  );
}
