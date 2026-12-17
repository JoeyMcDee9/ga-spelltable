import { useCallback, useEffect, useRef, useState } from 'react';
import { createTestTableStream, isTestTableRequested } from './testTable';

export type CameraStatus = 'idle' | 'requesting' | 'live' | 'denied' | 'unavailable' | 'insecure' | 'error';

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
}

const DEVICE_KEY = 'archived-historia.camera.device';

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
export function useCamera(resolution: Resolution): CameraState {
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestId = useRef(0);
  const preferred = useRef<string | undefined>(localStorage.getItem(DEVICE_KEY) ?? undefined);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const all = await navigator.mediaDevices.enumerateDevices();
    setDevices(all.filter((d) => d.kind === 'videoinput'));
  }, []);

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
      const id = ++requestId.current;
      stopStream(streamRef.current);
      streamRef.current = null;
      setStatus('requesting');
      setError(null);

      const size: MediaTrackConstraints = { width: { ideal: Math.round((resolution * 16) / 9) }, height: { ideal: resolution }, frameRate: { ideal: 30 } };
      const want = preferred.current;
      const attempts: MediaStreamConstraints[] = [
        ...(want ? [{ audio: false, video: { ...size, deviceId: { exact: want } } }] : []),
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
          setActiveDeviceId(s.getVideoTracks()[0]?.getSettings().deviceId ?? null);
          void refreshDevices();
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
    [refreshDevices, resolution],
  );

  useEffect(() => {
    void start();
    return () => {
      requestId.current++;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
  }, [start]);

  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    md.addEventListener('devicechange', refreshDevices);
    return () => md.removeEventListener('devicechange', refreshDevices);
  }, [refreshDevices]);

  return { status, stream, error, devices, activeDeviceId, start };
}
