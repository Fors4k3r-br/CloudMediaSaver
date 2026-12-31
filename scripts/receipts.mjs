import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { receipt, hasProof, identical, uploadDigest, stageJobs } from '../src/receipt.js';
const bytes = Buffer.alloc(2097265, 7);
const blob = new Blob([bytes]);
const hashes = {
  sha1Hash: createHash('sha1').update(bytes).digest('hex').toUpperCase(),
  sha256Hash: createHash('sha256').update(bytes).digest('hex'),
};
const remote = { id: 'item', size: blob.size, cTag: 'content', eTag: 'tag', file: { hashes } };
const record = receipt(remote);
assert.ok(hasProof(record, { ...remote, eTag: 'new', file: {} }, 'ask'));
assert.ok(hasProof(record, { ...remote, eTag: 'new', cTag: 'new' }, 'ask'));
assert.ok(!hasProof(record, { ...remote, eTag: 'new', cTag: 'new', file: {} }, 'ask'));
assert.ok(!hasProof(record, { ...remote, deleted: true }, 'ask'));
assert.ok(!hasProof(receipt(remote, 'keep'), remote, 'replace'));
let checks = 0;
assert.ok(await identical(blob, remote, () => checks++));
assert.equal(checks, 2);
assert.ok(await identical(blob, { ...remote, file: { hashes: { sha1Hash: hashes.sha1Hash } } }, () => {}));
bytes[0]++;
assert.ok(!(await identical(new Blob([bytes]), remote, () => {})));
assert.ok(!(await identical(blob, { ...remote, file: {} }, () => {})));
for (const [meta, result] of [
  [hashes, true],
  [{ sha1Hash: hashes.sha1Hash }, true],
  [{}, null],
  [{ sha256Hash: 'wrong' }, false],
]) {
  const digest = uploadDigest();
  await digest.add(blob.slice(0, 5));
  await digest.add(blob.slice(5));
  assert.equal(digest.check(meta), result);
}
const jobs = Array.from({ length: 501 }, (_, n) => ({ signature: String(n) }));
let calls = 0;
await stageJobs(
  {
    stage: async ({ account, keys }) => {
      calls++;
      assert.equal(account, 'a');
      assert.ok(keys.length <= 128);
      return {
        rows: keys.map((key) => (key === '480' ? { resume: true, receipt: JSON.stringify(record) } : {})),
      };
    },
  },
  'a',
  jobs,
);
assert.equal(calls, 4);
assert.equal(jobs[0].signature, '480');
assert.deepEqual(jobs[0].record, JSON.parse(JSON.stringify(record)));
console.log('Fila persistente, conteúdo em blocos, hash ausente ou divergente e mudanças de versão OK');
