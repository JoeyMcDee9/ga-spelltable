import { useEffect, useRef, useState } from 'react';
import { championFromCard } from '../app/ChampionPicker';
import { LifeCounter } from '../app/LifeCounter';
import { Sidebar } from '../app/Sidebar';
import { useClickScan, type Identified, type ScanTarget, type ShownCard } from '../app/useClickScan';
import type { ChampionPick, LifeState, PlayerLife } from '../app/useLife';
import { useSettings } from '../app/useSettings';
import type { Quad } from '../recog/detect/quad';
import type { Point } from '../recog/geometry';
import { ChatLog } from './ChatLog';
import { DisplayRail, type DisplayMode } from './DisplayRail';
import { nameOf } from './game/gameState';
import { MatchStage, type TileInfo } from './MatchStage';
import type { Role } from './protocol';
import { useSpectate, type SpectateOptions } from './useSpectate';

interface Props {
  options: SpectateOptions;
  onLeave: (why?: string | null) => void;
}

const MODE_KEY = 'archived-historia.mp.display';
/** The scan outline knows two tables, "local" and "remote"; a spectator uses them for Player 1 and 2. */
const targetOf = (r: Role): ScanTarget => (r === 'host' ? 'local' : 'remote');

/** Watching a match: both tables, the life band and turn (read only), card lookup and chat. */
export function SpectateApp({ options, onLeave }: Props) {
  const [settings] = useSettings();
  const watch = useSpectate(options);
  const scan = useClickScan();
  const { state } = scan;
  const { game, sides } = watch;
  const [mode, setModeState] = useState<DisplayMode>(() => (localStorage.getItem(MODE_KEY) as DisplayMode | null) ?? 'both');
  const setMode = (m: DisplayMode) => {
    setModeState(m);
    localStorage.setItem(MODE_KEY, m);
  };
  const [volume, setVolume] = useState(1);
  const [searchOpen, setSearchOpen] = useState(false);
  // ---- both players' voices ----
  const hostAudio = useVoice(sides.host.stream, volume);
  const guestAudio = useVoice(sides.guest.stream, volume);

  // ---- clicking a card: ask that player's app, fall back to the received video ----
  const pick = (role: Role) => (video: HTMLVideoElement, point: Point) =>
    void scan.scan(video, point, targetOf(role), async (): Promise<Identified | null> => {
      const w = video.videoWidth;
      const h = video.videoHeight;
      const r = await watch.requestScan(role, point.x / w, point.y / h);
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

  // ---- keys ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (e.key === '/' || ((e.ctrlKey || e.metaKey) && k === 'f')) {
        setSearchOpen(true);
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === '1') setMode('p1');
      else if (k === '2') setMode('p2');
      else if (k === '3') setMode('both');
      else if (k === '4') setMode('turn');
      else if (e.key === 'Escape' && !document.querySelector('.keyword-pop, .rail-pop')) scan.clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scan.clear]);
  useEffect(() => {
    if (!state.message) return;
    const t = setTimeout(scan.dismissMessage, 3500);
    return () => clearTimeout(t);
  }, [state.message, scan.dismissMessage]);

  // ---- life band (read only) ----
  const championOf = (key: string | null): ChampionPick | null => {
    const card = key ? scan.cardByKey(key) : null;
    return card ? championFromCard(card) : null;
  };
  const playerLife = (role: Role): PlayerLife => {
    const p = game.players[role];
    return { name: nameOf(game, role), damage: p.damage, life: p.life, champion: championOf(p.championKey) };
  };
  const life: LifeState = { left: playerLife('host'), right: playerLife('guest') };

  // ---- layout ----
  const focus: Role | null = mode === 'p1' ? 'host' : mode === 'p2' ? 'guest' : mode === 'turn' ? (game.turn?.player ?? null) : null;
  const anyConnected = sides.host.connected || sides.guest.connected;
  const tile = (role: Role): TileInfo => {
    const s = sides[role];
    const name = nameOf(game, role);
    const target = targetOf(role);
    return {
      name,
      isLocal: false,
      stream: s.stream,
      mirrored: false,
      camOff: !s.media.cam,
      micOff: s.connected && !s.media.mic,
      isTurn: game.turn?.player === role,
      outline: state.outline?.target === target ? state.outline : null,
      scanning: state.scanning?.target === target ? state.scanning : null,
      onPick: pick(role),
      markers: watch.pings
        .filter((pg) => pg.table === role)
        .map((pg) => ({ id: pg.id, x: pg.x, y: pg.y, label: nameOf(game, pg.from), tone: pg.from === 'host' ? 'p1' : 'p2' })),
      placeholder: !s.connected
        ? watch.status === 'watching'
          ? s.link
            ? `Connecting to ${name}…`
            : `Waiting for ${role === 'host' ? 'Player 1' : 'Player 2'}`
          : null
        : !s.media.cam
          ? `${name}'s camera is off`
          : !s.stream
            ? 'Connecting video…'
            : null,
    };
  };
  const t = game.turn;

  return (
    <div className="match spectating">
      <DisplayRail
        roomName={null}
        mode={mode}
        setMode={setMode}
        p1Name={nameOf(game, 'host')}
        p2Name={nameOf(game, 'guest')}
        volume={volume}
        setVolume={setVolume}
        volumeLabel="Players' volume"
        code={watch.code}
        statusText={watch.status === 'watching' ? (anyConnected ? 'Watching. Encrypted end to end.' : 'Connecting to the players…') : watch.status === 'error' ? 'Not connected.' : 'Reaching the matchmaking server…'}
        onLeave={() => onLeave()}
      />
      <main className="match-main">
        {settings.showLife && <LifeCounter life={life} add={() => undefined} greenSide="left" onChooseChampion={() => undefined} readOnly />}
        <div className="turn-bar">
          <span className="spectate-badge">Spectating</span>
          {t ? (
            <>
              <span className="turn-number">Turn {t.n}</span>
              <strong className="turn-who">{nameOf(game, t.player)}'s turn</strong>
            </>
          ) : (
            <span className="turn-label">{anyConnected ? 'The game has not started yet.' : 'Connecting…'}</span>
          )}
        </div>
        <div className="match-stage-area">
          <MatchStage focus={focus} host={tile('host')} guest={tile('guest')} showOutlines={settings.showOutlines} onFocus={(r) => setMode(r === 'host' ? 'p1' : 'p2')} />
          {watch.status !== 'watching' && (
            <div className={`status-banner ${watch.status}`} role="status">
              {watch.status === 'connecting' ? (
                <div>Reaching the matchmaking server…</div>
              ) : (
                <>
                  <div>{watch.error}</div>
                  <button type="button" onClick={() => onLeave(watch.error)}>
                    Back to the lobby
                  </button>
                </>
              )}
            </div>
          )}
          {state.message && <div className="toast">{state.message}</div>}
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
        onShow={scan.show}
        search={scan.search}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        life={life}
        footer={<ChatLog game={game} me={null} myName={options.name} connected={anyConnected} onSend={watch.chat} />}
      />
      <audio ref={hostAudio} autoPlay />
      <audio ref={guestAudio} autoPlay />
    </div>
  );
}

/** Plays a player's voice in a hidden <audio> element. */
function useVoice(stream: MediaStream | null, volume: number) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    a.srcObject = stream;
    if (stream) void a.play().catch(() => undefined);
  }, [stream]);
  useEffect(() => {
    if (ref.current) ref.current.volume = volume;
  }, [volume]);
  return ref;
}
