import type { MutableRefObject, ReactNode } from 'react';
import type { Point } from '../recog/geometry';
import type { ScanOutline } from '../app/useClickScan';
import { VideoStage, type StageMarker } from '../app/VideoStage';
import { MicIcon } from './MicMenu';
import type { Role } from './protocol';

export interface TileInfo {
  name: string;
  isLocal: boolean;
  stream: MediaStream | null;
  mirrored: boolean;
  camOff: boolean;
  micOff: boolean;
  isTurn: boolean;
  outline: ScanOutline | null;
  scanning: Point | null;
  onPick: (video: HTMLVideoElement, point: Point) => void;
  /** Right-click: point at a spot (video frame pixels). Left out where you can't point (spectators). */
  onPoint?: (video: HTMLVideoElement, point: Point) => void;
  /** "Look here" markers on this table. */
  markers: StageMarker[];
  videoRef?: MutableRefObject<HTMLVideoElement | null>;
  /** Shown over the tile when there's no picture (waiting for the opponent, camera off). */
  placeholder?: string | null;
  /** Shown in place of the video (your own virtual tabletop, which you play on). */
  content?: ReactNode;
}

interface Props {
  /** Which player's table is large (the other is picture-in-picture); null = side by side. */
  focus: Role | null;
  host: TileInfo;
  guest: TileInfo;
  showOutlines: boolean;
  onFocus: (role: Role) => void;
}

/**
 * Both players' tables. In the Both view Player 1 (host) is always on top, on both
 * screens, so "Player 1" and "Player 2" mean the same to both players. Both videos stay mounted when
 * the layout changes, so switching modes never interrupts the picture.
 */
export function MatchStage({ focus, host, guest, showOutlines, onFocus }: Props) {
  const layout = (role: Role) => (focus === null ? 'half' : focus === role ? 'big' : 'pip');
  return (
    <div className={`mstage ${focus === null ? 'split' : 'focused'}`}>
      {(['host', 'guest'] as const).map((role) => {
        const t = role === 'host' ? host : guest;
        const kind = layout(role);
        return (
          <div key={role} className={`tile ${kind} ${role}${t.isTurn ? ' turn' : ''}`} data-player={role === 'host' ? 'p1' : 'p2'}>
            {t.content ?? (
            <VideoStage
              stream={t.stream}
              mirrored={t.mirrored}
              showOutlines={showOutlines}
              outline={t.outline}
              scanning={t.scanning}
              onPick={t.onPick}
              onPoint={t.onPoint}
              markers={t.markers}
              videoRef={t.videoRef}
            />
            )}
            {t.placeholder && <div className="tile-placeholder">{t.placeholder}</div>}
            <div className="tile-label">
              <span className="tile-seat">{role === 'host' ? 'Player 1' : 'Player 2'}</span>
              <span className="tile-name">{t.name}</span>
              {t.isLocal && <span className="tile-you">you</span>}
              {t.micOff && (
                <span className="tile-muted" title="Microphone muted">
                  <MicIcon off />
                </span>
              )}
              {t.isTurn && <span className="tile-turn">Turn</span>}
            </div>
            {kind === 'pip' && (
              <button type="button" className="tile-expand" onClick={() => onFocus(role)} title={`Focus ${t.name}`}>
                ⤢
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
