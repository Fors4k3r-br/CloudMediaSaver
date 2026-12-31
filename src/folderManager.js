const KEY = 'cloudMediaSaver_folderPairs_v2';

export class FolderManager {
  constructor({ storage = globalThis.localStorage } = {}) {
    this.storage = storage;
    try {
      this.folders = JSON.parse(storage.getItem(KEY)) || [];
    } catch {
      this.folders = [];
    }
  }
  save(pair) {
    const i = this.folders.findIndex((f) => f.id === pair.id);
    if (i < 0) this.folders.push(pair);
    else this.folders[i] = pair;
    this.storage.setItem(KEY, JSON.stringify(this.folders));
  }
  setQuality(profile) {
    const next = this.folders.map((pair) => ({ ...pair, quality: { ...profile } }));
    this.storage.setItem(KEY, JSON.stringify(next));
    this.folders = next;
  }
  remove(id) {
    this.folders = this.folders.filter((f) => f.id !== id);
    this.storage.setItem(KEY, JSON.stringify(this.folders));
  }
  shouldProcessEntry(pair, path) {
    const parts = String(path || '').split('/');
    if (!path || (!pair.includeSubdirectories && parts.length > 1)) return false;
    if (pair.skipHidden && parts.some((p) => p.startsWith('.'))) return false;
    const patterns = (pair.filter || '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    return (
      !patterns.length ||
      patterns.some((p) =>
        new RegExp(
          '^' +
            p
              .split('*')
              .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
              .join('.*') +
            '$',
          'i',
        ).test(parts.at(-1)),
      )
    );
  }
}
