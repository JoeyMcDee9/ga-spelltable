import type { RawImage } from './pipeline';
import type { DetectMethod, FromWorker, ToWorker } from './protocol';
import type { Quad } from './quad';
import type { Point } from '../geometry';

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
type Pending = { resolve: (v: never) => void; reject: (e: Error) => void };

export interface LocateResult {
  /** Card outlines under the point, in frame pixels, likeliest first. */
  quads: Quad[];
  /** Each outline flattened to a 500x700 portrait card image. */
  images: RawImage[];
  ms: number;
  /** Which method found them (a border search that found nothing falls back to classic). */
  method: DetectMethod;
}

/** Promise wrapper around the OpenCV detection worker. One shared instance per page. */
export class Detector {
  readonly ready: Promise<number>;
  private worker: Worker;
  private pending = new Map<number, Pending>();
  private nextId = 1;

  constructor() {
    this.worker = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' });
    let onReady!: (ms: number) => void;
    let onFail!: (e: Error) => void;
    this.ready = new Promise((res, rej) => {
      onReady = res;
      onFail = rej;
    });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === 'ready') return onReady(m.ms);
      if (m.type === 'error' && m.id === undefined) return onFail(new Error(m.message));
      const p = this.pending.get(m.id!);
      if (!p) return;
      this.pending.delete(m.id!);
      if (m.type === 'error') p.reject(new Error(m.message));
      else if (m.type === 'locate') (p.resolve as (r: LocateResult) => void)({ quads: m.quads, images: m.images, ms: m.ms, method: m.method });
    };
    this.worker.onerror = (e) => {
      const err = new Error(e.message || 'Detector worker crashed');
      onFail(err);
      this.pending.forEach((p) => p.reject(err));
      this.pending.clear();
    };
  }

  private call<T>(msg: WithoutId<ToWorker>): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: never) => void, reject });
      this.worker.postMessage({ ...msg, id }, [msg.frame]);
    });
  }

  /** Find and flatten the card under `point` (frame pixels). The frame is transferred (unusable afterwards). */
  locate(frame: ImageBitmap, point: Point, method: DetectMethod = 'classic'): Promise<LocateResult> {
    return this.call({ type: 'locate', frame, point, method });
  }
}

let shared: Detector | null = null;
export function getDetector(): Detector {
  return (shared ??= new Detector());
}
