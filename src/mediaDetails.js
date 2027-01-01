import { motionProfiles } from './motion.js';
import { profiles, videoLabel } from './quality.js';
import { indexKey, stamp } from './backupPolicy.js';
import { hasProof } from './receipt.js';

export function formatSize(n) {
  if (!Number.isFinite(n) || n < 0) return 'Indisponível';
  const unit = n >= 1e9 ? 3 : n >= 1e6 ? 2 : n >= 1000 ? 1 : 0;
  return (
    (n / 1000 ** unit).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) +
    ' ' +
    ['B', 'KB', 'MB', 'GB'][unit]
  );
}

export function savedQuality(entry) {
  if (entry.kept || entry.unknown) return null;
  if (entry.original) return 'Original';
  if (entry.original !== false || !entry.profile) return null;
  const q = entry.profile;
  if (motionProfiles[q.motion]) return 'Movimento • ' + motionProfiles[q.motion].label;
  if (entry.mime?.startsWith('video/'))
    return (q.video === 'custom' ? 'Personalizado · ' : '') + videoLabel(q);
  if (q.photo === 'custom') return 'Personalizado · ' + q.mp + ' MP · JPEG ' + q.jpeg + '%';
  return profiles[q.photo]?.[0] || null;
}

export function detailsPrefix(pair, file) {
  // Match the exact source version and destination, irrespective of today's profile.
  const parts = JSON.parse(stamp(pair, file, { photo: 'original', video: 'original' }));
  return JSON.stringify(parts.slice(0, -1)).slice(0, -1) + ',';
}

export async function lookupDetails(pair, file, journal, storage = localStorage) {
  if (!file.lastModified || !file.size) return [];
  const prefix = detailsPrefix(pair, file);
  const records = new Map();
  let failed = false;
  if (journal) {
    try {
      const { rows } = await journal.lookup({ account: pair.accountId, prefix });
      for (const row of rows) records.set(row.key, JSON.parse(row.receipt));
    } catch {
      failed = true;
    }
  }
  // The incremental index also covers backups made before SQLite was introduced.
  try {
    const index = JSON.parse(storage.getItem(indexKey(pair.accountId)));
    for (const [key, entry] of index?.rows || []) {
      if (!key.startsWith(prefix)) continue;
      const saved = records.get(key);
      if (saved && (entry.id !== saved.id || entry.tag !== saved.tag)) continue;
      records.set(key, { ...entry, ...saved });
    }
  } catch {
    failed = true;
  }
  const copies = new Map();
  for (const r of [...records.values()].sort((a, b) => (b.checkedAt || 0) - (a.checkedAt || 0))) {
    if (!r.id) continue;
    const prev = copies.get(r.id);
    if (!prev || (prev.kept && !r.kept && prev.tag === r.tag)) copies.set(r.id, r);
  }
  if (failed && !copies.size) throw new Error('Histórico indisponível');
  return [...copies.values()];
}

export function checkedCopy(record, item) {
  if (!item || item.deleted) return { missing: true };
  if (!hasProof(record, item, record.kept)) return { size: item.size, status: 'Versão alterada no OneDrive' };
  return {
    ...record,
    size: item.size,
    status: record.kept ? 'Versão existente mantida' : 'Conferido no OneDrive',
  };
}
