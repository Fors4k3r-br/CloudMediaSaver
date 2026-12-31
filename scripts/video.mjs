import assert from 'node:assert/strict';
import { restoreVideoDates } from '../src/mp4Dates.js';
import { videoLimits, quality, variant } from '../src/quality.js';

for (const [video, height, mbps] of [
  ['high', 2160, 35],
  ['balanced', 1080, 12],

  ['hd', 1080, 12],
]) {
  assert.deepEqual(videoLimits({ video }), { height, mbps });
}
assert.deepEqual(videoLimits({ video: 'economy' }), { height: 720, mbps: 2.5, audioKbps: 96 });
assert.equal(videoLimits({ video: 'original' }), null);
const optimized = { video: 'optimized' };
assert.deepEqual(videoLimits(optimized), { height: 1080, mbps: 5, audioKbps: 128 });
assert.equal(quality({ quality: optimized }).video, 'optimized');
assert.equal(variant({ video: 'balanced' }, 'video/mp4'), 'mp4-dates-v2-1080-12');
assert.notEqual(variant(optimized, 'video/mp4'), variant({ video: 'balanced' }, 'video/mp4'));
assert.notEqual(
  variant(optimized, 'video/mp4'),
  variant({ video: 'custom', videoHeight: 1080, videoMbps: 5 }, 'video/mp4'),
);
assert.equal(quality({ quality: { video: 'hd' } }).video, 'balanced');
const custom = { video: 'custom', videoHeight: 1440, videoMbps: 28 };
assert.deepEqual(videoLimits(custom), { height: 1440, mbps: 28 });
assert.notEqual(variant(custom, 'video/mp4'), variant({ ...custom, videoMbps: 29 }, 'video/mp4'));
assert.throws(() => videoLimits({ ...custom, videoMbps: 0 }));

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function atom(t, ...parts) {
  const payload = Buffer.concat(parts);
  return Buffer.concat([u32(8 + payload.length), Buffer.from(t, 'latin1'), payload]);
}
function timestamp(t, n, v) {
  const bytes = Buffer.alloc(v ? 20 : 12);
  bytes[0] = v;
  for (const [i, value] of [n, n + 1].entries()) {
    if (v) bytes.writeBigUInt64BE(BigInt(value), 4 + i * 8);
    else bytes.writeUInt32BE(value, 4 + i * 4);
  }
  return atom(t, bytes);
}
function track(handler, n, v) {
  return atom(
    'trak',
    timestamp('tkhd', n, v),
    atom('mdia', timestamp('mdhd', n + 2, v), atom('hdlr', Buffer.alloc(8), Buffer.from(handler))),
  );
}
const gps = atom('udta', atom('©xyz', Buffer.from('test')));
const media = atom('mdat', Buffer.alloc(300, 42));
for (const v of [0, 1]) {
  const input = atom('moov', timestamp('mvhd', 100, v), track('vide', 200, v), track('soun', 300, v), gps);
  const output = atom(
    'moov',
    timestamp('mvhd', 400, 1 - v),
    track('soun', 500, 1 - v),
    track('vide', 600, 1 - v),
  );
  const expected = atom(
    'moov',
    timestamp('mvhd', 100, 1 - v),
    track('soun', 300, 1 - v),
    track('vide', 200, 1 - v),
    gps,
  );
  for (const first of [true, false]) {
    const fixed = await restoreVideoDates(
      new Blob([input]),
      new Blob(first ? [output, media] : [media, output]),
    );
    const chunks = [];
    for (let i = 0; i < fixed.size; i += 23)
      chunks.push(Buffer.from(await (await fixed.slice(i, Math.min(i + 23, fixed.size))).arrayBuffer()));
    const bytes = Buffer.concat(chunks);
    assert.deepEqual(bytes.subarray(-expected.length), expected);
    assert.equal(bytes.indexOf(media), first ? output.length : 0);
  }
}
await assert.rejects(restoreVideoDates(new Blob([Buffer.alloc(10)]), new Blob([media])));
console.log('Vídeos: perfis, MP4 v0/v1, faixas invertidas, localização e leitura em blocos OK');
