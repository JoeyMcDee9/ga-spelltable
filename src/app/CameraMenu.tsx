import { useEffect, useRef, useState } from 'react';
import { isVirtualCamera, type CameraState } from '../camera/useCamera';

/** A camera button that drops down the list of cameras; picking one switches to it (and is remembered). */
export function CameraMenu({ camera }: { camera: CameraState }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Close on a click elsewhere or Esc.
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

  const testTable = camera.activeDeviceId === 'testtable';
  const onlyVirtual = camera.devices.length > 0 && camera.devices.every((d) => d.label && isVirtualCamera(d.label));
  return (
    <div className="camera-menu" ref={root}>
      <button
        type="button"
        className={`tool-btn${open ? ' active' : ''}`}
        onClick={() => {
          if (!open) void camera.refreshDevices();
          setOpen((o) => !o);
        }}
        title="Choose camera"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <CameraIcon />
      </button>
      {open && (
        <div className="camera-list" role="menu">
          <div className="camera-list-title">Camera</div>
          {testTable ? (
            <div className="camera-empty">Test table (started with --testtable)</div>
          ) : camera.devices.length === 0 ? (
            <div className="camera-empty">
              No cameras found. Plug one in, then reopen this menu{camera.tabletopOffered ? ', or play on the virtual tabletop' : ''}.
            </div>
          ) : (
            camera.devices.map((d, i) => {
              const active = !camera.tabletop && d.deviceId === camera.activeDeviceId;
              return (
                <button
                  key={d.deviceId || i}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={active ? 'active' : undefined}
                  onClick={() => {
                    void camera.start(d.deviceId);
                    setOpen(false);
                  }}
                >
                  <span className="camera-check">{active ? '✓' : ''}</span>
                  {d.label || `Camera ${i + 1}`}
                </button>
              );
            })
          )}
          {camera.tabletopOffered && !testTable && (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={camera.tabletop}
              className={`camera-tabletop${camera.tabletop ? ' active' : ''}`}
              onClick={() => {
                camera.useTabletop();
                setOpen(false);
              }}
            >
              <span className="camera-check">{camera.tabletop ? '✓' : ''}</span>
              Virtual tabletop <small>no camera needed</small>
            </button>
          )}
          {onlyVirtual && !testTable && !camera.tabletop && (
            <div className="camera-empty">Only virtual cameras found. Plug in your webcam; the app switches to it automatically.</div>
          )}
        </div>
      )}
    </div>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M15.5 10.5 21 7.5v9l-5.5-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" strokeWidth="2" />
      <path
        d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3 5.5 5.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
