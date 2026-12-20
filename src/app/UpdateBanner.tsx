import { useEffect, useState } from 'react';

interface UpdateInfo {
  state: 'downloading' | 'ready';
  version: string;
}
declare global {
  interface Window {
    /** Set by the desktop app's preload script; absent in a browser. */
    archivedHistoria?: {
      onUpdate(cb: (info: UpdateInfo) => void): () => void;
      installUpdate(): void;
    };
  }
}

/**
 * "Version X is ready: Restart to update". Shown on the home screen and in the lobby only,
 * never during a match or on the OBS layout. If ignored, the update installs on quit.
 */
export function UpdateBanner() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  useEffect(() => window.archivedHistoria?.onUpdate(setInfo), []);
  if (!info) return null;
  return (
    <div className="update-banner" role="status">
      {info.state === 'downloading' ? (
        <span>Downloading version {info.version}…</span>
      ) : (
        <>
          <span>Version {info.version} is ready.</span>
          <button type="button" className="primary" onClick={() => window.archivedHistoria?.installUpdate()}>
            Restart to update
          </button>
        </>
      )}
    </div>
  );
}
