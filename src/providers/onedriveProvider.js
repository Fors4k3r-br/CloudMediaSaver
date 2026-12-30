import { CapacitorHttp } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

const AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const CHUNK = 320 * 1024 * 16; // múltiplo de 320 KiB, exigido pelo Graph
let token = '', expires = 0;

// HTTP nativo: o login por código não aceita chamadas com CORS.
async function post(path, data) {
  const res = await CapacitorHttp.post({ url: `${AUTH}/${path}`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: new URLSearchParams(data).toString() });
  return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
}

const REFRESH = 'cloudMediaSaver_msRefresh_v1';
const PENDING = 'cloudMediaSaver_msPending_v2';
const REDIRECT = 'cloudmediasaver://auth';
const SCOPE = 'Files.ReadWrite offline_access';
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

function keep(res, clientId) {
  token = res.access_token;
  expires = Date.now() + (res.expires_in - 60) * 1000;
  if (res.refresh_token) localStorage.setItem(REFRESH, JSON.stringify({ clientId, value: res.refresh_token }));
  localStorage.removeItem(PENDING);
}

async function refresh() {
  const saved = JSON.parse(localStorage.getItem(REFRESH));
  if (!saved) return false;
  const res = await post('token', { client_id: saved.clientId, refresh_token: saved.value,
    grant_type: 'refresh_token', scope: SCOPE });
  if (!res.access_token) {
    if (res.error === 'invalid_grant') localStorage.removeItem(REFRESH);
    throw new Error('Entre novamente na Microsoft');
  }
  keep(res, saved.clientId);
  return true;
}

const DRIVE = 'https://graph.microsoft.com/v1.0/me/drive';
const encode = path => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
const graph = (url, body) => fetch(url, { method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function failure(action, res) {
  const { error } = await res.json().catch(() => ({}));
  return new Error(`${action} (${res.status}) ${error?.code || ''}: ${error?.message || 'sem detalhes'}`);
}

/** Cria uma a uma as pastas do caminho; 409 significa que já existe. */
async function createFolders(segments) {
  for (let i = 0; i < segments.length; i++) {
    const parent = i ? `root:/${encode(segments.slice(0, i).join('/'))}:` : 'root';
    const res = await graph(`${DRIVE}/${parent}/children`,
      { name: segments[i], folder: {}, '@microsoft.graph.conflictBehavior': 'fail' });
    if (!res.ok && res.status !== 409) throw await failure('Não foi possível criar a pasta no OneDrive', res);
  }
}

export const onedriveProvider = {
  id: 'onedrive',
  name: 'OneDrive',
  enabled: true,
  isAuthenticated: () => Boolean(token) && Date.now() < expires,

  /** Abre a página da Microsoft; o retorno chega por cloudmediasaver://auth. */
  async authenticate(clientId) {
    const verifier = random(), state = random();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    localStorage.setItem(PENDING, JSON.stringify({ clientId, verifier, state }));
    const query = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: REDIRECT,
      scope: SCOPE, state, code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 'S256',
      prompt: 'select_account' });
    await Browser.open({ url: `${AUTH}/authorize?${query}` });
  },

  /** Conclui o login com a URL de retorno. Ignora URLs de outra tentativa. */
  async handleRedirect(url) {
    if (!url?.startsWith(REDIRECT)) return false;
    const params = new URL(url).searchParams;
    const pending = JSON.parse(localStorage.getItem(PENDING));
    if (!pending || params.get('state') !== pending.state) return false;
    localStorage.removeItem(PENDING);
    if (!params.get('code')) throw new Error(params.get('error_description') || 'Login cancelado');
    const res = await post('token', { client_id: pending.clientId, grant_type: 'authorization_code',
      code: params.get('code'), redirect_uri: REDIRECT, code_verifier: pending.verifier, scope: SCOPE });
    if (!res.access_token) throw new Error(res.error_description || 'Falha no login');
    keep(res, pending.clientId);
    return true;
  },

  /** Reconecta com a sessão salva. */
  async resume() { return refresh(); },

  /** Id do arquivo já presente no mesmo caminho e com a mesma data, ou null. */
  async findUploaded(path, lastModified) {
    if (!this.isAuthenticated() && !(await refresh())) throw new Error('Entre novamente na Microsoft');
    const res = await fetch(`${DRIVE}/root:/CloudMediaSaver/${encode(path)}?$select=id,fileSystemInfo`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 404) return null;
    if (!res.ok) throw await failure('Não foi possível consultar o OneDrive', res);
    const item = await res.json();
    const remote = Date.parse(item.fileSystemInfo?.lastModifiedDateTime);
    return lastModified && Math.abs(remote - lastModified) < 2000 ? item.id : null;
  },

  async uploadFile(blob, path, lastModified) {
    if (!this.isAuthenticated() && !(await refresh())) throw new Error('Entre novamente na Microsoft');
    if (!blob.size) throw new Error('Arquivo vazio');
    const item = { '@microsoft.graph.conflictBehavior': 'rename' };
    if (lastModified) item.fileSystemInfo = { lastModifiedDateTime: new Date(lastModified).toISOString() };
    const url = `${DRIVE}/root:/CloudMediaSaver/${encode(path)}:/createUploadSession`;
    let start = await graph(url, { item });
    if (start.status === 404) {
      await createFolders(['CloudMediaSaver', ...path.split('/').filter(Boolean).slice(0, -1)]);
      start = await graph(url, { item });
    }
    if (!start.ok) throw await failure('OneDrive recusou o envio', start);
    const { uploadUrl } = await start.json();
    for (let at = 0; at < blob.size; at += CHUNK) {
      const end = Math.min(at + CHUNK, blob.size);
      const res = await fetch(uploadUrl, { method: 'PUT',
        headers: { 'Content-Range': `bytes ${at}-${end - 1}/${blob.size}` }, body: await blob.slice(at, end) });
      if (!res.ok) throw new Error(`Envio interrompido (${res.status})`);
      if (end === blob.size) return (await res.json()).id;
    }
  }
};
