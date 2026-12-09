import { describe, expect, it } from 'vitest';
import { createTrayIconPng } from '../../electron/trayIcon';

describe('createTrayIconPng', () => {
  it('generates a valid RGBA PNG buffer with requested dimensions', () => {
    const png = createTrayIconPng(64);
    // PNG magic bytes
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    // IHDR width and height at bytes 16..24
    expect(png.readUInt32BE(16)).toBe(64);
    expect(png.readUInt32BE(20)).toBe(64);
    expect(png.length).toBeGreaterThan(200);
  });
});
