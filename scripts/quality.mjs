import assert from 'node:assert/strict';
import { limits, quality, qualityLabel } from '../src/quality.js';
assert.deepEqual(quality({ saver: false }), { photo: 'original', video: 'original' });
assert.deepEqual(limits(quality({ saver: true })), { mp: 16, jpeg: 85 });
assert.equal(quality({ saver: true }).video, 'hd');
assert.deepEqual(limits({ photo: 'balanced' }), { mp: 16, jpeg: 90 });
assert.deepEqual(limits({ photo: 'high' }), { mp: 24, jpeg: 95 });
assert.deepEqual(limits({ photo: 'economy' }), { mp: 12, jpeg: 85 });
assert.deepEqual(limits({ photo: 'custom', mp: 10, jpeg: 89 }), { mp: 10, jpeg: 89 });
assert.match(
  qualityLabel(quality({ saver: true, quality: { photo: 'high', video: 'original' } })),
  /Alta qualidade.*Original/,
);
console.log('Qualidade e compatibilidade com pastas antigas: OK');
