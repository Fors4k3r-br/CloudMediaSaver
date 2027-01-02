import { background, rpc } from '../workerBridge.js';

import { CapacitorHttp } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

const AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0';
import { sendParts } from './resume.js';
// HTTP nativo: o login por código não aceita chamadas com CORS.
async function post(path, data) {
  if (background) {
    if (path !== 'token' || data.grant_type !== 'refresh_token') throw new Error('Entre novamente no app.');
    return rpc('refresh', { body: new URLSearchParams(data).toString() });
  }
  const res = await CapacitorHttp.post({
    url: `${AUTH}/${path}`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: new URLSearchParams(data).toString(),
  });
  return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
}

const PENDING = 'cloudMediaSaver_msPending_v2';
const ACCOUNTS = 'cloudMediaSaver_accounts_v1';
const tokens = new Map();
let vault = null;
async function wrap(account, value) {
  if (!vault) return { refresh: value };
  const sealed = (await vault.token({ account, value, seal: true })).value;
  if (!sealed || (await vault.token({ account, value: sealed })).value !== value)
    throw new Error('Não foi possível proteger a conta.');
  return { sealed, refresh: undefined };
}
export async function secureAccounts(native) {
  if (!native) return;
  vault = native;
  for (const a of listAccounts()) {
    if (!a.refresh) continue;
    const protectedToken = await wrap(a.id, a.refresh);
    if (listAccounts().some((row) => row.id === a.id && row.refresh === a.refresh))
      updateAccount(a.id, protectedToken);
  }
}
const REDIRECT = 'cloudmediasaver://auth';
const SCOPE = 'Files.ReadWrite User.Read offline_access';
const base64url = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export const listAccounts = () => JSON.parse(localStorage.getItem(ACCOUNTS)) || [];
export function updateAccount(id, changes) {
  const all = listAccounts(),
    old = all.find((a) => a.id === id);
  localStorage.setItem(
    ACCOUNTS,
    JSON.stringify([...all.filter((a) => a.id !== id), { ...old, id, ...changes }]),
  );
}
export function removeAccount(id) {
  tokens.delete(id);

  localStorage.setItem(ACCOUNTS, JSON.stringify(listAccounts().filter((a) => a.id !== id)));
}

async function access(id) {
  const cached = tokens.get(id);
  if (cached && Date.now() < cached.expires) return cached.value;
  const account = listAccounts().find((a) => a.id === id);
  if (!account) throw new Error('Escolha uma conta para esta pasta');
  const res = await post('token', {
    client_id: account.clientId,
    refresh_token: vault
      ? (await vault.token({ account: id, value: account.sealed })).value
      : account.refresh,
    grant_type: 'refresh_token',
    scope: SCOPE,
  });
  if (!res.access_token) throw new Error(`Reconecte a conta ${account.email}`);
  tokens.set(id, { value: res.access_token, expires: Date.now() + (res.expires_in - 60) * 1000 });
  if (res.refresh_token) updateAccount(id, await wrap(id, res.refresh_token));
  return res.access_token;
}

const DRIVE = 'https://graph.microsoft.com/v1.0/me/drive';
const encode = (path) => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
const graph = (token, url, body, tag) =>
  fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(tag ? { 'If-Match': tag } : {}),
    },
    body: JSON.stringify(body),
  });

async function failure(action, res) {
  const { error } = await res.json().catch(() => ({}));
  return new Error(`${action} (${res.status}) ${error?.code || ''}: ${error?.message || 'sem detalhes'}`);
}

/** Cria uma a uma as pastas do caminho; 409 significa que já existe. */
async function createFolders(token, segments) {
  for (let i = 0; i < segments.length; i++) {
    const parent = i ? `root:/${encode(segments.slice(0, i).join('/'))}:` : 'root';
    const res = await graph(token, `${DRIVE}/${parent}/children`, {
      name: segments[i],
      folder: {},
      '@microsoft.graph.conflictBehavior': 'fail',
    });
    if (!res.ok && res.status !== 409) throw await failure('Não foi possível criar a pasta no OneDrive', res);
  }
}

export const onedriveProvider = {
  id: 'onedrive',

  /** Abre a página da Microsoft; o retorno chega por cloudmediasaver://auth. */
  async authenticate(clientId) {
    const verifier = random(),
      state = random();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    localStorage.setItem(PENDING, JSON.stringify({ clientId, verifier, state }));
    const query = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: REDIRECT,
      scope: SCOPE,
      state,
      code_challenge: base64url(new Uint8Array(digest)),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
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
    const res = await post('token', {
      client_id: pending.clientId,
      grant_type: 'authorization_code',
      code: params.get('code'),
      redirect_uri: REDIRECT,
      code_verifier: pending.verifier,
      scope: SCOPE,
    });
    if (!res.access_token) throw new Error(res.error_description || 'Falha no login');
    const headers = { Authorization: `Bearer ${res.access_token}` };
    const me = await (await fetch('https://graph.microsoft.com/v1.0/me', { headers })).json();
    if (!me.id) throw new Error('Não foi possível identificar a conta');
    updateAccount(me.id, {
      clientId: pending.clientId,
      ...(await wrap(me.id, res.refresh_token)),
      name: me.displayName,
      email: me.mail || me.userPrincipalName,
    });
    tokens.delete(me.id);
    return true;
  },

  async changes(account, cursor, checkpoint, signal) {
    let url = cursor || DRIVE + '/root/delta?token=latest';
    const token = await access(account),
      changes = new Map();
    for (let page = 0; page < 1000; page++) {
      await checkpoint();
      if (new URL(url).origin !== 'https://graph.microsoft.com') throw new Error('Endereço inválido');
      const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, signal });
      if (!res.ok) throw await failure('Não foi possível conferir alterações', res);
      const body = await res.json();
      if (!cursor && page === 0 && body.value === undefined && body['@odata.deltaLink']) body.value = [];
      if (!Array.isArray(body.value)) throw new Error('Resposta incompleta');
      for (const event of body.value) changes.set(event.id, { deleted: !!event.deleted, eTag: event.eTag });
      url = body['@odata.nextLink'];
      if (!url) return { cursor: body['@odata.deltaLink'], changes };
    }
    throw new Error('Conferência incompleta');
  },
  async quota(account) {
    const res = await fetch(`${DRIVE}?$select=quota`, {
      headers: { Authorization: `Bearer ${await access(account)}` },
    });
    if (!res.ok) throw await failure('Não foi possível consultar o espaço', res);
    return (await res.json()).quota;
  },

  /** Confirma que o item enviado continua no OneDrive (fora da lixeira). */
  async itemById(account, id) {
    const res = await fetch(
      `${DRIVE}/items/${encodeURIComponent(id)}?$select=id,deleted,eTag,cTag,size,file`,
      { cache: 'no-store', headers: { Authorization: `Bearer ${await access(account)}` } },
    );
    if (res.status === 404) return false;
    if (!res.ok) throw await failure('Não foi possível consultar o OneDrive', res);
    const remote = await res.json();
    return remote.deleted ? null : remote;
  },

  /** Colisão de caminho não comprova que o conteúdo seja o mesmo. */
  async findUploaded(account, path) {
    const res = await fetch(`${DRIVE}/root:/${encode(path)}?$select=id,eTag,cTag,size,file`, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${await access(account)}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw await failure('Não foi possível consultar o OneDrive', res);
    const item = await res.json();
    if (!item.file) throw new Error('O destino já contém uma pasta com esse nome.');
    return item;
  },

  /** Retorna o item criado ({ id, size }). */
  async uploadFile(
    account,
    blob,
    path,
    lastModified,
    { signal, checkpoint, digest, onBytes, replace, session, save, onResume } = {},
  ) {
    if (!blob.size) throw new Error('Arquivo vazio');
    const token = await access(account);
    if (replace && (!replace.id || !replace.eTag)) throw new Error('Versão remota não confirmada.');
    const item = { '@microsoft.graph.conflictBehavior': replace ? 'replace' : 'rename' };
    if (lastModified) item.fileSystemInfo = { lastModifiedDateTime: new Date(lastModified).toISOString() };
    const url = replace
      ? `${DRIVE}/items/${encodeURIComponent(replace.id)}/createUploadSession`
      : `${DRIVE}/root:/${encode(path)}:/createUploadSession`;
    return sendParts(blob, {
      signal,
      checkpoint,
      digest,
      onBytes,
      session,
      save,
      onResume,
      open: async () => {
        let start = await graph(token, url, { item }, replace?.eTag);
        if (!replace && start.status === 404) {
          await createFolders(token, path.split('/').filter(Boolean).slice(0, -1));
          start = await graph(token, url, { item });
        }
        if (replace && start.status === 412)
          throw new Error('A versão do OneDrive mudou antes do envio. Nenhuma substituição.');
        if (!start.ok) throw await failure('OneDrive recusou o envio', start);
        return start.json();
      },
    });
  },
};
