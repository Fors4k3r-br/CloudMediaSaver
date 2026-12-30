import { CapacitorHttp } from '@capacitor/core';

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

export const onedriveProvider = {
  id: 'onedrive',
  name: 'OneDrive',
  enabled: true,
  isAuthenticated: () => Boolean(token) && Date.now() < expires,

  async authenticate(clientId, showCode) {
    const code = await post('devicecode', { client_id: clientId, scope: 'Files.ReadWrite' });
    if (!code.device_code) throw new Error(code.error_description || 'Falha no login');
    showCode(code);
    let wait = code.interval || 5;
    const limit = Date.now() + code.expires_in * 1000;
    while (Date.now() < limit) {
      await new Promise(done => setTimeout(done, wait * 1000));
      const res = await post('token', { client_id: clientId, device_code: code.device_code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
      if (res.access_token) { token = res.access_token; expires = Date.now() + res.expires_in * 1000; return; }
      if (res.error === 'slow_down') wait += 5;
      else if (res.error !== 'authorization_pending') throw new Error(res.error_description || res.error);
    }
    throw new Error('O código expirou');
  },

  async uploadFile(blob, path, lastModified) {
    if (!this.isAuthenticated()) throw new Error('Entre novamente na Microsoft');
    if (!blob.size) throw new Error('Arquivo vazio');
    const item = { '@microsoft.graph.conflictBehavior': 'rename' };
    if (lastModified) item.fileSystemInfo = { lastModifiedDateTime: new Date(lastModified).toISOString() };
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const start = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/CloudMediaSaver/${encoded}:/createUploadSession`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ item })
    });
    if (!start.ok) throw new Error(`OneDrive recusou o envio (${start.status})`);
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
