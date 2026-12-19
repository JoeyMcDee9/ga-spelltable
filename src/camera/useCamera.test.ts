import { describe, expect, it } from 'vitest';
import { isVirtualCamera } from './useCamera';

describe('isVirtualCamera', () => {
  it('spots virtual cameras', () => {
    for (const label of ['OBS Virtual Camera', 'OBS-Camera', 'Snap Camera', 'XSplit VCam', 'ManyCam Virtual Webcam', 'NVIDIA Broadcast']) {
      expect(isVirtualCamera(label), label).toBe(true);
    }
  });
  it('leaves real cameras alone', () => {
    for (const label of ['4K USB Camera (32e4:9415)', 'ILCE-7RM5', 'Logitech BRIO', 'Integrated Webcam', 'Lobster Cam']) {
      expect(isVirtualCamera(label), label).toBe(false);
    }
  });
});
