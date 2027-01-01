export const HISTORY = 'cloudMediaSaver_runs_v1';
const DEDUP = 'cloudMediaSaver_dedupIndex_v1';
export function boundedHistory(runs) {
  let remaining = 8 * 1024 * 1024,
    thumbBudget = 1024 * 1024;
  const out = [];
  for (const r of runs.slice(0, 50)) {
    const run = { ...r, files: [], notes: [] };
    remaining -= JSON.stringify(run).length;
    if (remaining < 0) break;
    out.push(run);
    for (const f of r.files) {
      const row = { ...f };
      if (row.thumb && row.thumb.length > thumbBudget) delete row.thumb;
      if (row.thumb) thumbBudget -= row.thumb.length;
      remaining -= JSON.stringify(row).length + 1;
      if (remaining < 0) break;
      run.files.push(row);
    }
    for (const note of r.notes) {
      remaining -= JSON.stringify(note).length + 1;
      if (remaining < 0) break;
      run.notes.push(note);
    }
  }
  return out;
}
// Synchronous view for Changes and DedupStore. Only the active backup writes indexes.
export class BackupStorage {
  data = new Map();
  dirty = new Set();
  constructor(native, legacy) {
    this.native = native;
    this.legacy = legacy;
  }
  getItem(k) {
    return this.data.get(k) ?? null;
  }
  setItem(k, v) {
    this.data.set(k, v);
    this.dirty.add(k);
  }
  removeItem(k) {
    this.data.delete(k);
    this.dirty.add(k);
  }
  async load(key) {
    const old = this.legacy.getItem(key);
    if (old !== null) {
      JSON.parse(old);
      const result = await this.native.store({ key, value: old, write: true });
      if (!result.ok || (await this.native.store({ key })).value !== old)
        throw new Error('Falha ao conferir migração.');
      if (this.legacy.getItem(key) !== old) throw new Error('Dados alterados durante a migração.');
      this.legacy.removeItem(key);
    }
    const value = old ?? (await this.native.store({ key })).value;
    if (value != null) JSON.parse(value);
    this.data.set(key, value ?? null);
    if (key === HISTORY && value) {
      const bounded = JSON.stringify(boundedHistory(JSON.parse(value)));
      if (bounded !== value) {
        this.setItem(key, bounded);
        await this.flush(key);
      }
    }
  }
  async init(accounts) {
    const keys = new Set([HISTORY, DEDUP, ...accounts.map((a) => 'cmsChanges1:' + a.id)]);
    for (let i = 0; i < this.legacy.length; i++) {
      const k = this.legacy.key(i);
      if (k?.startsWith('cmsChanges1:')) keys.add(k);
    }
    for (const k of keys) await this.load(k);
  }
  async flush(only) {
    for (const key of [...this.dirty]) {
      if (only && only !== key) continue;
      const value = this.getItem(key);
      if (!(await this.native.store({ key, write: true, ...(value === null ? {} : { value }) })).ok)
        throw new Error('Falha ao salvar o backup local.');
      if (value === this.getItem(key)) this.dirty.delete(key);
    }
  }
}
