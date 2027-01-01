import assert from 'node:assert/strict';
import { specialPhoto, specialMode, canRemove, deletionPlan, removeVerified } from '../src/protection.js';
import { compressPhoto } from '../src/compress.js';
import { BackupStorage, HISTORY, boundedHistory } from '../src/storage.js';
import { stageJobs } from '../src/receipt.js';
const jpeg = (marker = [], tail = []) =>
  new Uint8Array([
    255,
    216,
    ...marker,
    255,
    192,
    0,
    11,
    8,
    0,
    1,
    0,
    1,
    1,
    1,
    17,
    0,
    255,
    218,
    0,
    8,
    1,
    1,
    0,
    0,
    63,
    0,
    42,
    255,
    0,
    42,
    255,
    217,
    ...tail,
  ]);
assert.equal(specialPhoto(jpeg()), false);
const special = [
  jpeg([255, 225, 0, 5, 88, 77, 80]),
  jpeg([255, 226, 0, 6, 77, 80, 70, 0]),
  jpeg([], jpeg()),
  jpeg([], [1, 2, 3]),
  jpeg().slice(0, -1),
  jpeg([255, 225, 255, 255]),
  new Uint8Array([1]),
];
for (const bytes of special) {
  assert(specialPhoto(bytes));
  const blob = new Blob([bytes], { type: 'image/jpeg' });
  assert.equal(await compressPhoto(blob), blob);
}
assert.equal(specialMode({}), 'original');
assert.equal(specialMode({ special: 'unknown' }), 'original');
const base = { original: false, method: 'upload-delete' };
for (const mime of ['image/jpeg', 'video/mp4']) {
  assert(!canRemove({}, { ...base, mime }));
  assert(canRemove({ deleteCompressed: true }, { ...base, mime }));
  assert(!canRemove({ deleteCompressed: true }, { ...base, mime, method: 'upload' }));
}
for (const [mode, original, compressed] of [
  ['original', true, false],
  ['keep', false, false],
  ['loss', true, true],
]) {
  for (const [flag, expected] of [
    [true, original],
    [false, compressed],
  ])
    assert.equal(
      canRemove({ special: mode, deleteCompressed: true }, { ...base, special: true, original: flag }),
      expected,
    );
}
const pair = { id: 1, accountId: 'a', remote: 'pictures', method: base.method };
const info = { uri: 'u', size: 100, lastModified: 25 },
  prefs = { deleteCompressed: true };
const record = {
  ...base,
  id: 'file',
  size: 50,
  sent256: 'b'.repeat(64),
  pendingDelete: deletionPlan(pair, info, base, prefs),
};
const item = { id: 'file', size: 50, file: { hashes: { sha256Hash: record.sent256 } } };
let deleted = 0;
const actions = {
  lookup: async () => item,
  settings: () => ({ pair, prefs }),
  checkpoint: async () => {},
  remove: async (local) => {
    assert.deepEqual(local, info);
    deleted++;
    return { ok: true };
  },
};
const [job] = await stageJobs(
  { stage: async () => ({ rows: [{ receipt: JSON.stringify(record), resume: false }] }) },
  'a',
  [{ signature: 'file' }],
);
for (const wrong of [
  null,
  { ...item, id: 'other' },
  { ...item, size: 49 },
  { ...item, file: {} },
  { ...item, file: { hashes: { sha256Hash: 'a'.repeat(64) } } },
])
  assert(
    ['unverified', 'stale'].includes(
      await removeVerified(job.record, info, { ...actions, lookup: async () => wrong }),
    ),
  );
for (const change of [{ size: 101 }, { uri: 'new' }, { lastModified: 26 }])
  assert.equal(await removeVerified(record, { ...info, ...change }, actions), 'changed');
assert.equal(
  await removeVerified(record, info, {
    ...actions,
    lookup: async () => {
      prefs.deleteCompressed = false;
      return item;
    },
  }),
  'blocked',
);
assert.equal(deleted, 0);
prefs.deleteCompressed = true;
assert.equal(await removeVerified(job.record, info, actions), 'deleted');
assert.equal(deleted, 1);
const legacy = new Map([
  [HISTORY, '[]'],
  ['cloudMediaSaver_dedupIndex_v1', '{"ok":1}'],
  ['cmsChanges1:a', '{"rows":[]}'],
  ['other', 'untouched'],
]);
const old = { getItem: (k) => legacy.get(k) ?? null, removeItem: (k) => legacy.delete(k) };
const db = new Map(),
  native = {
    store: async ({ key, value, write }) => {
      if (write) db.set(key, value);
      return { ok: true, value: db.get(key) };
    },
  };
for (const store of [
  async () => {
    throw Error('disk full');
  },
  async () => ({ ok: true, value: 'wrong' }),
]) {
  await assert.rejects(new BackupStorage({ store }, old).init([]));
  assert.equal(legacy.get(HISTORY), '[]');
}
const view = new BackupStorage(native, old);
await view.init([{ id: 'a' }]);
assert.equal(legacy.size, 1);
assert.equal(db.size, 3);
assert.equal(view.getItem('cmsChanges1:a'), '{"rows":[]}');
const run = { files: [{ thumb: 'x'.repeat(65536) }], notes: [] };
const limited = boundedHistory(Array(70).fill(run));
assert.equal(limited.length, 50);
assert.equal(limited.filter((r) => r.files[0].thumb).length, 16);
console.log('Proteção, retomada de exclusões, migração e limites OK');
const invalidExif = [69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 255, 255, 255, 255, 0, 0, 0, 0, 0, 0];
assert(specialPhoto(jpeg([255, 225, 0, invalidExif.length + 2, ...invalidExif])));
