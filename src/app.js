import { APP_VERSION, APP_BUILD } from '../changelog.js';
import { registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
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
let current = null; // execução em andamento
const log = text => { $('log').prepend(el('li', { textContent: text })); current?.notes.push(text); };
const mb = n => `${(n / 1e6).toFixed(1)} MB`;
const gb = n => `${(n / 1e9).toFixed(1)} GB`;
const UPLOAD_DELETE = 'upload-delete';
let cancelled = false, total;

const HISTORY = 'cloudMediaSaver_runs_v1';
const history = () => JSON.parse(localStorage.getItem(HISTORY)) || [];
function persist() {
  if (!current) return;
  try {
    const others = history().filter(r => r.start !== current.start);
    localStorage.setItem(HISTORY, JSON.stringify([current, ...others].slice(0, 50)));
  } catch { /* o histórico não interrompe a sincronização */ }
}
const when = t => t ? new Date(t).toLocaleString('pt-BR') : '—';

function renderHistory() {
  const runs = history();
  $('history').replaceChildren(...(runs.length ? runs.map(r => card(
    el('p', { textContent: `Início: ${when(r.start)}` }),
    el('p', { textContent: `Fim: ${r.end ? when(r.end) : current?.start === r.start ? 'em andamento' : 'interrompida'}` }),
    el('p', { textContent: r.summary || `${r.files.length} enviados` }),
    button('Detalhes', () => details(r))))
    : [el('p', { textContent: 'Nenhuma sincronização registrada.' })]));
}

function details(r) {
  $('files').replaceChildren(
    ...r.files.map(f => el('li', {}, el('strong', { textContent: f.name }),
      el('p', { textContent: `Original ${mb(f.before)} · enviado ${mb(f.after)}` }))),
    ...r.notes.map(n => el('li', { textContent: n })));
  if (!$('files').children.length) $('files').append(el('li', { textContent: 'Nenhum arquivo enviado.' }));
  $('detail').showModal();
}
$('detail-close').onclick = () => $('detail').close();

const TABS = ['history', 'folders', 'accounts'];
let active = 'folders';
function show(tab) {
  active = tab;
  for (const name of TABS) $(`tab-${name}`).hidden = name !== tab;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('on', b.dataset.tab === tab);
  $('add').hidden = tab !== 'folders';
  ({ history: renderHistory, folders: renderFolders, accounts: renderAccounts })[tab]();
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.tab);
// Deslizar para os lados troca de aba.
let touch;
$('main').addEventListener('touchstart', e => { touch = e.touches[0]; }, { passive: true });
$('main').addEventListener('touchend', e => {
  const dx = e.changedTouches[0].clientX - touch.clientX, dy = e.changedTouches[0].clientY - touch.clientY;
  const next = TABS[TABS.indexOf(active) + (dx < 0 ? 1 : -1)];
  if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy) && next) show(next);
}, { passive: true });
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

function localPath(pair) {
  const [volume, path] = decodeURIComponent(pair.uri.split('/tree/')[1] || '').split(':');
  if (path === undefined) return pair.localName;
  return `${volume === 'primary' ? '[Armazenamento interno]' : '[Cartão SD]'}/${path}`;
}

function renderFolders() {
  $('folders').replaceChildren(...folders.folders.map(pair => {
    const toggle = el('input', { type: 'checkbox', className: 'switch', checked: pair.enabled !== false, ariaLabel: 'Ativar sincronização' });
    toggle.onchange = () => folders.save({ ...pair, enabled: toggle.checked });
    const now = button('⟳ Sincronizar', () => run([folders.folders.find(f => f.id === pair.id)]));
    now.disabled = Boolean(current);
    const box = card(el('h3', { textContent: pair.name }),
      el('p', { textContent: `☁ /${pair.remote}` }), el('p', { textContent: `📱 ${localPath(pair)}` }),
      el('div', { className: 'row' }, el('span', { textContent: pair.method === UPLOAD_DELETE ? 'Enviar e excluir' : 'Envio apenas' }), toggle),
      now);
    box.onclick = e => { if (!e.target.closest('button, input')) edit(pair); };
    return box;
  }));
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
$('add').onclick = () => edit({ id: crypto.randomUUID(), name: '', remote: '', filter: '', method: 'upload', enabled: true,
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
    current.files.push({ name: info.relativePath, before: info.size, after: blob.size });
    persist();
    // Só apaga o que acabou de ser enviado e cujo tamanho o OneDrive confirmou.
    if (pair.method === UPLOAD_DELETE) {
      if (item.size === blob.size && (await saf.deleteUri({ uri: info.uri })).ok) total.deleted++;
      else log(`${info.relativePath}: mantido no celular (envio não conferido)`);
    }
  } finally {
    if (small?.uri) await video.remove({ uri: small.uri });
  }
}

$('sync').onclick = () => run(folders.folders.filter(f => f.enabled !== false));

async function run(pairs) {
  if (current) return;
  if (!pairs.length) return log('Adicione ou ative um par de pastas.');
  current = { start: Date.now(), end: null, summary: '', files: [], notes: [] };
  $('log').replaceChildren();
  $('sync').disabled = true;
  $('cancel').hidden = false;
  persist();
  show(active);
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
    for (const pair of pairs) {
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
    current.summary = `${cancelled ? 'Cancelado' : 'Concluído'}: ${total.sent} enviados, ${total.skipped} já no OneDrive, ${total.deleted} apagados do celular, ${total.errors} erros.`;
    log(current.summary);
  } finally {
    await setKeepScreenOn(false);
    $('progress').textContent = '';
    $('sync').disabled = false;
    $('cancel').hidden = true;
    current.end = Date.now();
    persist();
    current = null;
    show(active);
  }
}
show('folders');
