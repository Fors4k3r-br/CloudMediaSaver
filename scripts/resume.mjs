import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CHUNK, nextRange, sendParts, sameTarget } from '../src/providers/resume.js';
import { uploadDigest } from '../src/receipt.js';
const raw = Buffer.alloc(CHUNK * 2 + 301, 31);
raw[CHUNK] = 8;
raw[CHUNK * 2] = 93;
const blob = new Blob([raw]);
const fullHash = createHash('sha256').update(raw).digest('hex');
assert.deepEqual(nextRange(['50-', '10-19'], 60), { start: 10, end: 20 });
for (const ranges of [[], ['9-1'], ['-1'], ['60-']]) assert.throws(() => nextRange(ranges, 60));
assert.ok(sameTarget(null, null));
assert.ok(!sameTarget({ id: 'a', eTag: '1' }, { id: 'a', eTag: '2' }));
for (const kind of ['ack', 'lost', 'expired', '416', 'changed', 'transient']) {
  let saved = null,
    position = 0,
    opened = 0,
    failed = false,
    read = 0;
  const seen = [];
  const mock = async (url, opts) => {
    assert.match(url, /^https:\/\/test\//);
    assert.ok(!opts.headers?.Authorization);
    if (!opts.method) {
      read++;
      if (kind === 'expired') return new Response(null, { status: 410 });
      if (kind === 'transient') return new Response(null, { status: 503 });
      return Response.json({ nextExpectedRanges: [position + '-'] });
    }
    const range = opts.headers['Content-Range'];
    const [, start, last] = range.match(/bytes (\d+)-(\d+)/).map(Number);
    assert.equal(position, start);
    seen.push(start);
    assert.deepEqual(Buffer.from(await opts.body.arrayBuffer()), raw.subarray(start, last + 1));
    if (!failed && start === CHUNK) {
      failed = true;
      if (kind === 'lost' || kind === '416') position = last + 1;
      if (kind === '416') return new Response(null, { status: 416 });
      throw new Error('offline');
    }
    position = last + 1;
    return position === raw.length
      ? Response.json({ id: 'id', eTag: 'tag', size: position }, { status: 201 })
      : Response.json({ nextExpectedRanges: [position + '-'] }, { status: 202 });
  };
  const run = async (input = blob) => {
    const digest = uploadDigest();
    const item = await sendParts(input, {
      session: saved,
      save: async (s) => {
        saved = structuredClone(s);
      },
      onBytes: () => {},
      digest,
      open: async () => {
        position = 0;
        return { uploadUrl: 'https://test/' + ++opened };
      },
      checkpoint: async () => {},
      request: mock,
    });
    assert.equal(item.id, 'id');
    assert.equal(saved.completed.id, 'id');
    assert.ok(!saved.uploadUrl);
    assert.equal(digest.snapshot(), fullHash);
  };
  if (kind !== '416') {
    await assert.rejects(run(), /offline/);
    assert.equal(saved.offset, CHUNK);
    assert.equal(saved.hashed, 2 * CHUNK);
    if (kind === 'changed') {
      const changed = Buffer.from(raw);
      changed[0] = 0;
      await assert.rejects(run(new Blob([changed])), /mudou/);
      assert.equal(saved, null);
      continue;
    }
    if (kind === 'transient') {
      await assert.rejects(run(), /503/);
      assert.equal(opened, 1);
      assert.equal(saved.offset, CHUNK);
      continue;
    }
  }
  await run();
  assert.equal(read, 1);
  assert.equal(opened, kind === 'expired' ? 2 : 1);
  assert.deepEqual(
    seen,
    kind === 'expired'
      ? [0, CHUNK, 0, CHUNK, CHUNK * 2]
      : kind === 'ack'
        ? [0, CHUNK, CHUNK, CHUNK * 2]
        : [0, CHUNK, CHUNK * 2],
  );
}
console.log(
  'Retomada OneDrive, perda de resposta, sessão expirada, 416, 503, mudança de conteúdo e integridade OK',
);
