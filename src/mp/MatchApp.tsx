import { useCallback, useEffect, useRef, useState } from 'react';
import { ChampionPicker, championFromCard } from '../app/ChampionPicker';
import { LifeCounter } from '../app/LifeCounter';
import { SettingsPanel } from '../app/SettingsPanel';
import { Sidebar } from '../app/Sidebar';
import { useClickScan, type Identified, type ShownCard } from '../app/useClickScan';
import type { ChampionPick, LifeState, PlayerLife, Side } from '../app/useLife';
import { useSettings } from '../app/useSettings';
import { isTestTableRequested } from '../camera/testTable';
import { useCamera } from '../camera/useCamera';
import { useMicrophone } from '../camera/useMicrophone';
import type { Quad } from '../recog/detect/quad';
import type { Point } from '../recog/geometry';
import { ChatLog } from './ChatLog';
import { CopyCodeButton } from './CopyCodeButton';
import { DisplayRail, type DisplayMode } from './DisplayRail';
import { nameOf, wire } from './game/gameState';
import { MatchStage, type TileInfo } from './MatchStage';
import { MicMenu } from './MicMenu';
import { otherRole, type Role } from './protocol';
import { useMatch, type MatchOptions, type MatchStatus } from './useMatch';
import { STREAM_H, STREAM_W } from '../tabletop/layout';
import { publicCardAt } from '../tabletop/tableCanvas';
import { Tabletop } from '../tabletop/Tabletop';
import { useTableStream } from '../tabletop/useTableStream';
import { useCardLookup, useTable } from '../tabletop/useTable';

interface Props {
  options: MatchOptions;
  onLeave: (code: string | null, why?: string | null) => void;
}

const MODE_KEY = 'archived-historia.mp.display';
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const sideRole = (side: Side): Role => (side === 'left' ? 'host' : 'guest');

/** A two-player match: display menu on the left, both tables in the middle, card + chat on the right. */
export function MatchApp({ options, onLeave }: Props) {
  const [settings, update] = useSettings();
  const testTable = isTestTableRequested();
  // The virtual tabletop can stand in for the camera (for players without one): it's sent as a video.
  const camera = useCamera(settings.resolution, { tabletop: true });
  const cards = useCardLookup();
  const table = useTable(cards.lookup);
  const tableStream = useTableStream(camera.tabletop, table.side, cards.lookup, table.sleeve);
  const localStream = camera.tabletop ? tableStream : camera.stream;
  const tableSide = useRef(table.side);
  tableSide.current = table.side;
  // The fake camera table has no microphone, unless a test microphone was asked for (--fake-mic).
  const mic = useMicrophone(!testTable || new URLSearchParams(location.search).has('fakemic'));
  const match = useMatch(options);
  const scan = useClickScan();
  const { state } = scan;

  const [mode, setModeState] = useState<DisplayMode>(() => (localStorage.getItem(MODE_KEY) as DisplayMode | null) ?? 'both');
  const setMode = (m: DisplayMode) => {
    setModeState(m);
    localStorage.setItem(MODE_KEY, m);
  };
  const [camOn, setCamOn] = useState(true);
  const camOnRef = useRef(camOn);
  camOnRef.current = camOn;
  const [volume, setVolume] = useState(1);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [choosingFor, setChoosingFor] = useState<Role | null>(null);
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  const me: Role = match.role ?? (options.joinCode ? 'guest' : 'host');
  /** Our public room's name, if we created one (the lobby lists it while we wait). */
  const publicName = !options.joinCode && options.publicName !== undefined ? options.publicName || `${options.name}'s room` : null;
  const them = otherRole(me);
  const game = match.game;
  const connected = match.status === 'connected';
  const { setLocalTracks, setMediaState, setScanResponder, requestScan, actions } = match;

  // ---- media out ----
  const videoTrack = localStream?.getVideoTracks()[0] ?? null;
  useEffect(() => setLocalTracks(videoTrack, mic.track), [videoTrack, mic.track, setLocalTracks]);
  useEffect(() => {
    if (videoTrack) videoTrack.enabled = camOn;
  }, [videoTrack, camOn]);
  useEffect(() => setMediaState(camOn, !!mic.track && !mic.muted), [camOn, mic.track, mic.muted, connected, setMediaState]);

  // ---- media in (voice) ----
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    a.srcObject = match.remoteStream;
    if (match.remoteStream) void a.play().catch(() => undefined);
  }, [match.remoteStream]);
  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
  }, [volume]);

  // ---- the opponent clicked a card on our table: identify it from our full-quality camera ----
  useEffect(() => {
    setScanResponder(async (x, y) => {
      // On the tabletop the answer is known: the face-up card there (never a hidden one).
      if (camera.tabletop) {
        if (!camOnRef.current) return { ok: false, reason: 'nocamera' };
        const hit = publicCardAt(tableSide.current, x * STREAM_W, y * STREAM_H);
        if (!hit) return { ok: false, reason: 'nocard' };
        return {
          ok: true,
          edition: hit.card.edition,
          confidence: 'strong',
          alts: [],
          quad: hit.corners.map(([px, py]) => [clamp01(px / STREAM_W), clamp01(py / STREAM_H)] as [number, number]),
        };
      }
      const v = localVideo.current;
      if (!v || !v.videoWidth || !camOnRef.current) return { ok: false, reason: 'nocamera' };
      const r = await scan.identify(v, { x: x * v.videoWidth, y: y * v.videoHeight });
      if (!r.ok) return { ok: false, reason: r.reason };
      return {
        ok: true,
        edition: r.card.entry.e,
        confidence: r.confidence,
        alts: r.alternatives.map((a) => a.entry.e),
        quad: r.quad.map((p) => [clamp01(p.x / v.videoWidth), clamp01(p.y / v.videoHeight)] as [number, number]),
      };
    });
    return () => setScanResponder(null);
  }, [setScanResponder, scan.identify, camera.tabletop]);

  // ---- we clicked a card on the opponent's table: ask their app, fall back to our copy ----
  const pickRemote = (video: HTMLVideoElement, point: Point) =>
    void scan.scan(video, point, 'remote', async (): Promise<Identified | null> => {
      const w = video.videoWidth;
      const h = video.videoHeight;
      const r = await requestScan(point.x / w, point.y / h);
      if (!r) return null;
      if (!r.ok) return r.reason === 'nocard' || r.reason === 'unrecognised' ? { ok: false, reason: r.reason } : null;
      const card = scan.cardByEdition(r.edition);
      if (!card) return null;
      return {
        ok: true,
        card,
        confidence: r.confidence,
        alternatives: r.alts.map(scan.cardByEdition).filter((c): c is ShownCard => !!c),
        quad: r.quad.map(([x, y]) => ({ x: x * w, y: y * h })) as Quad,
      };
    });

  // ---- life & champions ----
  const championOf = (key: string | null): ChampionPick | null => {
    if (!key) return null;
    const card = scan.cardByKey(key);
    return card ? championFromCard(card) : null;
  };
  const playerLife = (role: Role): PlayerLife => {
    const p = game.players[role];
    return { name: nameOf(game, role), damage: p.damage, life: p.life, champion: championOf(p.championKey) };
  };
  const life: LifeState = { left: playerLife('host'), right: playerLife('guest') };
  const setChampion = (role: Role, champ: ChampionPick | null) => {
    const p = game.players[role];
    actions.setPlayer(role, { ...wire(p), championKey: champ?.key ?? null, life: champ ? champ.life : p.life });
  };

  // ---- keys ----
  const toggleMic = useCallback(() => mic.setMuted(!mic.muted), [mic]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      const n = e.shiftKey ? 5 : 1;
      if (e.key === '/' || ((e.ctrlKey || e.metaKey) && k === 'f')) {
        setSearchOpen(true);
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'h') setSettingsOpen((o) => !o);
      else if (k === '1') setMode('p1');
      else if (k === '2') setMode('p2');
      else if (k === '3') setMode('both');
      else if (k === '4') setMode('turn');
      else if (k === 'e') actions.endTurn();
      else if (k === 'm') toggleMic();
      else if (k === 'q') actions.addDamage('host', n);
      else if (k === 'a') actions.addDamage('host', -n);
      else if (k === 'p') actions.addDamage('guest', n);
      else if (k === 'l') actions.addDamage('guest', -n);
      else if (e.key === 'Escape') {
        if (choosingFor) setChoosingFor(null);
        else if (!document.querySelector('.keyword-pop, .camera-list, .rail-pop')) scan.clear();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, toggleMic, choosingFor, scan.clear]);

  useEffect(() => {
    if (!state.message) return;
    const t = setTimeout(scan.dismissMessage, 3500);
    return () => clearTimeout(t);
  }, [state.message, scan.dismissMessage]);

  // ---- layout ----
  const focus: Role | null = mode === 'p1' ? 'host' : mode === 'p2' ? 'guest' : mode === 'turn' ? (game.turn?.player ?? null) : null;
  const theirName = nameOf(game, them);
  const tile = (role: Role): TileInfo => {
    const isLocal = role === me;
    const target = isLocal ? 'local' : 'remote';
    const name = nameOf(game, role);
    return {
      name,
      isLocal,
      stream: isLocal ? localStream : match.remoteStream,
      mirrored: isLocal ? settings.mirrored : false,
      camOff: isLocal ? !camOn : !match.remoteMedia.cam,
      micOff: isLocal ? !mic.track || mic.muted : connected && !match.remoteMedia.mic,
      isTurn: game.turn?.player === role,
      outline: state.outline?.target === target ? state.outline : null,
      scanning: state.scanning?.target === target ? state.scanning : null,
      onPick: isLocal ? (v, p) => void scan.scan(v, p, 'local') : pickRemote,
      onPoint: (v, p) => actions.pointAt(role, p.x / v.videoWidth, p.y / v.videoHeight),
      markers: match.pings
        .filter((pg) => pg.table === role)
        .map((pg) => ({ id: pg.id, x: pg.x, y: pg.y, label: pg.from === me ? 'You' : nameOf(game, pg.from), tone: pg.from === 'host' ? 'p1' : 'p2' })),
      videoRef: isLocal ? localVideo : undefined,
      content:
        isLocal && camera.tabletop ? (
          <Tabletop
            table={table}
            lookup={cards.lookup}
            lookupError={cards.error}
            onShowCard={(edition) => {
              const c = scan.cardByEdition(edition);
              if (c) scan.show(c);
            }}
            markers={match.pings
              .filter((pg) => pg.table === role)
              .map((pg) => ({ id: pg.id, x: pg.x, y: pg.y, label: pg.from === me ? 'You' : nameOf(game, pg.from), tone: pg.from === 'host' ? 'p1' : 'p2' }))}
            onPoint={(x, y) => actions.pointAt(role, x, y)}
          />
        ) : undefined,
      placeholder: isLocal
        ? camera.tabletop
          ? null
          : !camOn
          ? 'Your camera is off'
          : camera.status !== 'live'
            ? (camera.error ?? 'Starting camera…')
            : null
        : !connected
          ? match.status === 'waiting'
            ? 'Waiting for your opponent to join'
            : `Waiting for ${theirName}`
          : !match.remoteMedia.cam
            ? `${name}'s camera is off`
            : !match.remoteStream
              ? 'Connecting video…'
              : null,
    };
  };

  return (
    <div className="match">
      <DisplayRail
        roomName={publicName}
        mode={mode}
        setMode={setMode}
        p1Name={nameOf(game, 'host')}
        p2Name={nameOf(game, 'guest')}
        call={{ micMuted: mic.muted, micAvailable: !!mic.track, toggleMic, camOn, toggleCam: () => setCamOn((c) => !c) }}
        spectators={match.spectators.map((s) => s.name ?? 'Someone')}
        volume={volume}
        setVolume={setVolume}
        code={match.code}
        statusText={statusText(match.status, theirName, match.relayLost)}
        onLeave={() => onLeave(match.code)}
      />
      <main className="match-main">
        {settings.showLife && (
          <LifeCounter life={life} add={(side, n) => actions.addDamage(sideRole(side), n)} greenSide="left" onChooseChampion={(side) => setChoosingFor(sideRole(side))} />
        )}
        <TurnBar
          me={me}
          connected={connected}
          turn={game.turn}
          nameOf={(r) => nameOf(game, r)}
          onStart={actions.start}
          onEndTurn={actions.endTurn}
          watchers={match.spectators.map((x) => x.name ?? 'Someone')}
        />
        <div className="match-stage-area">
          <MatchStage focus={focus} host={tile('host')} guest={tile('guest')} showOutlines={settings.showOutlines} onFocus={(r) => setMode(r === 'host' ? 'p1' : 'p2')} />
          <StatusBanner
            status={match.status}
            error={match.error}
            code={match.code}
            theirName={theirName}
            publicName={publicName}
            onBack={() => onLeave(match.code, match.error)}
          />
          {state.message && <div className="toast">{state.message}</div>}
          {settingsOpen && (
            <SettingsPanel
              settings={settings}
              update={update}
              camera={camera}
              life={life}
              setLife={() => undefined}
              resetLife={() => undefined}
              onChooseChampion={(side) => setChoosingFor(sideRole(side))}
              onClose={() => setSettingsOpen(false)}
              lifeSection={false}
              extra={
                <div className="settings-section">
                  <div className="settings-title">Connection security</div>
                  {match.safety ? (
                    <>
                      <div className="safety-words">{match.safety.join(' · ')}</div>
                      <p className="hint">
                        Safety words. Your opponent sees the same words in their settings. If they match, nobody is listening in on your connection.
                      </p>
                    </>
                  ) : (
                    <p className="hint">Safety words appear here once you're connected.</p>
                  )}
                </div>
              }
              hint={
                <p className="hint">
                  Keys: <kbd>1</kbd>–<kbd>4</kbd> view (on the virtual tabletop they draw cards; use the menu on the left) · <kbd>E</kbd> end turn · <kbd>M</kbd> mute · <kbd>Q</kbd>/<kbd>A</kbd> Player 1 ±1 damage · <kbd>P</kbd>/<kbd>L</kbd> Player 2 ±1 (
                  <kbd>Shift</kbd> for 5) · <kbd>/</kbd> search · <kbd>H</kbd> settings. Click a card to identify it; <strong>right-click</strong> a table to point at a spot for
                  both players. Click a player's name in the life band to pick their champion.
                </p>
              }
            />
          )}
          {choosingFor && state.ready && (
            <ChampionPicker
              player={life[choosingFor === 'host' ? 'left' : 'right']}
              searchChampions={scan.searchChampions}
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
        onShow={scan.show}
        search={scan.search}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        camera={camera}
        onOpenSettings={() => setSettingsOpen((o) => !o)}
        life={life}
        onSetChampion={(side, card) => setChampion(sideRole(side), championFromCard(card))}
        extraTools={mic.track || mic.error ? <MicMenu mic={mic} /> : null}
        footer={<ChatLog game={game} me={match.role} connected={connected} onSend={actions.chat} onRoll={actions.roll} />}
      />
      <audio ref={audio} autoPlay />
    </div>
  );
}

function statusText(s: MatchStatus, them: string, relayLost: boolean): string {
  const base: Record<MatchStatus, string> = {
    connecting: 'Reaching the matchmaking server…',
    waiting: 'Waiting for your opponent to join.',
    linking: `Connecting to ${them}…`,
    connected: `Connected to ${them}. Encrypted end to end.`,
    reconnecting: 'Connection lost. Reconnecting…',
    'peer-left': `${them} left the room.`,
    error: 'Not connected.',
  };
  return base[s] + (relayLost && s === 'connected' ? ' (Matchmaking server unreachable; the call continues.)' : '');
}

function TurnBar({
  me,
  connected,
  turn,
  nameOf: name,
  onStart,
  onEndTurn,
  watchers,
}: {
  watchers: string[];
  me: Role;
  connected: boolean;
  turn: { player: Role; n: number } | null;
  nameOf: (r: Role) => string;
  onStart: (first: Role) => void;
  onEndTurn: () => void;
}) {
  const [confirmNew, setConfirmNew] = useState(false);
  useEffect(() => {
    if (!confirmNew) return;
    const t = setTimeout(() => setConfirmNew(false), 3000);
    return () => clearTimeout(t);
  }, [confirmNew]);
  const them = otherRole(me);
  const watching = <WatchCount names={watchers} />;

  if (!turn) {
    return (
      <div className="turn-bar">
        {watching}
        {me === 'host' ? (
          <>
            <span className="turn-label">Start the game:</span>
            <button type="button" disabled={!connected} onClick={() => onStart(me)}>
              I go first
            </button>
            <button type="button" disabled={!connected} onClick={() => onStart(them)}>
              {name(them)} goes first
            </button>
            <button type="button" disabled={!connected} onClick={() => onStart(Math.random() < 0.5 ? 'host' : 'guest')}>
              Random
            </button>
          </>
        ) : (
          <span className="turn-label">{connected ? `Waiting for ${name('host')} to start the game.` : 'Not connected yet.'}</span>
        )}
      </div>
    );
  }
  const mine = turn.player === me;
  return (
    <div className={`turn-bar${mine ? ' mine' : ''}`}>
      {watching}
      <span className="turn-number">Turn {turn.n}</span>
      <strong className="turn-who">{mine ? 'Your turn' : `${name(turn.player)}'s turn`}</strong>
      {mine && (
        <button type="button" className="end-turn" onClick={onEndTurn} disabled={!connected}>
          End turn <kbd>E</kbd>
        </button>
      )}
      {me === 'host' && (
        <button
          type="button"
          className="new-game"
          disabled={!connected}
          onClick={() => {
            if (confirmNew) {
              setConfirmNew(false);
              onStart(Math.random() < 0.5 ? 'host' : 'guest');
            } else setConfirmNew(true);
          }}
          title="Reset damage and pick who goes first at random"
        >
          {confirmNew ? 'Click again to restart' : 'New game'}
        </button>
      )}
    </div>
  );
}

function StatusBanner({
  status,
  error,
  code,
  theirName,
  publicName,
  onBack,
}: {
  status: MatchStatus;
  error: string | null;
  code: string | null;
  theirName: string;
  /** Set when this is our public room (listed in the lobby). */
  publicName: string | null;
  onBack: () => void;
}) {
  if (status === 'connected') return null;
  return (
    <div className={`status-banner ${status}`} role="status">
      {status === 'connecting' && <div>Reaching the matchmaking server…</div>}
      {status === 'waiting' && (
        <>
          {publicName ? (
            <>
              <div className="banner-public">
                <strong>{publicName}</strong> is listed under Open rooms.
              </div>
              <div>Anyone can join from the lobby, or send this code to a friend:</div>
            </>
          ) : (
            <div>Room created. Send this code to your opponent:</div>
          )}
          <div className="banner-code">{code}</div>
          <CopyCodeButton code={code} />
          <small>Waiting for them to join…</small>
        </>
      )}
      {status === 'linking' && <div>Connecting to {theirName}…</div>}
      {status === 'reconnecting' && <div>Connection lost. Reconnecting…</div>}
      {status === 'peer-left' && (
        <>
          <div>{theirName} left. They can rejoin with the same code:</div>
          <div className="banner-code">{code}</div>
        </>
      )}
      {status === 'error' && (
        <>
          <div>{error}</div>
          <button type="button" onClick={onBack}>
            Back to the lobby
          </button>
        </>
      )}
    </div>
  );
}

/** "2 watching", with the names on hover. Nothing when nobody is. */
export function WatchCount({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <span className="watch-count" title={`Watching: ${names.join(', ')}`}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="12" cy="12" r="3" fill="currentColor" />
      </svg>
      {names.length} watching
    </span>
  );
}
