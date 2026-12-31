import assert from 'node:assert/strict';
import { extractExif } from '../src/compress.js';
// JPEG mínimo com EXIF little-endian e Orientation = 6
const jpg = Uint8Array.from([
  255, 216, 255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1, 0, 0,
  0, 6, 0, 0, 0, 0, 0, 0, 0, 255, 218,
]);
const exif = extractExif(jpg);
assert.equal(exif.length, 36);
assert.equal(exif[28], 1);
assert.equal(extractExif(Uint8Array.from([255, 216, 255, 218])), null);
console.log('EXIF: OK');

for (const le of [true, false]) {
  const data = new Uint8Array(100),
    v = new DataView(data.buffer);
  data.set([255, 216, 255, 225, 0, 92, 69, 120, 105, 102, 0, 0, le ? 73 : 77, le ? 73 : 77]);
  const u16 = (o, n) => v.setUint16(o, n, le),
    u32 = (o, n) => v.setUint32(o, n, le);
  u16(14, 42);
  u32(16, 8);
  u16(20, 2);
  function entry(o, tag, type, x) {
    u16(o, tag);
    u16(o + 2, type);
    u32(o + 4, 1);
    (type === 3 ? u16 : u32)(o + 8, x);
  }
  entry(22, 0x112, 3, 6);
  entry(34, 0x8769, 4, 38);
  u16(50, 2);
  entry(52, 0xa002, 4, 4000);
  entry(64, 0xa003, 3, 2252);
  const out = new DataView(extractExif(data, 2252, 4000).buffer);
  assert.equal(out.getUint16(28, le), 1);
  assert.equal(out.getUint32(58, le), 2252);
  assert.equal(out.getUint16(70, le), 4000);
  assert.equal(v.getUint16(30, le), 6);
}
console.log('Dimensões EXIF SHORT/LONG em ambas as ordens de bytes: OK');
