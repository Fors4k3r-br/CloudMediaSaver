import assert from 'node:assert/strict';
import { limits, quality, qualityLabel } from '../src/quality.js';
assert.deepEqual(quality({ saver: false }), { photo: 'original', video: 'original' });
assert.deepEqual(limits(quality({ saver: true })), { mp: 16, jpeg: 85 });
assert.equal(quality({ saver: true }).video, 'balanced');
assert.deepEqual(limits({ photo: 'balanced' }), { mp: 16, jpeg: 90 });
assert.deepEqual(limits({ photo: 'high' }), { mp: 24, jpeg: 95 });
assert.deepEqual(limits({ photo: 'economy' }), { mp: 12, jpeg: 85 });
assert.deepEqual(limits({ photo: 'custom', mp: 10, jpeg: 89 }), { mp: 10, jpeg: 89 });
assert.match(
  qualityLabel(quality({ saver: true, quality: { photo: 'high', video: 'original' } })),
  /Alta qualidade.*Original/,
);
console.log('Qualidade e compatibilidade com pastas antigas: OK');

import { variant } from '../src/quality.js';
import { FolderManager } from '../src/folderManager.js';
import { DedupStore } from '../src/dedupStore.js';
const map = new Map(),
  storage = { getItem: (k) => map.get(k), setItem: (k, v) => map.set(k, v) };
const manager = new FolderManager({ storage });
const q = { photo: 'balanced', video: 'hd' };
manager.save({ id: 'a', enabled: false, method: 'upload', quality: q });
manager.save({ id: 'b', method: 'upload-delete', quality: q });
const changed = { ...q, photo: 'economy' };
manager.setQuality(changed);
const restored = new FolderManager({ storage }).folders;
assert.deepEqual(
  restored.map((f) => f.quality),
  [changed, changed],
);
assert.equal(restored[0].enabled, false);
assert.equal(restored[1].method, 'upload-delete');
const index = new DedupStore({ storage });
const key = (profile) => ({ providerId: variant(profile, 'image/jpeg'), hash: 'test' });
index.markSaved(key(q), 'item', 'v1');
assert.equal(index.remoteId(key(changed)), null);
assert.equal(index.tag(key(q)), 'v1');
assert.equal(variant(q, 'video/mp4'), variant(changed, 'video/mp4'));
assert.notEqual(variant(q, 'video/mp4'), variant({ ...q, video: 'original' }, 'video/mp4'));
index.forgetRemote('item');
assert.equal(index.remoteId(key(q)), null);
console.log('Escopo, perfis por tipo e invalidação do índice: OK');
