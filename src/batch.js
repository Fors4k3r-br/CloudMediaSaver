// A WorkManager retry carries the same run id. A new manual request never does.
export function batchKey(job, rule) {
  const { pair, signature } = job;
  return JSON.stringify([pair.accountId, pair.id, pair.method, signature, rule]);
}
export async function openBatch(call, scope, run) {
  const send = (action, fields = {}) => call({ scope, run, action, ...fields });
  const { rows } = await send('open');
  const saved = new Map(rows.map((r) => [r.key, JSON.parse(r.result)]));
  return {
    saved,
    async save(key, value) {
      await send('save', { key, result: JSON.stringify(value) });
      saved.set(key, value);
    },
    clear: () => send('clear'),
  };
}
export function restoreQueue(jobs, saved, rule, changes = new Map(), activeKey) {
  const queue = [],
    completed = [];
  const present = new Set();
  let cached = 0;
  for (const job of jobs) {
    const key = batchKey(job, rule),
      previous = saved.get(key);
    present.add(key);
    const events = changes.get(job.pair.accountId);
    const event = events?.get(previous?.id);
    const changed = !!event && (event.deleted || !event.eTag || event.eTag !== previous?.tag);
    const reliable = job.info.size > 0 && job.info.lastModified > 0;
    const pending = job.upload || job.record?.pendingDelete;
    if (
      previous &&
      !previous.deleted &&
      reliable &&
      !pending &&
      !changed &&
      (!previous.id || job.cached || (job.record?.id === previous.id && job.record.tag === previous.tag))
    ) {
      completed.push(previous);
    } else if (!pending && job.cached && !changed && !previous) cached++;
    else queue.push(job);
  }
  // A successful "send and delete" removes the source from the next SAF listing.
  for (const [key, row] of saved) if (row.deleted && !present.has(key)) completed.push(row);
  const first = activeKey ? queue.findIndex((job) => batchKey(job, rule) === activeKey) : -1;
  if (first > 0) queue.unshift(...queue.splice(first, 1));
  return { queue, completed, cached };
}
export function counters(completed) {
  return completed.reduce(
    (sum, item) => {
      sum.sent += item.sent || 0;
      sum.skipped += item.skipped || 0;
      sum.deleted += item.deleted || 0;
      return sum;
    },
    { sent: 0, skipped: 0, deleted: 0, errors: 0 },
  );
}
