const KEY = 'cloudPhotoSaver_folderConfig_v1';

export class FolderManager {
  constructor({ storage = globalThis.localStorage } = {}) {
    this.storage = storage;
    try { this.folders = JSON.parse(storage.getItem(KEY))?.folders ?? []; }
    catch { this.folders = []; }
  }
  #save() { this.storage.setItem(KEY, JSON.stringify({ folders: this.folders })); }
  add({ uri, name }) {
    if (this.folders.some(f => f.uri === uri)) return;
    this.folders.push({ uri, name, includeSubdirectories: false });
    this.#save();
  }
  remove(uri) { this.folders = this.folders.filter(f => f.uri !== uri); this.#save(); }
  setIncludeSubdirectories(uri, enabled) {
    const folder = this.folders.find(f => f.uri === uri);
    if (folder) { folder.includeSubdirectories = enabled === true; this.#save(); }
  }
  shouldProcessEntry(folder, relativePath) {
    return Boolean(relativePath) && (folder.includeSubdirectories || !relativePath.includes('/'));
  }
}
