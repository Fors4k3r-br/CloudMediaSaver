import assert from 'node:assert/strict';
import { Changes, stamp, decide, permitted } from '../src/backupPolicy.js';
import { videoLimits, variant } from '../src/quality.js';
const db = new Map(),
  storage = { getItem: (k) => db.get(k), setItem: (k, v) => db.set(k, v) };
const pair = { remote: 'Camera' },
  profile = { photo: 'balanced' },
  mime = 'image/jpeg';
const key = (i, extra = {}) =>
  stamp(
    pair,
    { uri: 'file' + i, relativePath: i + '.jpg', size: 42, lastModified: 123, mimeType: mime, ...extra },
    profile,
  );
const first = new Changes('a', storage);
await first.refresh(async () => ({ cursor: '1', changes: new Map() }));
for (let i = 0; i < 500; i++) first.remember(key(i), { id: String(i), tag: 'v1' });
assert.equal(first.save(), true);
const next = new Changes('a', storage);
assert.ok(!next.matches(key(1), 'ask'));
await next.refresh(async (cursor) => {
  assert.equal(cursor, '1');
  return { cursor: '2', changes: new Map() };
});
assert.deepEqual(
  Array.from({ length: 501 }, (_, i) => i).filter((i) => !next.matches(key(i), 'ask')),
  [500],
);
assert.ok(!next.matches(key(1, { lastModified: 124 }), 'ask'));
await next.refresh(async () => ({
  cursor: '3',
  changes: new Map([
    ['1', { deleted: true }],
    ['2', { eTag: 'v2' }],
    ['3', { eTag: 'v1' }],
  ]),
}));
assert.ok(!next.matches(key(1), 'ask') && !next.matches(key(2), 'ask') && next.matches(key(3), 'ask'));
next.remember(key(2), { id: '2', tag: 'v2', kept: 'keep' });
assert.ok(!next.matches(key(2), 'replace') && next.matches(key(2), 'keep'));
assert.equal(new Changes('b', storage).rows.size, 0);
const remote = { id: '5', eTag: 'v1' },
  local = { identity: 'same', mime, profile },
  prior = { ...local, id: '5', tag: 'v1', profile: { photo: 'economy' } };
assert.equal(decide('best', remote, local, prior), 'replace');
assert.equal(decide('best', remote, local, { ...prior, original: true }), 'keep');
assert.equal(decide('best', remote, local, { ...prior, identity: 'different' }), 'ask');
assert.equal(decide('best', remote, local, { ...prior, tag: 'old' }), 'ask');
assert.equal(decide('replace', {}, local), 'ask');
for (const rule of ['ask', 'copy', 'keep', 'replace']) assert.equal(decide(rule, remote, local), rule);
for (const kind of ['wifi', 'mobile'])
  for (const choice of ['wifi', 'mobile', 'both'])
    assert.equal(permitted(choice, kind), choice === kind || choice === 'both');
assert.ok(!permitted('both', 'offline') && !permitted('wifi', 'unknown'));
const video = { video: 'custom', videoHeight: 1080, videoMbps: 7 };
for (const audioKbps of [64, 96, 128, 160, 192, 256]) {
  const config = { ...video, audioKbps };
  assert.equal(videoLimits(config).audioKbps, audioKbps);
  assert.notEqual(variant(config, 'video/mp4'), variant(video, 'video/mp4'));
}
assert.throws(() => videoLimits({ ...video, audioKbps: 99 }));
console.log('Backup incremental 500 + 1, alterações, exclusões, conflitos, rede e áudio OK');
