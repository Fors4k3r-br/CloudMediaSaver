import { APP_VERSION, APP_BUILD } from '../changelog.js';
import { registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { compressPhoto } from './compress.js';
import { video, source } from './video.js';
import { DedupStore } from './dedupStore.js';
import { FolderManager } from './folderManager.js';
import { readSafFile, setKeepScreenOn } from './platform/fileAccess.js';
import { onedriveProvider as drive, listAccounts, updateAccount, removeAccount } from './providers/onedriveProvider.js';

const saf = registerPlugin('CloudMediaSaverSAF');
const $ = id => document.getElementById(id);
const el = (tag, props, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const button = (text, onclick) => el('button', { type: 'button', textContent: text, onclick });
const card = (...children) => el('div', { className: 'card' }, ...children);
const folders = new FolderManager();
const CLIENT_ID = import.meta.env.VITE_ID_DO_APLICATIVO_MICROSOFT || '';
const log = text => $('log').prepend(el('li', { textContent: text }));
const mb = n => `${(n / 1e6).toFixed(1)} MB`;
const gb = n => `${(n / 1e9).toFixed(1)} GB`;
const UPLOAD_DELETE = 'upload-delete';
let cancelled = false, total;

const HISTORY = 'cloudMediaSaver_history_v1';
const history = () => JSON.parse(localStorage.getItem(HISTORY)) || [];
function remember(entry) {
  try { localStorage.setItem(HISTORY, JSON.stringify([entry, ...history()].slice(0, 500))); }
  catch { /* histórico é opcional: não interrompe a sincronização */ }
}

function renderSent() {
  const items = history();
  $('sent').replaceChildren(...(items.length ? items.map(e => card(
    el('strong', { textContent: e.name }),
    el('p', { textContent: `${e.date} · ${e.account}` }),
    el('p', { textContent: `${mb(e.before)} → ${mb(e.after)}` }),
    ...(e.url ? [button('Abrir no OneDrive', () => Browser.open({ url: e.url }))] : [])))
    : [el('p', { textContent: 'Nenhum envio registrado.' })]));
}

function show(tab) {
  for (const name of ['folders', 'accounts', 'sent']) $(`tab-${name}`).hidden = name !== tab;
  ({ folders: renderFolders, accounts: renderAccounts, sent: renderSent })[tab]();
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.tab);
$('version').textContent = `v${APP_VERSION} (build ${APP_BUILD})`;

function renderAccounts() {
  $('accounts').replaceChildren(...listAccounts().map(account => {
    const space = el('p', { textContent: 'Consultando espaço…' });
    drive.quota(account.id).then(
      q => { space.textContent = `Usado ${gb(q.used)} de ${gb(q.total)} · livre ${gb(q.remaining)}`; },
      error => { space.textContent = error.message; });
    const linked = folders.folders.filter(f => f.accountId === account.id).map(f => f.name).join(', ');
    return card(el('strong', { textContent: account.name }), el('p', { textContent: account.email }), space,
      el('p', { textContent: `Pastas: ${linked || 'nenhuma'}` }),
      el('p', { textContent: `Última sincronização: ${account.lastSync || 'nunca'}` }),
      button('Reconectar', login), button('Remover', () => { if (confirm('Remover esta conta do app?')) { removeAccount(account.id); renderAccounts(); } }));
  }));
}

function renderFolders() {
  $('folders').replaceChildren(...folders.folders.map(pair => card(
    el('strong', { textContent: pair.name }),
    el('p', { textContent: `${pair.localName} → /${pair.remote}` }),
    el('p', { textContent: `${listAccounts().find(a => a.id === pair.accountId)?.email || 'sem conta'} · ${pair.method === UPLOAD_DELETE ? 'Enviar e excluir' : 'Envio apenas'}` }),
    button('Configurar', () => edit(pair)))));
}

let draft;
function edit(pair) {
  draft = { ...pair };
  $('account').replaceChildren(...listAccounts().map(a => el('option', { value: a.id, textContent: a.email })));
  for (const key of ['name', 'remote', 'filter', 'method']) $(key).value = draft[key];
  if (draft.accountId) $('account').value = draft.accountId;
  for (const key of ['includeSubdirectories', 'skipHidden', 'saver']) $(key).checked = draft[key];
  $('local').textContent = draft.localName || 'Escolher pasta do celular';
  $('editor').showModal();
}
$('add').onclick = () => edit({ id: crypto.randomUUID(), name: '', remote: '', filter: '', method: 'upload',
  includeSubdirectories: false, skipHidden: true, saver: true });
$('local').onclick = async () => {
  try {
    const picked = await saf.pickDirectory();
    if (!picked?.uri) return;
    Object.assign(draft, { uri: picked.uri, localName: picked.name });
    $('local').textContent = picked.name;
    $('name').value ||= picked.name;
    $('remote').value ||= `CloudMediaSaver/${picked.name}`;
  } catch (error) { alert(error.message); }
};
$('save').onclick = () => {
  for (const key of ['name', 'filter', 'method']) draft[key] = $(key).value.trim();
  draft.remote = $('remote').value.split('/').map(p => p.trim()).filter(p => p && p !== '..' && p !== '.').join('/');
  draft.accountId = $('account').value;
  for (const key of ['includeSubdirectories', 'skipHidden', 'saver']) draft[key] = $(key).checked;
  if (!draft.uri || !draft.name || !draft.remote || !draft.accountId) return alert('Informe conta, pasta local, nome e pasta no OneDrive.');
  if (draft.method === UPLOAD_DELETE && !confirm('Os arquivos serão APAGADOS do celular após o envio. Com economia de espaço, restará só a versão reduzida. Continuar?')) return;
  folders.save(draft);
  $('editor').close();
  renderFolders();
};
$('close').onclick = () => $('editor').close();
$('delete').onclick = () => { if (confirm('Remover este par de pastas?')) { folders.remove(draft.id); $('editor').close(); renderFolders(); } };

const connected = ok => { if (ok) show('accounts'); };
const failed = error => alert(error.message);
const redirect = url => drive.handleRedirect(url).then(connected, failed);
App.addListener('appUrlOpen', event => redirect(event.url));
// Se o Android fechou o app durante o login, o retorno chega na abertura.
App.getLaunchUrl().then(launch => launch?.url && redirect(launch.url)).catch(() => {});
function login() {
  if (!CLIENT_ID) return alert('APK gerado sem o ID do aplicativo Microsoft.');
  drive.authenticate(CLIENT_ID).catch(failed);
}
$('login').onclick = login;
video.addListener('progress', e => { $('progress').textContent = `Comprimindo vídeo: ${e.percent}%`; });
$('cancel').onclick = () => { cancelled = true; video.cancel().catch(() => {}); };

async function syncFile(pair, info, dedup) {
  const isVideo = info.mimeType.startsWith('video/');
  let path = `${pair.remote}/${info.relativePath}`, small = null, blob, file;
  const mp4 = path.replace(/\.[^./]+$/, '') + '.mp4';
  const entry = isVideo ? { name: `${info.uri}|${info.lastModified}`, size: info.size } : null;
  let key = entry;
  if (!isVideo) {
    file = await readSafFile(info.uri, { name: info.name, size: info.size, type: info.mimeType, lastModified: info.lastModified });
    key = { name: file.name, size: file.size, hash: await DedupStore.computeHash(file) };
  }
  const sentId = dedup.remoteId(key);
  if (sentId && await drive.exists(pair.accountId, sentId)) return total.skipped++;
  const found = await drive.findUploaded(pair.accountId, path, info.lastModified)
    || isVideo && await drive.findUploaded(pair.accountId, mp4, info.lastModified);
  if (found) { dedup.markSaved(key, found); return total.skipped++; }
  try {
    if (isVideo) {
      if (pair.saver) {
        try { small = await video.compress({ uri: info.uri }); }
        catch (error) { if (!cancelled) log(`${info.relativePath}: enviando original (${error.message})`); }
      }
      if (cancelled) return;
      const use = small?.uri && small.size > 0 && small.size < info.size;
      if (use) path = mp4;
      blob = source(use ? small.uri : info.uri, use ? small.size : info.size);
    } else {
      blob = pair.saver ? await compressPhoto(file) : file;
    }
    $('progress').textContent = `Enviando ${info.name}`;
    const item = await drive.uploadFile(pair.accountId, blob, path, info.lastModified);
    dedup.markSaved(key, item.id);
    total.sent++;
    remember({ name: info.name, date: new Date().toLocaleString('pt-BR'), before: info.size, after: blob.size,
      account: listAccounts().find(a => a.id === pair.accountId)?.email, url: item.webUrl });
    log(`${info.relativePath}: ${mb(info.size)} → ${mb(blob.size)}`);
    // Só apaga o que acabou de ser enviado e cujo tamanho o OneDrive confirmou.
    if (pair.method === UPLOAD_DELETE) {
      if (item.size === blob.size && (await saf.deleteUri({ uri: info.uri })).ok) total.deleted++;
      else log(`${info.relativePath}: mantido no celular (envio não conferido)`);
    }
  } finally {
    if (small?.uri) await video.remove({ uri: small.uri });
  }
}

$('sync').onclick = async () => {
  if (!folders.folders.length) return log('Adicione um par de pastas.');
  $('sync').disabled = true;
  cancelled = false;
  total = { sent: 0, skipped: 0, errors: 0, deleted: 0 };
  try {
  const media = await saf.requestMediaReadPermissions().catch(() => null);
  const location = await saf.requestMediaLocationPermission().catch(() => null);
  if (!media?.granted || media.selectedAccess && !media.fullAccess || !location?.granted) {
    log('Permita o acesso a todas as fotos e vídeos e à localização das mídias nas configurações do app. Nada foi enviado.');
    return;
  }
    await setKeepScreenOn(true);
    for (const pair of folders.folders) {
      const dedup = new DedupStore({ providerId: `onedrive:${pair.accountId}:${pair.remote}` });
      try {
        const { files } = await saf.listFiles({ treeUri: pair.uri, recursive: pair.includeSubdirectories });
        for (const info of files) {
          if (cancelled) break;
          if (!/^(image|video)\//.test(info.mimeType) || !folders.shouldProcessEntry(pair, info.relativePath)) continue;
          try { await syncFile(pair, info, dedup); }
          catch (error) { total.errors++; log(`${info.relativePath}: ${error.message}`); }
        }
        if (!cancelled) updateAccount(pair.accountId, { lastSync: new Date().toLocaleString('pt-BR') });
      } catch (error) { total.errors++; log(`${pair.name}: ${error.message}`); }
    }
    log(`${cancelled ? 'Cancelado' : 'Concluído'}: ${total.sent} enviados, ${total.skipped} já no OneDrive, ${total.deleted} apagados do celular, ${total.errors} erros.`);
  } finally {
    await setKeepScreenOn(false);
    $('progress').textContent = '';
    $('sync').disabled = false;
  }
};
show('folders');
