import assert from 'node:assert/strict';
import { formatSize, savedQuality, lookupDetails, checkedCopy, detailsPrefix } from '../src/mediaDetails.js';
import { stamp, indexKey } from '../src/backupPolicy.js';
const pair = { accountId: 'a', remote: 'Nuvem/Férias', quality: { video: 'optimized' } };
const file = {
  relativePath: 'A,"B".mp4',
  uri: 'content://teste',
  size: 61657953,
  lastModified: 123,
  mimeType: 'video/mp4',
};
const profile = { video: 'economy' };
const key = stamp(pair, file, profile);
const row = { id: 'id', tag: 't', mime: file.mimeType, profile, original: false, size: 11626407 };
const storage = { getItem: (k) => (k === indexKey('a') ? JSON.stringify({ rows: [[key, row]] }) : null) };
const journal = {
  lookup: async ({ prefix, account }) => ({
    rows:
      account === 'a' && key.startsWith(prefix)
        ? [
            {
              key,
              receipt: JSON.stringify({
                id: 'id',
                tag: 't',
                size: 11626407,
                method: 'upload',
                mode: 'manual',
              }),
            },
          ]
        : [],
  }),
};
assert.ok(key.startsWith(detailsPrefix(pair, file)));
const [r] = await lookupDetails(pair, file, journal, storage);
assert.equal(r.method, 'upload');
assert.equal(savedQuality(r), 'Econômico');
assert.equal(formatSize(r.size), '11,63 MB');
assert.equal(formatSize(file.size), '61,66 MB');
assert.equal(formatSize(432), '432 B');
assert.equal(savedQuality({ ...row, original: true }), 'Original');
assert.equal(savedQuality({ ...row, kept: 'ask' }), null);
assert.equal(savedQuality({ ...row, unknown: true }), null);
assert.equal(savedQuality({ ...row, mime: 'image/jpeg', profile: { photo: 'balanced' } }), 'Equilibrado');
assert.equal(savedQuality(checkedCopy(r, { id: 'id', eTag: 't', size: r.size })), 'Econômico');
assert.equal(savedQuality(checkedCopy(r, { id: 'id', eTag: 'changed', size: r.size })), null);
assert.equal(checkedCopy(r, null).size, undefined);
for (const change of [{ uri: 'other' }, { relativePath: 'sub/a.mp4' }, { size: 678 }, { lastModified: 321 }])
  assert.deepEqual(await lookupDetails(pair, { ...file, ...change }, journal, storage), []);
assert.deepEqual(await lookupDetails({ ...pair, accountId: 'b' }, file, journal, storage), []);
assert.deepEqual(await lookupDetails({ ...pair, remote: 'Other' }, file, journal, storage), []);
console.log('Detalhes da galeria, histórico por versão e cópias alteradas OK');
