import assert from 'node:assert/strict';
import { restoreMotionMovie, motionInputPlan, restoreVideoDates } from '../src/mp4Dates.js';
import {
  folderQuality,
  retryFiles,
  retrySource,
  retryRemote,
  retryDecision,
  retrySourceIssue,
  backupStats,
  backupSummary,
} from '../src/motionBackup.js';
import { stageJobs, originalSha1 } from '../src/receipt.js';
const hash = 'a'.repeat(64);
const profile = { photo: 'balanced', motion: 'economy', video: 'optimized' };
const fallback = {
  pairId: 'p',
  name: 'a.jpg',
  before: 6222062,
  after: 6222062,
  reason: 'Foto especial ou incerta • Original por segurança • Não foi possível validar os metadados MP4',
  details: { special: true, original: true, profile, sent256: hash },
};
const compressed = {
  ...fallback,
  name: 'b.jpg',
  after: 2298605,
  before: 6682533,
  uploaded: true,
  details: { ...fallback.details, original: false, motionOutcome: 'motion' },
};
const targets = retryFiles({
  files: [fallback, compressed, { ...fallback, name: 'c.jpg', reason: 'Original solicitado' }],
});
assert.equal(targets.size, 1);
const record = { ...fallback.details, identity: hash, id: 'x', tag: 'old', size: fallback.before };
const info = { size: fallback.before, lastModified: 321 };
assert(retrySource(fallback, record, info, profile));
for (const change of [
  { kept: 'keep' },
  { identity: 'b'.repeat(64) },
  { pendingDelete: {} },
  { original: false },
  { size: 3 },
])
  assert(!retrySource(fallback, { ...record, ...change }, info, profile));
assert(!retrySource(fallback, record, info, { ...profile, motion: 'balanced' }));
const remote = { id: 'x', eTag: 'old', size: info.size, file: { hashes: { sha256Hash: hash } } };
assert(retryRemote(record, remote, hash));
for (const change of [
  { deleted: true },
  { size: 23 },
  { id: 'y' },
  { eTag: 'new' },
  { file: { hashes: { sha256Hash: '123' } } },
])
  assert(!retryRemote(record, { ...remote, ...change }, hash));
assert(!retryRemote(record, remote, 'changed'));
await stageJobs(
  {
    stage: async (data) => {
      assert(data.inspectOnly);
      assert.deepEqual(data.cached, [false]);
      return { rows: [{}] };
    },
  },
  'id',
  [{ signature: 'photo', cached: false }],
  true,
);
const safety = { ...fallback, uploaded: true, details: { ...fallback.details, motionOutcome: 'safety' } };
const stats = backupStats([{ outcome: 'safety', saved: 0 }], [compressed, safety, safety]);
assert.deepEqual(stats, { motion: 1, safety: 3, saved: 4383928 });
assert.match(
  backupSummary({ sent: 4, deleted: 0, errors: 0, skipped: 0 }, stats, false),
  /1 foto comprimida com movimento.*3 originais.*4,38 MB/,
);
assert.deepEqual(backupStats([], [{ ...safety, uploaded: false }]), { safety: 1, motion: 0, saved: 0 });
const prefs = { special: 'motion', motionProfile: 'economy' };
assert.equal(
  folderQuality(profile, prefs),
  'Fotos · Equilibrado\nVídeos · Otimizado\nFotos em movimento · Econômico',
);
assert.match(folderQuality({ ...profile, photo: 'original' }, prefs), /movimento · Original$/);
assert.match(folderQuality(profile, { special: 'keep' }), /Só imagem/);

function u(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}
function box(name, ...parts) {
  const payload = Buffer.concat(parts);
  return Buffer.concat([u(8 + payload.length), Buffer.from(name), payload]);
}
function clip(
  delay,
  {
    wide = false,
    frames = 93,
    samples = 144,
    reverse = false,
    codec = 'hvc1',
    soundDuration = 30720,
    videoTicks = 1000,
    videoOnly = false,
    large = false,
  } = {},
) {
  const header = (name, rate, dur) => box(name, u(0), u(333), u(333), u(rate), u(dur));
  const tk = (id, dur) =>
    box(
      'tkhd',
      u(0),
      u(333),
      u(333),
      u(id),
      u(0),
      u(dur),
      Buffer.alloc(16),
      u(65536),
      Buffer.alloc(32),
      u(1440 * 65536),
      u(1080 * 65536),
    );
  function media(kind, rate, count, ticks, format) {
    return box(
      'mdia',
      header('mdhd', rate, count * ticks + (kind === 'soun' ? delay : 0)),
      box('hdlr', u(0), u(0), Buffer.from(kind)),
      box(
        'minf',
        box(
          'stbl',
          box('stsd', u(0), u(1), box(format)),
          box('stsz', u(0), u(1), u(count)),
          box('stts', u(0), u(1), u(count), u(ticks)),
          box('stsc', u(0), u(2), u(1), u(47), u(1), u(4), u(count - 141), u(1)),
          box(large ? 'co64' : 'stco', u(0), u(4), Buffer.alloc(large ? 32 : 16)),
        ),
      ),
    );
  }
  const video = box('trak', tk(1, 3100), media('vide', 30000, frames, videoTicks, codec));
  const entry = (n, start) =>
    wide
      ? Buffer.concat([u(0), u(n), u(start), u(start), u(65536)])
      : Buffer.concat([u(n), u(start), u(65536)]);
  const edits = delay
    ? box('edts', box('elst', u(wide ? 1 << 24 : 0), u(2), entry(delay, -1), entry(soundDuration, 0)))
    : Buffer.alloc(0);
  const sound = box('trak', tk(2, soundDuration + delay), edits, media('soun', 48000, samples, 1024, 'mp4a'));
  return Buffer.concat([
    box('ftyp', Buffer.from('mp42')),
    box(
      'moov',
      box('mvhd', header('mvhd', 10000, 33100).subarray(8), Buffer.alloc(80)),
      ...(videoOnly ? [video] : reverse ? [sound, video] : [video, sound]),
    ),
    box('mdat', Buffer.from('preserve')),
  ]);
}
const encode = (file, opts = {}) =>
  restoreVideoDates(new Blob([file]), new Blob([clip(0, { samples: 145, ...opts })]), async () => {}, {
    motion: true,
    samples: 1024,
    rate: 48000,
  });
for (const offset of [76, 1351, 2337, 285]) {
  const src = clip(offset, { wide: offset === 285, reverse: offset !== 76 });
  const plan = await motionInputPlan(new Blob([src]));
  assert.equal(plan.delay, offset / 10000);
  const normalized = Buffer.from(src);
  for (const { at, expected, value } of plan.patches) {
    assert.equal(normalized.readInt32BE(at), expected);
    normalized.writeUInt32BE(value, at);
  }
  assert.equal((await motionInputPlan(new Blob([normalized]))).delay, 0);
  assert.equal(normalized.indexOf('mdat'), src.indexOf('mdat'));
  const result = await encode(src);
  const output = Buffer.from(await (await result.slice(0, result.size)).arrayBuffer());
  const p = output.lastIndexOf('elst');
  assert(p > 0);
  assert.equal(output.readUInt32BE(p + 12), offset);
  assert.equal(output.readInt32BE(p + 16), -1);
  assert.equal(output.readInt32BE(p + 28), 1024);
  assert(output.includes(Buffer.from('preserve')));
}
await assert.rejects(encode(clip(1351), { samples: 139 }), /AAC.*esperado.*encontrado/);
await assert.rejects(encode(clip(1351), { frames: 92 }), /quadros.*93.*92/);
await assert.rejects(encode(clip(1351), { codec: 'avc1' }), /HEVC.*avc1/);
console.log('Movimento: atrasos, elst v0/v1, rejeição de cortes, resumo, cards e tentativa seletiva OK');

// Reproduce the Samsung log with a measured 2048-sample encoder delay.
for (const [delay, blocks, n, duration] of [
  [285, 3, 144, 30720],
  [1351, 8, 144, 30720],
  [2337, 12, 140, 29866],
]) {
  const source = new Blob([clip(delay, { samples: n, soundDuration: duration })]);
  const sourceFrames = n * 1024,
    silentFrames = blocks * 1024;
  const proof = {
    motion: true,
    rate: 48000,
    samples: 2048,
    sourceFrames,
    decodedFrames: sourceFrames + 2048 + silentFrames,
    channels: 2,
    silentFrames,
  };
  const repair = (override = {}, opts = {}) =>
    restoreVideoDates(
      source,
      new Blob([clip(0, { samples: n + 2 + blocks, large: blocks !== 8, ...opts })]),
      async () => {},
      { ...proof, ...override },
    );
  const restored = await repair();
  assert.equal(restored.trimmedBlocks, blocks);
  const bytes = Buffer.from(await (await restored.slice(0, restored.size)).arrayBuffer());
  const at = bytes.lastIndexOf('elst');
  assert.equal(bytes.readUInt32BE(at + 12), delay);
  assert.equal(bytes.readUInt32BE(at + 24), duration);
  assert.equal(bytes.readUInt32BE(at + 28), 2048);
  assert.equal(bytes.readUInt32BE(bytes.lastIndexOf('stsz') + 12), n + 2);
  assert.equal(bytes.readUInt32BE(bytes.lastIndexOf('stts') + 12), n + 2);
  assert.equal(bytes.readUInt32BE(bytes.lastIndexOf(blocks === 8 ? 'stco' : 'co64') + 8), 4);
  await assert.rejects(repair({ silentFrames: silentFrames - 1 }), /som detectado/);
  await assert.rejects(repair({ decodedFrames: undefined }), /incompleta/);
  await assert.rejects(repair({ sourceFrames: sourceFrames - 1 }), /bloco parcial/);
  await assert.rejects(repair({}, { videoTicks: 1004 }), /instante do quadro/);
}
console.log('AAC Samsung: 3, 8 e 12 blocos, proteção contra som, deriva e PCM incompleto OK');

// Real sample tables with four interleaved chunks, arbitrary packet contents
// and both widths of chunk offsets. The temporary encoder emits video only.
for (const large of [false, true]) {
  const video = () => new Uint8Array(clip(0, { videoOnly: true }));
  const name = large ? 'co64' : 'stco';
  const source = Buffer.concat([
    clip(1575, { large, wide: large, reverse: true }).subarray(0, -16),
    box('mdat', Buffer.from(Array.from({ length: 180 }, (_, i) => i))),
  ]);
  const offsets = source.indexOf(name) + 12,
    start = source.indexOf('mdat') + 4;
  const packets = [];
  for (const [i, n] of [47, 47, 47, 3].entries()) {
    const at = start + i * 50;
    if (large) source.writeBigUInt64BE(BigInt(at), offsets + 8 * i);
    else source.writeUInt32BE(at, offsets + 4 * i);
    packets.push(source.subarray(at, at + n));
  }
  const original = new Uint8Array(source);
  const result = Buffer.from(restoreMotionMovie(original, video()));
  assert.deepEqual(Buffer.from(original), source);
  assert(result.includes(Buffer.concat(packets)));
  assert.equal((await motionInputPlan(new Blob([result]))).delay, 0.1575);
  assert.throws(() => restoreMotionMovie(original, new Uint8Array(source)), /inesperado/);
  original.fill(0, offsets, offsets + (large ? 8 : 4));
  assert.throws(() => restoreMotionMovie(original, video()), /fora da mídia/);
  assert(!Buffer.from(restoreMotionMovie(video(), video())).includes('soun'));
}
console.log('Fotos em movimento com AAC original, tempos, stco/co64, sem áudio e offsets inválidos OK');

const fresh = { ...remote, eTag: 'new' };
const noHash = { ...fresh, file: { hashes: { quickXorHash: 'x' } } };
const changed = retryDecision(record, fresh, hash, { ...fresh });
assert(changed.ok && changed.item.eTag === 'new');
assert.match(changed.reason, /SHA-256/);
assert(retryRemote(record, fresh, hash, fresh));
assert(retryDecision(record, { ...noHash, eTag: 'old' }, hash, { ...noHash, eTag: 'old' }).ok);
const sent1 = originalSha1(new TextEncoder().encode('abc'));
assert.equal(sent1, 'a9993e364706816aba3e25717850c26c9cd0d89d');
const withSha1 = { ...fresh, file: { hashes: { sha1Hash: sent1.toUpperCase() } } };
assert(retryDecision({ ...record, sent1 }, withSha1, hash, withSha1).ok);
for (const [path, lookup, expected] of [
  [null, fresh, /caminho/],
  [fresh, false, /identificador/],
  [fresh, null, /removido/],
  [{ ...fresh, id: 'other' }, fresh, /Outro arquivo/],
  [fresh, { ...fresh, id: 'other' }, /Identificador/],
  [fresh, remote, /Versões/],
  [fresh, { ...fresh, eTag: '' }, /versão atual/],
  [fresh, { ...fresh, size: 99 }, /Tamanho/],
  [fresh, noHash, /não confirmou/],
  [noHash, noHash, /não confirmou/],
  [fresh, { ...fresh, file: { hashes: { sha256Hash: 'b'.repeat(64) } } }, /SHA-256/],
  [{ ...fresh, file: { hashes: { sha256Hash: 'bad' } } }, fresh, /SHA-256/],
  [{ ...fresh, cTag: 'a' }, { ...fresh, cTag: 'b' }, /Versões/],
  [fresh, { ...fresh, deleted: true }, /removido/],
  [withSha1, { ...fresh, file: { hashes: { sha256Hash: hash, sha1Hash: '0'.repeat(40) } } }, /SHA-1/],
]) {
  const result = retryDecision({ ...record, sent1 }, path, hash, lookup);
  assert(!result.ok && !result.item);
  assert.match(result.reason, expected);
}
assert.match(retrySourceIssue(fallback, null, info, profile), /Registro/);
assert.match(retrySourceIssue(fallback, { ...record, pendingDelete: true }, info, profile), /exclusão/);
console.log('Nova tentativa com versão atual, confirmação por ID, hashes e bloqueios detalhados OK');
