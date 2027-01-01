import { motionProfiles } from './motion.js';
import { variant, videoLimits, limits } from './quality.js';
export const rules = {
  ask: 'Sempre perguntar',
  keep: 'Manter no OneDrive',
  best: 'Manter a de melhor qualidade',
  copy: 'Renomear a nova cópia',
  replace: 'Substituir no OneDrive',
};
export const defaults = { manual: 'ask', automatic: 'ask', network: 'both', auto: false, fast: true };
export function permitted(choice, kind) {
  return (
    (choice === 'both' && (kind === 'wifi' || kind === 'mobile' || kind === 'unknown')) || choice === kind
  );
}
export function qualityVector(profile, mime, original) {
  if (original) return mime.startsWith('video/') ? [Infinity, Infinity, Infinity] : [Infinity, Infinity];
  if (mime.startsWith('video/')) {
    const v = videoLimits(profile);
    return [v.height, v.mbps, v.audioKbps || Infinity];
  }
  if (motionProfiles[profile.motion]) {
    const m = motionProfiles[profile.motion];
    return [Infinity, m.jpeg, m.height, m.mbps, m.audioKbps];
  }
  const q = limits(profile);
  return [q.mp, q.jpeg];
}
export function decide(rule, remote, local, previous) {
  if (rule === 'replace') return remote.eTag ? 'replace' : 'ask';
  if (rule === 'keep' || rule === 'copy') return rule;
  if (
    rule !== 'best' ||
    !previous ||
    previous.id !== remote.id ||
    !remote.eTag ||
    remote.eTag !== previous.tag ||
    !local.identity ||
    previous.identity !== local.identity ||
    previous.mime !== local.mime
  )
    return 'ask';
  const a = qualityVector(local.profile, local.mime, local.original);
  const b = qualityVector(previous.profile, previous.mime, previous.original);
  if (local.profile.motion || previous.profile.motion) {
    if (local.original !== previous.original) return local.original ? 'replace' : 'keep';
    if (a.length !== b.length) return 'ask';
  }
  if (a.every((v, i) => v <= b[i])) return 'keep';
  return a.every((v, i) => v >= b[i]) ? 'replace' : 'ask';
}
export function stamp(pair, info, profile) {
  return JSON.stringify([
    pair.remote,
    info.relativePath,
    info.uri,
    info.size,
    info.lastModified,
    variant(profile, info.mimeType),
  ]);
}
export const indexKey = (id) => 'cmsChanges1:' + id;
export class Changes {
  constructor(account, storage = localStorage) {
    this.key = indexKey(account);
    this.storage = storage;
    let data;
    try {
      data = JSON.parse(storage.getItem(this.key));
    } catch {}
    this.cursor = data?.cursor;
    this.rows = new Map(data?.rows || []);
    this.byId = new Map([...this.rows.values()].filter((r) => !r.kept).map((r) => [r.id, r]));
    this.ready = false;
  }
  async refresh(load) {
    const { cursor, changes } = await load(this.cursor);
    if (!cursor) throw new Error('Sem referência de alterações');
    if (!this.cursor) {
      this.rows.clear();
      this.byId.clear();
    }
    for (const [key, entry] of this.rows) {
      const event = changes.get(entry.id);
      if (event && (event.deleted || !event.eTag || event.eTag !== entry.tag)) {
        this.rows.delete(key);
        this.byId.delete(entry.id);
      }
    }
    this.cursor = cursor;
    this.ready = true;
  }
  matches(key, rule) {
    const entry = this.rows.get(key);
    return this.ready && entry && (!entry.kept || entry.kept === rule);
  }
  remember(key, entry) {
    if (!entry.id || !entry.tag) return;
    const old = this.byId.get(entry.id);
    if (old && old.tag !== entry.tag)
      for (const [k, v] of this.rows) if (v.id === entry.id) this.rows.delete(k);
    this.rows.set(key, entry);
    if (!entry.kept) this.byId.set(entry.id, entry);
  }
  save() {
    if (!this.ready) return;
    try {
      this.storage.setItem(this.key, JSON.stringify({ cursor: this.cursor, rows: [...this.rows] }));
    } catch {
      this.storage.removeItem(this.key);
      return false;
    }
    return true;
  }
}
