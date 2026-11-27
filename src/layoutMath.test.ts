import assert from 'node:assert/strict';
import { computeBoxes } from './layoutMath.ts';
import { DEFAULT_LAYOUT } from './types.ts';

// 1. Standard 1080p clip with DEFAULT_LAYOUT
const b1080 = computeBoxes(1920, 1080, DEFAULT_LAYOUT);
assert.deepEqual(b1080, {
  gpW: 1944,
  gpH: 1094,
  gpX: -432,
  gpY: 567,
  cropX: 38,
  cropY: 44,
  cropW: 460,
  cropH: 260,
  wcW: 670,
  wcH: 378,
  wcX: 205,
  wcY: 157,
  wcRadius: 30,
});

// 2. Same normalized preset on 720p clip preserves exact output placement
const b720 = computeBoxes(1280, 720, DEFAULT_LAYOUT);
assert.equal(b720.gpW, b1080.gpW);
assert.equal(b720.gpH, b1080.gpH);
assert.equal(b720.wcW, b1080.wcW);
assert.equal(b720.wcX, b1080.wcX);

// 3. Extreme boundary crop never exceeds source bounds or odd numbers
const edge = computeBoxes(1920, 1080, {
  ...DEFAULT_LAYOUT,
  webcam: { ...DEFAULT_LAYOUT.webcam, cropX: 0.99, cropY: 0.99, cropW: 0.5, cropH: 0.5 },
});
assert.ok(edge.cropX + edge.cropW <= 1920);
assert.ok(edge.cropY + edge.cropH <= 1080);
assert.equal(edge.cropW % 2, 0);
assert.equal(edge.cropH % 2, 0);

console.log('layoutMath parity tests passed.');
