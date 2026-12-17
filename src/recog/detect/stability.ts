import { maxCornerShift, type Quad } from './quad';

export interface StabilityOptions {
  /** How long the card must stay still before it counts as stable. */
  holdMs?: number;
  /** Max corner movement, as a fraction of the quad diagonal, that still counts as still. */
  tolerance?: number;
  /** How long detection may drop out (blur, glare) before the card counts as gone. */
  graceMs?: number;
}

export interface StabilityState {
  stable: boolean;
  /** 0..1 progress toward stable. */
  progress: number;
  /** True once the card has been missing for longer than graceFrames. */
  gone: boolean;
}

/** Decides when a detected card has been held still long enough to capture. */
export class StabilityTracker {
  private anchor: Quad | null = null;
  private since = 0;
  private lastSeen = 0;
  private holdMs: number;
  private readonly tolerance: number;
  private readonly graceMs: number;

  constructor(opts: StabilityOptions = {}) {
    this.holdMs = opts.holdMs ?? 150;
    this.tolerance = opts.tolerance ?? 0.025;
    this.graceMs = opts.graceMs ?? 400;
  }

  /** Change how long a card must stay still (e.g. from a user setting); keeps the current anchor. */
  setHoldMs(ms: number) {
    this.holdMs = ms;
  }

  reset() {
    this.anchor = null;
  }

  update(q: Quad | null, now: number): StabilityState {
    if (!q) {
      if (this.anchor && now - this.lastSeen > this.graceMs) this.anchor = null;
      return { stable: false, progress: 0, gone: this.anchor === null };
    }
    this.lastSeen = now;
    const a = this.anchor;
    const diag = a ? Math.hypot(a[2].x - a[0].x, a[2].y - a[0].y) : 0;
    if (!a || maxCornerShift(q, a) > this.tolerance * diag) {
      this.anchor = q;
      this.since = now;
    }
    const progress = Math.min(1, (now - this.since) / this.holdMs);
    return { stable: progress >= 1, progress, gone: false };
  }
}
