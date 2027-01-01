const STORAGE_KEY = 'cloudMediaSaver_dedupIndex_v1';

export class DedupStore {
  #raw = null;
  #index = {};

  constructor({ providerId, storage = globalThis.localStorage } = {}) {
    this.providerId = providerId;
    this.storage = storage;
  }

  /** SHA-256 em hexadecimal de um Blob/File (lê o arquivo inteiro na memória). */
  static async computeHash(blob) {
    const digest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      blob instanceof Uint8Array ? blob : await blob.arrayBuffer(),
    );
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Chave por provedor: hash do conteúdo ou, sem hash, nome + tamanho.
   * O fallback pode confundir arquivos diferentes; prefira informar o hash.
   */
  keyFor(entry) {
    const provider = entry?.providerId || this.providerId;
    if (!provider) throw new TypeError('Deduplicação exige o providerId.');
    if (entry?.hash) return JSON.stringify([provider, 'hash', String(entry.hash).toLowerCase()]);
    if (!entry?.name || !Number.isFinite(entry.size)) {
      throw new TypeError('Deduplicação exige hash ou nome + tamanho.');
    }
    return JSON.stringify([provider, 'file', entry.name, entry.size]);
  }

  // Relê o armazenamento para enxergar gravações de outras instâncias.
  #load() {
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (raw !== this.#raw) {
        this.#raw = raw;
        const parsed = raw ? JSON.parse(raw) : {};
        this.#index = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      }
    } catch {
      /* indisponível ou corrompido: segue com o índice em memória */
    }
    return this.#index;
  }

  remoteId(entry) {
    return this.#load()[this.keyFor(entry)]?.remoteId ?? null;
  }

  tag(entry) {
    return this.#load()[this.keyFor(entry)]?.tag;
  }
  forgetRemote(id) {
    const data = this.#load();
    for (const key of Object.keys(data)) if (data[key].remoteId === id) delete data[key];
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {}
  }
  has(entry) {
    return Object.hasOwn(this.#load(), this.keyFor(entry));
  }

  /** Chame somente após o upload confirmado. Retorna false se não foi possível persistir. */
  markSaved(entry, remoteId, tag) {
    const key = this.keyFor(entry);
    this.#load()[key] = { tag, remoteId: remoteId ?? null, savedAt: new Date().toISOString() };
    try {
      const raw = JSON.stringify(this.#index);
      this.storage.setItem(STORAGE_KEY, raw);
      this.#raw = raw;
      return true;
    } catch {
      return false;
    }
  }

  /** Apaga o índice de todos os provedores. */
  clear() {
    this.#index = {};
    this.#raw = null;
    try {
      this.storage.removeItem(STORAGE_KEY);
      return true;
    } catch {
      return false;
    }
  }
}
