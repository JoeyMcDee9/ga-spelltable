import cvModule from '@techstark/opencv-js';
import { resolveCv, type CV } from './cvTypes';

export type { CV };

let cached: Promise<CV> | null = null;

/** The OpenCV.js runtime (browser/worker). Imported statically, so only load this module where it's needed. */
export function loadCv(): Promise<CV> {
  return (cached ??= resolveCv(cvModule));
}
