import assert from 'node:assert/strict';
import { openBatch, batchKey, restoreQueue, counters } from '../src/batch.js';
const db = new Map();
async function call({ scope, run, action, key, result }) {
  const id = scope + run;
  if (!db.has(id)) db.set(id, new Map());
  const state = db.get(id);
  if (action === 'save') state.set(key, result);
  if (action === 'clear') state.clear();
  return { rows: [...state].map(([key, result]) => ({ key, result })) };
}
for (const mode of ['manual', 'automatic']) {
  const jobs = Array.from({ length: 135 }, (_, i) => ({
    pair: { id: 'album', accountId: 'a', method: 'upload' },
    signature: String(i),
    info: { size: 123, lastModified: 42 },
    record: { id: 'remote' + i, tag: 'v1' },
  }));
  const initial = await openBatch(call, mode, 'work1');
  for (const j of jobs.slice(0, 55)) await initial.save(batchKey(j, 'ask'), { ...j.record, skipped: 1 });
  const resumed = await openBatch(call, mode, 'work1');
  const { completed, queue } = restoreQueue(jobs, resumed.saved, 'ask');
  assert.equal(completed.length, 55);
  assert.equal(queue.length, 80);
  const reversed = restoreQueue(
    [...jobs].reverse(),
    resumed.saved,
    'ask',
    new Map(),
    batchKey(jobs[55], 'ask'),
  );
  assert.equal(reversed.queue[0].signature, '55');
  assert.equal(queue[0].signature, '55');
  assert.equal(Math.floor((100 * completed.length) / 135), 40);
  assert.equal(counters(completed).skipped, 55);
  assert.equal(restoreQueue(jobs, resumed.saved, 'replace').queue.length, 135);
  jobs[0].signature = 'changed';
  jobs[1].upload = { session: { offset: 5242880 } };
  jobs[2].record.pendingDelete = {};
  jobs[3].info.lastModified = 0;
  const events = new Map([
    [
      'a',
      new Map([
        ['remote4', { deleted: true }],
        ['remote5', { eTag: 'v2' }],
      ]),
    ],
  ]);
  assert.equal(restoreQueue(jobs, resumed.saved, 'ask', events).completed.length, 49);
  await resumed.clear();
  assert.equal((await openBatch(call, mode, 'work1')).saved.size, 0);
}
console.log('Fila manual e automática 55/135, retomada, exclusão, bloco pendente e invalidação OK');
