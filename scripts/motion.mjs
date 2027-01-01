import assert from 'node:assert/strict';
import { parseMotion, motionProfiles, motionProfile, assembleMotion, compressMotion } from '../src/motion.js';
import { specialPhoto, canRemove, specialMode } from '../src/protection.js';
import { savedQuality } from '../src/mediaDetails.js';
import { decide } from '../src/backupPolicy.js';

assert.equal(motionProfile({}), 'balanced');
assert.equal(motionProfile({ motionProfile: 'bad' }), 'balanced');
assert.equal(specialMode({}), 'original');
assert.equal(specialMode({ special: 'motion' }), 'motion');
for (const original of [true, false]) {
  assert.equal(
    canRemove(
      { special: 'motion', deleteCompressed: true },
      { method: 'upload-delete', special: true, original },
    ),
    false,
  );
}
assert.deepEqual(
  Object.values(motionProfiles).map((p) => [p.jpeg, p.height, p.mbps, p.audioKbps]),
  [
    [95, 1080, 7, 0],
    [90, 1080, 4, 0],
    [88, 720, 2.5, 0],
    [85, 720, 1.5, 0],
  ],
);
const prior = {
  id: '1',
  tag: 'a',
  mime: 'image/jpeg',
  identity: '1',
  original: false,
  profile: { motion: 'balanced' },
};
assert.equal(savedQuality(prior), 'Movimento • Equilibrado');
assert.equal(
  decide('best', { id: '1', eTag: 'a' }, { ...prior, profile: { motion: 'economy' } }, prior),
  'keep',
);

function le(i) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(i);
  return b;
}
function segment(tag, body) {
  const b = Buffer.from(body),
    h = Buffer.from([255, tag, 0, 0]);
  h.writeUInt16BE(b.length + 2, 2);
  return Buffer.concat([h, b]);
}
// A video-only container reaches the mock encoder and a simulated invalid MP4.
function atom(name, ...parts) {
  const payload = Buffer.concat(parts),
    size = Buffer.alloc(4);
  size.writeUInt32BE(payload.length + 8);
  return Buffer.concat([size, Buffer.from(name), payload]);
}
const mp4 = Buffer.concat([
  atom('ftyp', Buffer.from('mp42    ')),
  atom(
    'moov',
    atom(
      'trak',
      atom('mdia', atom('hdlr', Buffer.alloc(8), Buffer.from('vide')), atom('minf', atom('stbl'))),
    ),
  ),
  atom('mdat', Buffer.alloc(150)),
]);
const motion = Buffer.concat([le(1), le(16), Buffer.from('MotionPhoto_Data'), mp4]);
const directory = Buffer.concat([
  Buffer.from('SEFH'),
  le(1),
  le(1),
  le(1),
  le(motion.length),
  le(motion.length),
  le(24),
  Buffer.from('SEFT'),
]);
const xmp =
  'http://ns.adobe.com/xap/1.0/\0 GCamera:MotionPhoto="1" Item:Semantic="MotionPhoto" Item:Padding="24" Item:Length="' +
  (mp4.length + directory.length) +
  '"';
const pixels = Buffer.concat([
  segment(192, [8, 0, 3, 0, 4, 1, 1, 17, 0]),
  segment(218, [1, 1, 0, 0, 63, 0]),
  Buffer.from([1, 255, 217]),
]);
const jpg = Buffer.concat([
  Buffer.from([255, 216]),
  segment(225, 'Exif\0\0'),
  segment(225, xmp),
  pixels,
  motion,
  directory,
]);
const data = new Uint8Array(jpg),
  photo = parseMotion(data);
assert(specialPhoto(data));
assert.throws(() => parseMotion(data.slice(0, -1)));
const wrong = data.slice();
wrong[photo.digits.at] = 57;
assert.throws(() => parseMotion(wrong));
const out = await assembleMotion(
  data,
  photo,
  new Blob([mp4.subarray(0, 32)]),
  85,
  async (raw) => new Uint8Array(await raw.arrayBuffer()),
);
const copy = parseMotion(new Uint8Array(await out.arrayBuffer()));
assert.equal(copy.end - copy.offset, 32);
assert.deepEqual(Buffer.from(data), jpg);
const file = new Blob([data]);
const removed = [];
const mock = {
  motionInput: async () => ({ uri: 'temp' }),
  compress: async ({ motion, audioKbps }) => {
    assert.equal(motion, true);
    assert.equal(audioKbps, 0);
    return { uri: 'out', size: 10 };
  },
  audioDelay: async () => {
    throw Error('Sincronismo inconclusivo');
  },
  remove: async ({ uri }) => removed.push(uri),
};
for (const id of Object.keys(motionProfiles)) {
  const result = await compressMotion(
    file,
    data,
    'in',
    id,
    mock,
    () => new Blob([new Uint8Array(10)]),
    async () => {},
  );
  assert.equal(result.blob, file);
  assert.match(result.reason, /Validação MP4/);
  assert.deepEqual(removed.splice(0), ['temp', 'out']);
}
assert.equal((await compressMotion(file, wrong, 'in', 'economy', mock, null, async () => {})).blob, file);
await assert.rejects(
  compressMotion(file, data, 'in', 'balanced', mock, null, async () => {
    throw Error('Cancelado');
  }),
  /Cancelado/,
);
console.log('Movimento Samsung, perfis, proteção do original, falha de validação MP4 e limpeza OK');
