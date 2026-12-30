import assert from 'node:assert/strict';
import { extractExif } from '../src/compress.js';
// JPEG mínimo com EXIF little-endian e Orientation = 6
const jpg = Uint8Array.from([255,216,255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0,255,218]);
const exif = extractExif(jpg);
assert.equal(exif.length, 36);
assert.equal(exif[28], 1);
assert.equal(extractExif(Uint8Array.from([255,216,255,218])), null);
console.log('EXIF: OK');
