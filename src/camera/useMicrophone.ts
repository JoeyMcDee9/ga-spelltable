import { useCallback, useEffect, useRef, useState } from 'react';

const DEVICE_KEY = 'archived-historia.mic.device';

export interface MicrophoneState {
  track: MediaStreamTrack | null;
  devices: MediaDeviceInfo[];
  activeDeviceId: string | null;
  muted: boolean;
  error: string | null;
  start: (deviceId?: string) => Promise<void>;
  setMuted: (muted: boolean) => void;
  refreshDevices: () => Promise<void>;
}

/**
 * The microphone for voice chat, with echo cancellation and noise suppression on (the other
 * player's voice comes out of the speakers). Muting disables the track, so no audio is sent.
 */
export function useMicrophone(enabled: boolean): MicrophoneState {
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [muted, setMutedState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const mutedRef = useRef(false);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    setDevices((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'));
  }, []);

  const start = useCallback(
    async (deviceId?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) return;
      if (deviceId !== undefined) localStorage.setItem(DEVICE_KEY, deviceId);
      const want = deviceId ?? localStorage.getItem(DEVICE_KEY) ?? undefined;
      const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      let stream: MediaStream | null = null;
      for (const audio of [want ? { ...base, deviceId: { exact: want } } : null, base].filter(Boolean) as MediaTrackConstraints[]) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
          break;
        } catch (err) {
          setError(err instanceof Error && err.name === 'NotAllowedError' ? 'Microphone permission was denied.' : 'No microphone could be opened.');
        }
      }
      if (!stream) return;
      trackRef.current?.stop();
      const t = stream.getAudioTracks()[0] ?? null;
      if (t) t.enabled = !mutedRef.current;
      trackRef.current = t;
      setTrack(t);
      setError(null);
      setActiveDeviceId(t?.getSettings().deviceId ?? null);
      void refreshDevices();
    },
    [refreshDevices],
  );

  const setMuted = useCallback((m: boolean) => {
    mutedRef.current = m;
    setMutedState(m);
    if (trackRef.current) trackRef.current.enabled = !m;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void start();
    return () => {
      trackRef.current?.stop();
      trackRef.current = null;
      setTrack(null);
    };
  }, [enabled, start]);

  return { track, devices, activeDeviceId, muted, error, start, setMuted, refreshDevices };
}
