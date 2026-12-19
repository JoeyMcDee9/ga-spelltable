/**
 * A direct WebRTC connection (player ↔ player, or player ↔ spectator): camera video, microphone audio and
 * a reliable data channel for game messages. WebRTC encrypts all of it (DTLS-SRTP / DTLS);
 * the session descriptions that carry the encryption fingerprints travel sealed through
 * the signaling relay (see crypto.ts).
 *
 * Uses the "perfect negotiation" pattern, so either side can add or change tracks at any
 * time. To avoid the two first offers crossing, the host always makes the first offer: the
 * guest (the polite side) holds back its data channel and tracks until it has answered.
 */
import { safetyWords } from './crypto';

/**
 * Signaling messages. `sid` is the sender's connection session: a new one whenever an app
 * (re)creates its connection, so the other side knows to start over instead of mixing two
 * sessions. A guest announces itself with 'ready' so the host makes a fresh offer.
 */
export type SignalPayload = { sid: string } & (
  | { k: 'sdp'; description: RTCSessionDescriptionInit }
  | { k: 'ice'; candidate: RTCIceCandidateInit | null }
  | { k: 'ready' }
);
type Unsent = { k: 'sdp'; description: RTCSessionDescriptionInit } | { k: 'ice'; candidate: RTCIceCandidateInit | null } | { k: 'ready' };

export type LinkState = 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed';

export interface PeerEvents {
  /** Send this to the other player through signaling. */
  signal: (payload: SignalPayload) => void;
  remoteStream: (stream: MediaStream) => void;
  message: (raw: string) => void;
  channelOpen: () => void;
  state: (state: LinkState) => void;
}

const DEFAULT_ICE: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];

/** Extra STUN/TURN servers can be given at build time as JSON in VITE_ICE_SERVERS. */
function iceServers(): RTCIceServer[] {
  const extra = import.meta.env.VITE_ICE_SERVERS as string | undefined;
  if (!extra) return DEFAULT_ICE;
  try {
    return [...DEFAULT_ICE, ...(JSON.parse(extra) as RTCIceServer[])];
  } catch {
    return DEFAULT_ICE;
  }
}

export function isSignalPayload(v: unknown): v is SignalPayload {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  if (typeof p.sid !== 'string' || !/^[a-z0-9]{8,32}$/.test(p.sid)) return false;
  if (p.k === 'ready') return true;
  if (p.k === 'sdp') {
    const d = p.description as Record<string, unknown> | undefined;
    return !!d && (d.type === 'offer' || d.type === 'answer') && typeof d.sdp === 'string' && d.sdp.length < 200_000;
  }
  if (p.k === 'ice') return p.candidate === null || (typeof p.candidate === 'object' && p.candidate !== null);
  return false;
}

export class PeerLink {
  readonly pc: RTCPeerConnection;
  /** This connection's session id (sent with every signaling message). */
  readonly sid = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
  /** The other side's session id, once heard. */
  remoteSid: string | null = null;
  private channel: RTCDataChannel | null = null;
  /** Guest only: false until the host's first offer has been answered. */
  private started: boolean;
  private pendingTracks = new Map<'video' | 'audio', MediaStreamTrack | null>();
  private readonly localStream = new MediaStream();
  private readonly senders = new Map<'video' | 'audio', RTCRtpSender>();
  private makingOffer = false;
  private ignoreOffer = false;
  private closed = false;

  constructor(
    private readonly polite: boolean,
    private readonly ev: PeerEvents,
    /** Cap our outgoing video (e.g. to spectators, so each costs less upload). */
    private readonly maxVideoKbps?: number,
  ) {
    const pc = new RTCPeerConnection({ iceServers: iceServers() });
    this.pc = pc;
    this.started = !polite;
    if (this.started) this.openChannel();

    pc.onnegotiationneeded = async () => {
      if (!this.started) return;
      try {
        this.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) this.out({ k: 'sdp', description: pc.localDescription.toJSON() });
      } catch (err) {
        console.warn('negotiation failed', err);
      } finally {
        this.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => this.out({ k: 'ice', candidate: candidate ? candidate.toJSON() : null });
    // A guest says it's here, so the host (re)starts with a fresh offer.
    if (polite) queueMicrotask(() => this.out({ k: 'ready' }));

    let remote: MediaStream | null = null;
    pc.ontrack = ({ track, streams }) => {
      remote = streams[0] ?? remote ?? new MediaStream();
      if (!remote.getTracks().includes(track)) remote.addTrack(track);
      ev.remoteStream(remote);
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'failed') pc.restartIce();
      if (s === 'connected' || s === 'disconnected' || s === 'failed' || s === 'closed') ev.state(s);
      else ev.state('connecting');
    };
  }

  private out(p: Unsent): void {
    if (!this.closed) this.ev.signal({ ...p, sid: this.sid } as SignalPayload);
  }

  /** Pre-agreed channel id: both sides make the same channel, no in-band announcement. */
  private openChannel(): void {
    const ch = this.pc.createDataChannel('game', { negotiated: true, id: 0, ordered: true });
    ch.onopen = () => this.ev.channelOpen();
    ch.onmessage = (e) => {
      if (typeof e.data === 'string') this.ev.message(e.data);
    };
    this.channel = ch;
  }

  /** Handle an offer / answer / ICE candidate from the other player. Call these in order. */
  async handleSignal(p: SignalPayload): Promise<void> {
    if (this.closed) return;
    const pc = this.pc;
    if (p.k === 'ready') return;
    if (p.k === 'sdp') {
      const d = p.description;
      const collision = d.type === 'offer' && (this.makingOffer || pc.signalingState !== 'stable');
      this.ignoreOffer = !this.polite && collision;
      if (this.ignoreOffer) return;
      await pc.setRemoteDescription(d);
      if (d.type === 'offer') {
        await pc.setLocalDescription();
        if (pc.localDescription) this.out({ k: 'sdp', description: pc.localDescription.toJSON() });
        if (!this.started) {
          // Guest: first offer answered. Now join the data channel and send our camera/mic.
          this.started = true;
          this.openChannel();
          for (const [kind, track] of this.pendingTracks) await this.setTrack(kind, track);
          this.pendingTracks.clear();
        }
      }
    } else {
      try {
        await pc.addIceCandidate(p.candidate ?? undefined);
      } catch (err) {
        if (!this.ignoreOffer) console.warn('bad ICE candidate', err);
      }
    }
  }

  /** Send our camera or microphone (or null for nothing). Swapping devices needs no renegotiation. */
  async setTrack(kind: 'video' | 'audio', track: MediaStreamTrack | null): Promise<void> {
    if (this.closed) return;
    if (!this.started) {
      this.pendingTracks.set(kind, track);
      return;
    }
    const sender = this.senders.get(kind);
    for (const t of this.localStream.getTracks()) if (t.kind === kind && t !== track) this.localStream.removeTrack(t);
    if (track && !this.localStream.getTracks().includes(track)) this.localStream.addTrack(track);
    if (sender) {
      if (sender.track !== track) await sender.replaceTrack(track);
    } else if (track) {
      const sender = this.pc.addTrack(track, this.localStream);
      this.senders.set(kind, sender);
      if (kind === 'video' && this.maxVideoKbps) {
        const params = sender.getParameters();
        params.encodings = params.encodings?.length ? params.encodings : [{}];
        for (const e of params.encodings) e.maxBitrate = this.maxVideoKbps * 1000;
        await sender.setParameters(params).catch(() => undefined);
      }
    }
  }

  send(msg: unknown): boolean {
    if (this.channel?.readyState !== 'open') return false;
    this.channel.send(JSON.stringify(msg));
    return true;
  }

  get channelOpen(): boolean {
    return this.channel?.readyState === 'open';
  }

  /** Four words both players should see identically (compare them by voice to rule out a man in the middle). */
  async safetyWords(): Promise<string[] | null> {
    const l = this.pc.currentLocalDescription?.sdp;
    const r = this.pc.currentRemoteDescription?.sdp;
    return l && r ? safetyWords(l, r) : null;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.channel?.close();
    this.pc.close();
  }
}
