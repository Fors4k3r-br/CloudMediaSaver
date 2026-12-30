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
const PATHS = {
  cloud: 'M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18Z', phone: 'M7 3h10v18H7ZM11 18h2',
  sync: 'M5 10a7 7 0 0 1 12-4l2 2V3M19 14a7 7 0 0 1-12 4l-2-2v5', folder: 'M3 6h6l2 2h10v11H3Z',
  image: 'M4 5h16v14H4Zm0 11 5-5 4 4 3-3 4 4', video: 'M3 6h12v12H3Zm12 4 6-3v10l-6-3' };
const icon = name => { const s = el('span', { className: 'icon' });
  s.innerHTML = `<svg viewBox="0 0 24 24"><path d="${PATHS[name]}"/></svg>`; return s; };
const line = (name, text) => el('p', { className: 'line' }, icon(name), el('span', { textContent: text }));
const empty = (name, title, hint) => el('div', { className: 'empty' }, icon(name), el('strong', { textContent: title }), el('p', { textContent: hint }));
const SAVED = 'cloudMediaSaver_saved_v1';
const duration = s => s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
let progress = null;

async function thumbnail(file) {
  try {
    const image = await createImageBitmap(file, { resizeWidth: 96, imageOrientation: 'from-image' });
    const canvas = el('canvas', { width: image.width, height: image.height });
    canvas.getContext('2d').drawImage(image, 0, 0);
    image.close();
    return canvas.toDataURL('image/jpeg', 0.6);
  } catch { return ''; }
}

function draw() {
  if (!progress) return;
  const { done, count, start, name, stage } = progress;
  const elapsed = (Date.now() - start) / 1000, rate = done / elapsed;
  const percent = count ? Math.round(done / count * 100) : 0;
  $('p-title').textContent = count ? `Arquivo ${Math.min(done + 1, count)} de ${count} · ${percent}%` : 'Preparando…';
  $('p-bar').value = percent;
  $('p-eta').textContent = done ? `Cerca de ${duration((count - done) / rate)}` : 'calculando…';
  $('p-time').textContent = duration(elapsed);
  $('p-speed').textContent = !done ? '—' : rate >= 1 ? `${rate.toFixed(1).replace('.', ',')} arquivos/s` : `${duration(1 / rate)} por arquivo`;
  $('p-stage').textContent = stage;
  $('p-file').textContent = name;
}
const step = changes => { if (progress) { Object.assign(progress, changes); draw(); } };

const UPLOAD_DELETE = 'upload-delete';
let cancelled = false, total;

const HISTORY = 'cloudMediaSaver_runs_v1';
const history = () => JSON.parse(localStorage.getItem(HISTORY)) || [];
function persist() {
  if (!current) return;
  const runs = [current, ...history().filter(r => r.start !== current.start)].slice(0, 50);
  try { localStorage.setItem(HISTORY, JSON.stringify(runs)); }
  catch {
    // Sem espaço: descarta miniaturas antigas antes de desistir.
    try { localStorage.setItem(HISTORY, JSON.stringify(runs, (k, v) => k === 'thumb' ? undefined : v)); }
    catch { /* o histórico não interrompe a sincronização */ }
  }
}
const when = t => t ? new Date(t).toLocaleString('pt-BR') : '—';

function renderHistory() {
  const runs = history(), total = Number(localStorage.getItem(SAVED)) || 0;
  $('history').replaceChildren(...(runs.length ? [
    card(el('p', { textContent: 'Total economizado' }), el('p', { className: 'big', textContent: mb(total) })),
    ...runs.map(r => card(
      el('p', { textContent: `Início: ${when(r.start)}` }),
      el('p', { textContent: `Fim: ${r.end ? when(r.end) : current?.start === r.start ? 'em andamento' : 'interrompida'}` }),
      el('p', { className: 'big', textContent: `${mb(r.files.reduce((n, f) => n + f.before - f.after, 0))} economizados` }),
      el('p', { textContent: r.summary || `${r.files.length} enviados` }),
      button('Detalhes', () => details(r))))
  ] : [empty('sync', 'Nenhuma sincronização ainda', 'Toque em sincronizar numa pasta para ver o histórico aqui.')]));
}

function details(r) {
  $('files').replaceChildren(
    ...r.files.map(f => el('li', { className: 'line' },
      f.thumb ? el('img', { src: f.thumb, className: 'thumb', alt: '' }) : icon(/\.(mp4|mov|m4v|3gp|mkv|webm|avi)$/i.test(f.name) ? 'video' : 'image'),
      el('div', {}, el('strong', { textContent: f.name }), el('p', { textContent: `Original ${mb(f.before)} · enviado ${mb(f.after)}` })))),
    ...r.notes.map(n => el('li', { textContent: n })));
  if (!$('files').children.length) $('files').append(el('li', { textContent: 'Nenhum arquivo enviado.' }));
  $('detail').showModal();
}
$('detail-close').onclick = () => $('detail').close();

const TABS = ['accounts', 'folders', 'history'];
let active = 'accounts';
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
  const accounts = listAccounts();
  $('accounts').replaceChildren(...(accounts.length ? accounts.map(account => {
    const space = el('p', { textContent: 'Consultando espaço…' });
    const bar = el('progress', { max: 1, value: 0 });
    drive.quota(account.id).then(
      q => { bar.max = q.total || 1; bar.value = q.used; space.textContent = `Usado ${gb(q.used)} de ${gb(q.total)} · livre ${gb(q.remaining)}`; },
      error => { space.textContent = error.message; });
    const linked = folders.folders.filter(f => f.accountId === account.id).map(f => f.name).join(', ');
    return card(el('h3', { textContent: account.name }), line('cloud', account.email), bar, space,
      line('folder', linked || 'Nenhuma pasta'), line('sync', `Última sincronização: ${account.lastSync || 'nunca'}`),
      button('Reconectar', login), button('Remover', () => { if (confirm('Remover esta conta do app?')) { removeAccount(account.id); renderAccounts(); } }));
  }) : [empty('cloud', 'Conecte seu OneDrive', 'Toque em “Adicionar conta OneDrive” para começar.')]));
}

function localPath(pair) {
  const [volume, path] = decodeURIComponent(pair.uri.split('/tree/')[1] || '').split(':');
  if (path === undefined) return pair.localName;
  return `${volume === 'primary' ? '[Armazenamento interno]' : '[Cartão SD]'}/${path}`;
}

function renderFolders() {
  $('folders').replaceChildren(...(folders.folders.length ? folders.folders.map(pair => {
    const toggle = el('input', { type: 'checkbox', className: 'switch', checked: pair.enabled !== false, ariaLabel: 'Ativar sincronização' });
    toggle.onchange = () => folders.save({ ...pair, enabled: toggle.checked });
    const now = button('Sincronizar', () => run([folders.folders.find(f => f.id === pair.id)]));
    now.className = 'small';
    now.prepend(icon('sync'));
    now.disabled = Boolean(current);
    const box = card(el('h3', { textContent: pair.name }),
      line('cloud', `/${pair.remote}`), line('phone', localPath(pair)),
      el('div', { className: 'row' }, el('span', { textContent: pair.method === UPLOAD_DELETE ? 'Enviar e excluir' : 'Envio apenas' }), toggle),
      now);
    box.onclick = e => { if (!e.target.closest('button, input')) edit(pair); };
    return box;
  }) : [empty('folder', 'Adicione sua primeira pasta', 'Toque em “Adicionar pastas” e escolha o que enviar.')]));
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
video.addListener('progress', e => step({ stage: `Comprimindo vídeo: ${e.percent}%` }));
$('cancel').onclick = () => { cancelled = true; video.cancel().catch(() => {}); };

async function syncFile(pair, info, dedup) {
  const isVideo = info.mimeType.startsWith('video/');
  let path = `${pair.remote}/${info.relativePath}`, small = null, blob, file;
  const mp4 = path.replace(/\.[^./]+$/, '') + '.mp4';
  const entry = isVideo ? { name: `${info.uri}|${info.lastModified}`, size: info.size } : null;
  let key = entry;
  step({ name: info.name, stage: 'Lendo o arquivo' });
  if (!isVideo) {
    file = await readSafFile(info.uri, { name: info.name, size: info.size, type: info.mimeType, lastModified: info.lastModified });
    key = { name: file.name, size: file.size, hash: await DedupStore.computeHash(file) };
  }
  step({ stage: 'Conferindo no OneDrive' });
  const sentId = dedup.remoteId(key);
  if (sentId && await drive.exists(pair.accountId, sentId)) return total.skipped++;
  const found = await drive.findUploaded(pair.accountId, path, info.lastModified)
    || isVideo && await drive.findUploaded(pair.accountId, mp4, info.lastModified);
  if (found) { dedup.markSaved(key, found); return total.skipped++; }
  try {
    if (isVideo) {
      if (pair.saver) {
        step({ stage: 'Comprimindo vídeo' });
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
    step({ stage: 'Enviando' });
    const item = await drive.uploadFile(pair.accountId, blob, path, info.lastModified);
    dedup.markSaved(key, item.id);
    total.sent++;
    current.files.push({ name: info.relativePath, before: info.size, after: blob.size,
      thumb: file && current.files.length < 200 ? await thumbnail(file) : '' });
    localStorage.setItem(SAVED, String((Number(localStorage.getItem(SAVED)) || 0) + info.size - blob.size));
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
  persist();
  show(active);
  progress = { done: 0, count: 0, start: Date.now(), name: '', stage: 'Lendo as pastas' };
  $('progress-card').hidden = false;
  draw();
  const timer = setInterval(draw, 1000);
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
    const queue = [], read = [];
    for (const pair of pairs) {
      const dedup = new DedupStore({ providerId: `onedrive:${pair.accountId}:${pair.remote}` });
      try {
        const { files } = await saf.listFiles({ treeUri: pair.uri, recursive: pair.includeSubdirectories });
        for (const info of files) {
          if (/^(image|video)\//.test(info.mimeType) && folders.shouldProcessEntry(pair, info.relativePath)) queue.push({ pair, info, dedup });
        }
        read.push(pair);
      } catch (error) { total.errors++; log(`${pair.name}: ${error.message}`); }
    }
    step({ count: queue.length, start: Date.now() });
    for (const { pair, info, dedup } of queue) {
      if (cancelled) break;
      try { await syncFile(pair, info, dedup); }
      catch (error) { total.errors++; log(`${info.relativePath}: ${error.message}`); }
      step({ done: progress.done + 1 });
    }
    if (!cancelled) for (const pair of read) updateAccount(pair.accountId, { lastSync: new Date().toLocaleString('pt-BR') });
    current.summary = `${cancelled ? 'Cancelado' : 'Concluído'}: ${total.sent} enviados, ${total.skipped} já no OneDrive, ${total.deleted} apagados do celular, ${total.errors} erros.`;
    log(current.summary);
  } finally {
    await setKeepScreenOn(false);
    clearInterval(timer);
    progress = null;
    $('progress-card').hidden = true;
    $('sync').disabled = false;
    current.end = Date.now();
    persist();
    current = null;
    show(active);
  }
}
show('accounts');
