import { useState, type ReactNode } from 'react';
import { MicIcon } from './MicMenu';

export type DisplayMode = 'p1' | 'p2' | 'both' | 'turn';

interface Props {
  mode: DisplayMode;
  setMode: (m: DisplayMode) => void;
  p1Name: string;
  p2Name: string;
  micMuted: boolean;
  micAvailable: boolean;
  toggleMic: () => void;
  camOn: boolean;
  toggleCam: () => void;
  volume: number;
  setVolume: (v: number) => void;
  code: string | null;
  safety: string[] | null;
  statusText: string;
  onLeave: () => void;
}

/** The menu down the left edge: display modes, mic / camera / volume, room info, leave. */
export function DisplayRail(p: Props) {
  const [roomOpen, setRoomOpen] = useState(false);
  const [volOpen, setVolOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const modes: { id: DisplayMode; label: string; title: string; icon: ReactNode; key: string }[] = [
    { id: 'p1', label: 'P1', title: `Focus ${p.p1Name}`, icon: <FocusIcon side="left" />, key: '1' },
    { id: 'p2', label: 'P2', title: `Focus ${p.p2Name}`, icon: <FocusIcon side="right" />, key: '2' },
    { id: 'both', label: 'Both', title: 'Both tables equally', icon: <BothIcon />, key: '3' },
    { id: 'turn', label: 'Turn', title: 'Focus whoever has the turn', icon: <TurnIcon />, key: '4' },
  ];

  return (
    <nav className="rail" aria-label="Display and call controls">
      <div className="rail-group" role="radiogroup" aria-label="Display mode">
        <div className="rail-heading">View</div>
        {modes.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={p.mode === m.id}
            className={`rail-btn${p.mode === m.id ? ' active' : ''}`}
            onClick={() => p.setMode(m.id)}
            title={`${m.title} (${m.key})`}
          >
            {m.icon}
            <span>{m.label}</span>
          </button>
        ))}
      </div>

      <div className="rail-group">
        <div className="rail-heading">Call</div>
        <button
          type="button"
          className={`rail-btn${p.micMuted ? ' off' : ''}`}
          onClick={p.toggleMic}
          disabled={!p.micAvailable}
          title={p.micAvailable ? (p.micMuted ? 'Unmute microphone (M)' : 'Mute microphone (M)') : 'No microphone'}
        >
          <MicIcon off={p.micMuted || !p.micAvailable} />
          <span>{p.micMuted ? 'Muted' : 'Mic'}</span>
        </button>
        <button type="button" className={`rail-btn${p.camOn ? '' : ' off'}`} onClick={p.toggleCam} title={p.camOn ? 'Turn camera off' : 'Turn camera on'}>
          <CamIcon off={!p.camOn} />
          <span>{p.camOn ? 'Cam' : 'Cam off'}</span>
        </button>
        <div className="rail-pop-anchor">
          <button type="button" className={`rail-btn${volOpen ? ' active' : ''}`} onClick={() => setVolOpen((o) => !o)} title="Opponent's volume">
            <SpeakerIcon />
            <span>{Math.round(p.volume * 100)}%</span>
          </button>
          {volOpen && (
            <div className="rail-pop">
              <div className="rail-pop-title">Opponent's volume</div>
              <input type="range" min={0} max={1} step={0.05} value={p.volume} onChange={(e) => p.setVolume(Number(e.target.value))} aria-label="Opponent's volume" />
            </div>
          )}
        </div>
      </div>

      <div className="rail-spacer" />

      <div className="rail-group">
        <div className="rail-pop-anchor">
          <button type="button" className={`rail-btn room-btn${roomOpen ? ' active' : ''}`} onClick={() => setRoomOpen((o) => !o)} title="Room code and connection">
            <LockIcon />
            <span>Room</span>
          </button>
          {roomOpen && (
            <div className="rail-pop room-pop">
              <div className="rail-pop-title">Room code</div>
              <div className="room-code">{p.code}</div>
              <button
                type="button"
                onClick={() => {
                  if (!p.code) return;
                  void navigator.clipboard?.writeText(p.code).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  });
                }}
              >
                {copied ? 'Copied' : 'Copy code'}
              </button>
              <div className="rail-pop-title">Status</div>
              <div>{p.statusText}</div>
              <div className="rail-pop-title">Safety words</div>
              {p.safety ? (
                <>
                  <div className="safety-words">{p.safety.join(' · ')}</div>
                  <small>Your opponent should see the same words. If they match, nobody is listening in on your connection.</small>
                </>
              ) : (
                <small>Shown once you're connected.</small>
              )}
            </div>
          )}
        </div>
        <button type="button" className="rail-btn leave" onClick={p.onLeave} title="Leave the room">
          <LeaveIcon />
          <span>Leave</span>
        </button>
      </div>
    </nav>
  );
}

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

function FocusIcon({ side }: { side: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="2.5" y="5" width="19" height="14" rx="2" {...S} />
      <rect x={side === 'left' ? 4.5 : 13.5} y="7" width="6" height="10" rx="1" fill="currentColor" opacity="0.85" />
    </svg>
  );
}
function BothIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="2.5" y="6" width="8.5" height="12" rx="1.5" {...S} />
      <rect x="13" y="6" width="8.5" height="12" rx="1.5" {...S} />
    </svg>
  );
}
function TurnIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-2.3-5.6" {...S} />
      <path d="M20 4v4.5h-4.5" {...S} />
    </svg>
  );
}
function CamIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" {...S} />
      <path d="M15.5 10.5 21 7.5v9l-5.5-3" {...S} />
      {off && <path d="M3 3l18 18" {...S} />}
    </svg>
  );
}
function SpeakerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" {...S} />
      <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" {...S} />
    </svg>
  );
}
function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="5" y="10.5" width="14" height="10" rx="2" {...S} />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" {...S} />
    </svg>
  );
}
function LeaveIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14" {...S} />
      <path d="M10 8l-4 4 4 4M6 12h10" {...S} />
    </svg>
  );
}
