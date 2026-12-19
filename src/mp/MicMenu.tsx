import { useEffect, useRef, useState } from 'react';
import type { MicrophoneState } from '../camera/useMicrophone';

/** A microphone button that drops down the list of microphones (like the camera menu). */
export function MicMenu({ mic }: { mic: MicrophoneState }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="camera-menu" ref={root}>
      <button
        type="button"
        className={`tool-btn${open ? ' active' : ''}`}
        onClick={() => {
          if (!open) void mic.refreshDevices();
          setOpen((o) => !o);
        }}
        title="Choose microphone"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MicIcon />
      </button>
      {open && (
        <div className="camera-list" role="menu">
          <div className="camera-list-title">Microphone</div>
          {mic.error && <div className="camera-empty">{mic.error}</div>}
          {mic.devices.length === 0 ? (
            <div className="camera-empty">No microphones found.</div>
          ) : (
            mic.devices.map((d, i) => {
              const active = d.deviceId === mic.activeDeviceId;
              return (
                <button
                  key={d.deviceId || i}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={active ? 'active' : undefined}
                  onClick={() => {
                    void mic.start(d.deviceId);
                    setOpen(false);
                  }}
                >
                  <span className="camera-check">{active ? '✓' : ''}</span>
                  {d.label || `Microphone ${i + 1}`}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export function MicIcon({ off = false }: { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      {off && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
    </svg>
  );
}
