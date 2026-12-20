import { useEffect, useState, type FormEvent } from 'react';
import { UpdateBanner } from '../app/UpdateBanner';
import { loadSessionProfile, MAX_NAME_LENGTH, sanitizeName, saveSessionProfile } from '../profile/profile';
import { LobbyClient, type LobbyStatus, type PublicRoom } from './net/lobbyClient';
import { generateRoomCode, normalizeRoomCode } from './net/roomCode';
import type { MatchOptions } from './useMatch';

const SERVER_KEY = 'archived-historia.signal-url';
const VISIBILITY_KEY = 'archived-historia.room-visibility';
const SPECTATORS_KEY = 'archived-historia.allow-spectators';
/** The app's matchmaking server: ?signal= (the desktop app's --signal flag), else the build's. */
export const DEFAULT_SERVER: string =
  launchSignal() ?? (import.meta.env.VITE_SIGNAL_URL as string | undefined) ?? 'ws://localhost:8787/ws';
function launchSignal(): string | null {
  const v = new URLSearchParams(location.search).get('signal');
  return v && /^wss?:\/\//.test(v) ? v : null;
}
export const MAX_ROOM_NAME = 40;

interface Props {
  onStart: (opts: MatchOptions) => void;
  onHome: () => void;
  /** Pre-filled join code (e.g. after leaving a room). */
  initialCode?: string;
  /** Why we're back here, if something went wrong. */
  notice?: string | null;
}

const validServer = (url: string) => /^wss?:\/\/\S+$/.test(url.trim());

/** Pick a name, then join an open room from the list, create one (public or private), or join by code. */
export function Lobby({ onStart, onHome, initialCode = '', notice }: Props) {
  const [name, setName] = useState(() => loadSessionProfile().displayName);
  const [code, setCode] = useState(initialCode);
  const [roomName, setRoomName] = useState('');
  const [isPublic, setIsPublic] = useState(() => localStorage.getItem(VISIBILITY_KEY) !== 'private');
  const [allowSpectators, setAllowSpectators] = useState(() => localStorage.getItem(SPECTATORS_KEY) !== 'no');
  const [server, setServer] = useState(() => (launchSignal() ? DEFAULT_SERVER : localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER));
  const [advanced, setAdvanced] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // Live list of public rooms. Follows the server address (once it looks like one).
  const [rooms, setRooms] = useState<PublicRoom[]>([]);
  const [listStatus, setListStatus] = useState<LobbyStatus>('connecting');
  const [lobby, setLobby] = useState<LobbyClient | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const url = server.trim();
    if (!validServer(url)) {
      setListStatus('unreachable');
      return;
    }
    let client: LobbyClient | null = null;
    const t = setTimeout(() => {
      client = new LobbyClient(url, setRooms, setListStatus);
      client.connect();
      setLobby(client);
    }, 300);
    return () => {
      clearTimeout(t);
      client?.close();
      setLobby(null);
      setRooms([]);
    };
  }, [server]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(t);
  }, []);

  const cleanName = sanitizeName(name);
  const go = (opts: Omit<MatchOptions, 'name' | 'serverUrl'>) => {
    if (!cleanName) {
      setProblem('Pick a name first.');
      return false;
    }
    const url = server.trim();
    if (!validServer(url)) {
      setProblem('The server address must start with ws:// or wss://.');
      setAdvanced(true);
      return false;
    }
    saveSessionProfile({ displayName: cleanName });
    // Only a custom address is remembered, so a new default reaches everyone else.
    if (url === DEFAULT_SERVER) localStorage.removeItem(SERVER_KEY);
    else localStorage.setItem(SERVER_KEY, url);
    onStart({ ...opts, name: cleanName, serverUrl: url });
    return true;
  };

  const create = (e: FormEvent) => {
    e.preventDefault();
    localStorage.setItem(VISIBILITY_KEY, isPublic ? 'public' : 'private');
    localStorage.setItem(SPECTATORS_KEY, allowSpectators ? 'yes' : 'no');
    go({ createCode: generateRoomCode(), publicName: isPublic ? sanitizeName(roomName, MAX_ROOM_NAME) : undefined, allowSpectators });
  };

  const joinCode = (spectate: boolean) => {
    const c = normalizeRoomCode(code);
    if (!c) {
      setProblem('Room codes are 12 letters and numbers, like K7QF-M2XD-9PRA.');
      return;
    }
    go({ joinCode: c, spectate });
  };

  const joinListed = async (room: PublicRoom, watch = false) => {
    if (!cleanName) {
      setProblem('Pick a name first.');
      return;
    }
    if (!lobby) return;
    setJoining(room.id);
    setProblem(null);
    const r = await lobby.claim(room.id, watch);
    setJoining(null);
    if (r.ok) go({ joinCode: r.code, spectate: watch });
    else
      setProblem(
        r.reason === 'full'
          ? watch
            ? 'That game already has as many spectators as it allows.'
            : 'Someone else just joined that room.'
          : r.reason === 'no-spectators'
            ? "That game doesn't allow spectators."
            : r.reason === 'gone'
              ? 'That room has closed.'
              : "Couldn't reach the matchmaking server.",
      );
  };

  return (
    <div className="lobby">
      <UpdateBanner />
      <button type="button" className="lobby-back" onClick={onHome}>
        ← Main menu
      </button>
      <div className="lobby-card wide">
        <h1>Multiplayer</h1>
        <p className="lobby-sub">Play over webcam with voice and chat.</p>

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

        {(problem || notice) && <div className="lobby-problem">{problem ?? notice}</div>}

        <div className="lobby-columns">
          <section className="lobby-box room-list-box" aria-label="Open rooms">
            <div className="room-list-head">
              <h2>Open rooms</h2>
              <span className={`room-list-status ${listStatus}`}>
                {listStatus === 'live' ? `${rooms.length} open` : listStatus === 'connecting' ? 'Connecting…' : 'Offline'}
              </span>
            </div>
            <div className="room-list">
              {listStatus === 'unreachable' && rooms.length === 0 ? (
                <div className="room-list-empty">
                  Can't reach the matchmaking server.
                  <small>Check the address under Advanced. To test on one computer, run npm run signal.</small>
                </div>
              ) : rooms.length === 0 ? (
                <div className="room-list-empty">
                  {listStatus === 'live' ? 'No open rooms right now.' : 'Loading rooms…'}
                  {listStatus === 'live' && <small>Create a public room and it shows up here for others. Games that allow spectators show up too.</small>}
                </div>
              ) : (
                rooms.map((r) => (
                  <div key={r.id} className={`room-row${r.open ? ' open' : ' playing'}`}>
                    <div className="room-row-text">
                      <div className="room-row-name">{r.name}</div>
                      <div className="room-row-meta">
                        {r.open ? (
                          <>
                            {r.host} · waiting for a player · {ago(now - r.since)}
                          </>
                        ) : (
                          <>
                            <span className="room-row-live">In game</span> {r.host} vs {r.guest}
                          </>
                        )}
                        {r.watchers > 0 && <> · {r.watchers} watching</>}
                      </div>
                    </div>
                    {r.watchable && (
                      <button type="button" className="watch-btn" disabled={joining !== null} onClick={() => void joinListed(r, true)}>
                        Watch
                      </button>
                    )}
                    {r.open && (
                      <button type="button" className="primary" disabled={joining !== null} onClick={() => void joinListed(r)}>
                        {joining === r.id ? 'Joining…' : 'Join'}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          <div className="lobby-stack">
            <form className="lobby-box" onSubmit={create}>
              <h2>Create a room</h2>
              <div className="visibility" role="radiogroup" aria-label="Who can join">
                <button type="button" role="radio" aria-checked={isPublic} className={isPublic ? 'on' : ''} onClick={() => setIsPublic(true)}>
                  Public
                </button>
                <button type="button" role="radio" aria-checked={!isPublic} className={!isPublic ? 'on' : ''} onClick={() => setIsPublic(false)}>
                  Private
                </button>
              </div>
              {isPublic ? (
                <input
                  aria-label="Room name"
                  className="room-name-input"
                  value={roomName}
                  maxLength={MAX_ROOM_NAME}
                  placeholder={cleanName ? `${cleanName}'s room` : 'Room name'}
                  onChange={(e) => setRoomName(e.target.value)}
                />
              ) : null}
              <label className="check allow-spectators">
                <input type="checkbox" checked={allowSpectators} onChange={(e) => setAllowSpectators(e.target.checked)} />
                Allow spectators (up to 4)
              </label>
              <p>
                {isPublic ? 'Listed under Open rooms for anyone to join. You also get a code to share.' : 'Not listed. You get a code to send to your opponent.'}
              </p>
              <button type="submit" className="primary create-btn">
                {isPublic ? 'Create public room' : 'Create private room'}
              </button>
            </form>
            <form
              className="lobby-box"
              onSubmit={(e) => {
                e.preventDefault();
                joinCode(false);
              }}
            >
              <h2>Join with a code</h2>
              <div className="code-row">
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
                <button type="button" className="watch-btn" onClick={() => joinCode(true)} title="Watch this game as a spectator">
                  Watch
                </button>
                <button type="submit" className="primary">
                  Join
                </button>
              </div>
            </form>
          </div>
        </div>

        <p className="lobby-note">
          Video, voice, chat and the game go straight to the other player, encrypted. The matchmaking server only helps you find each other. For a
          private room it can't read anything; for a public room it hands out the code to whoever joins, so compare the safety words in Settings if you
          want to be sure nobody is in the middle. Each player can see the other's IP address, as with any direct call.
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

function ago(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
