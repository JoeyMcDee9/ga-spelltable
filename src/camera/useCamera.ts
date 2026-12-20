import { useCallback, useEffect, useRef, useState } from 'react';
import { createTestTableStream, isTestTableRequested } from './testTable';

export type CameraStatus = 'idle' | 'requesting' | 'live' | 'denied' | 'unavailable' | 'insecure' | 'error' | 'off';

/** Requested capture height; the camera picks its closest mode. */
export type Resolution = 720 | 1080 | 2160;

export interface CameraState {
  status: CameraStatus;
  stream: MediaStream | null;
  error: string | null;
  /** Video input devices (labels are only filled in after permission is granted). */
  devices: MediaDeviceInfo[];
  activeDeviceId: string | null;
  start: (deviceId?: string) => Promise<void>;
  /** Re-read the list of cameras (e.g. after plugging one in). */
  refreshDevices: () => Promise<void>;
  /**
   * The virtual tabletop is chosen in place of a camera (for players without one): the camera
   * is off. Only where the screen offers it (`useCamera(…, { tabletop: true })`).
   */
  tabletop: boolean;
  /** Offered here: the camera menu lists it. */
  tabletopOffered: boolean;
  useTabletop: () => void;
}

const DEVICE_KEY = 'archived-historia.camera.device';
const SOURCE_KEY = 'archived-historia.camera.source';

/**
 * Virtual cameras (OBS Virtual Camera and the like) are never picked on their own: OBS's one
 * shows OBS's own output, which would feed the stream back into itself. They can still be
 * chosen by hand.
 */
export function isVirtualCamera(label: string): boolean {
  return /virtual|\bobs\b|snap camera|xsplit|manycam|nvidia broadcast/i.test(label);
}

/** The first real (non-virtual) camera, if the browser shows device labels yet. */
function firstRealCamera(devices: MediaDeviceInfo[]): MediaDeviceInfo | undefined {
  return devices.find((d) => d.kind === 'videoinput' && d.label && !isVirtualCamera(d.label));
}

function stopStream(s: MediaStream | null) {
  s?.getTracks().forEach((t) => t.stop());
}

function classifyError(err: unknown): { status: CameraStatus; message: string } {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return { status: 'denied', message: 'Camera permission was denied. Allow it in the address bar, then reload.' };
    case 'NotFoundError':
    case 'OverconstrainedError':
      return { status: 'unavailable', message: 'No camera was found.' };
    case 'NotReadableError':
    case 'AbortError':
      return { status: 'error', message: 'The camera is in use by another app (OBS?) or could not be started.' };
    default:
      return { status: 'error', message: message || 'Unknown camera error.' };
  }
}

/**
 * A getUserMedia webcam stream for a table view. Remembers the chosen camera. Unlike a
 * phone scanner, it keeps running while the tab is hidden: OBS captures the window, and
 * the window may be behind others.
 */
export function useCamera(resolution: Resolution, opts: { tabletop?: boolean } = {}): CameraState {
  const tabletopOffered = !!opts.tabletop;
  const [tabletop, setTabletop] = useState(() => tabletopOffered && localStorage.getItem(SOURCE_KEY) === 'tabletop');
  const tabletopRef = useRef(tabletop);
  tabletopRef.current = tabletop;
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestId = useRef(0);
  const preferred = useRef<string | undefined>(localStorage.getItem(DEVICE_KEY) ?? undefined);
  const activeRef = useRef<string | null>(null);

  const listDevices = useCallback(async (): Promise<MediaDeviceInfo[]> => {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    setDevices(list);
    return list;
  }, []);
  const refreshDevices = useCallback(async () => {
    await listDevices();
  }, [listDevices]);

  const start = useCallback(
    async (deviceId?: string) => {
      if (isTestTableRequested()) {
        stopStream(streamRef.current);
        const s = createTestTableStream();
        streamRef.current = s;
        setStream(s);
        setStatus('live');
        setActiveDeviceId('testtable');
        return;
      }
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setStatus('insecure');
        setError('Camera access needs localhost or HTTPS.');
        return;
      }
      if (deviceId !== undefined) {
        preferred.current = deviceId;
        localStorage.setItem(DEVICE_KEY, deviceId);
      }
      // Picking a camera leaves the tabletop; the camera starts once it's gone.
      if (tabletopRef.current) {
        localStorage.setItem(SOURCE_KEY, 'camera');
        setTabletop(false);
        return;
      }
      const id = ++requestId.current;
      stopStream(streamRef.current);
      streamRef.current = null;
      setStatus('requesting');
      setError(null);

      const size: MediaTrackConstraints = { width: { ideal: Math.round((resolution * 16) / 9) }, height: { ideal: resolution }, frameRate: { ideal: 30 } };
      // The chosen camera first; else (or if it's unplugged) the first real camera.
      const want = preferred.current;
      const real = firstRealCamera(await listDevices().catch(() => []))?.deviceId;
      const ids = [...new Set([want, real].filter((d): d is string => !!d))];
      const attempts: MediaStreamConstraints[] = [
        ...ids.map((d) => ({ audio: false, video: { ...size, deviceId: { exact: d } } })),
        { audio: false, video: size },
        { audio: false, video: true },
      ];
      let lastErr: unknown = null;
      for (const constraints of attempts) {
        try {
          const s = await navigator.mediaDevices.getUserMedia(constraints);
          if (id !== requestId.current) {
            stopStream(s);
            return;
          }
          streamRef.current = s;
          setStream(s);
          setStatus('live');
          activeRef.current = s.getVideoTracks()[0]?.getSettings().deviceId ?? null;
          setActiveDeviceId(activeRef.current);
          void listDevices();
          return;
        } catch (err) {
          lastErr = err;
          if (err instanceof DOMException && err.name === 'NotAllowedError') break;
        }
      }
      if (id !== requestId.current) return;
      const { status: st, message } = classifyError(lastErr);
      setStatus(st);
      setError(message);
    },
    [listDevices, resolution],
  );

  useEffect(() => {
    if (tabletop) {
      setStatus('off');
      setStream(null);
      setActiveDeviceId(null);
      return;
    }
    void start();
    return () => {
      requestId.current++;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
  }, [start, tabletop]);

  const useTabletop = useCallback(() => {
    localStorage.setItem(SOURCE_KEY, 'tabletop');
    setTabletop(true);
  }, []);

  // A camera was plugged in or out. Switch to it if it's the chosen one, or if it's real and
  // the app is on a virtual camera (or none) without the user having picked that.
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener || isTestTableRequested() || tabletop) return;
    const onChange = async () => {
      const list = await listDevices();
      const active = list.find((d) => d.deviceId === activeRef.current);
      const want = preferred.current;
      if (want && want !== activeRef.current && list.some((d) => d.deviceId === want)) void start();
      else if (!want && firstRealCamera(list) && (!active || isVirtualCamera(active.label))) void start();
    };
    md.addEventListener('devicechange', onChange);
    return () => md.removeEventListener('devicechange', onChange);
  }, [listDevices, start, tabletop]);

  return { status, stream, error, devices, activeDeviceId, start, refreshDevices, tabletop, tabletopOffered, useTabletop };
}
