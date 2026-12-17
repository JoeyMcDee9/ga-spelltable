// OpenCV.js has no useful TypeScript types for the calls we make; keep `any` contained here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

/** Resolve an OpenCV.js export: a Promise in 5.x, a Module needing onRuntimeInitialized in older builds. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function resolveCv(m: any): Promise<CV> {
  if (m instanceof Promise) return await m;
  if (m.Mat) return m;
  await new Promise<void>((resolve) => {
    m.onRuntimeInitialized = () => resolve();
  });
  return m;
}
