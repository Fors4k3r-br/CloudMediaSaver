import { APP_VERSION, APP_BUILD } from '../changelog.js';
import { registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { compressPhoto } from './compress.js';
import { video, source } from './video.js';
import { DedupStore } from './dedupStore.js';
import { FolderManager } from './folderManager.js';
import { readSafFile, setKeepScreenOn } from './platform/fileAccess.js';
import { onedriveProvider as drive } from './providers/onedriveProvider.js';

document.getElementById('version').textContent = `v${APP_VERSION} (build ${APP_BUILD})`;
const saf = registerPlugin('CloudMediaSaverSAF');
const $ = id => document.getElementById(id);
const el = (tag, props) => Object.assign(document.createElement(tag), props);
const folders = new FolderManager();
const dedup = new DedupStore({ providerId: drive.id });
const log = text => $('log').prepend(el('li', { textContent: text }));

let cancelled = false;
video.addListener('progress', e => { $('progress').textContent = `Comprimindo vídeo: ${e.percent}%`; });
$('cancel').onclick = () => { cancelled = true; video.cancel().catch(() => {}); };

async function syncVideo(folder, info) {
  // Sem hash: vídeos grandes não cabem na memória.
  const entry = { name: `${folder.uri}|${info.relativePath}|${info.lastModified}`, size: info.size };
  if (dedup.has(entry)) return;
  const remotePath = `${folder.name}/${info.relativePath}`;
  const found = await drive.findUploaded(remotePath, info.lastModified)
    || await drive.findUploaded(remotePath.replace(/\.[^./]+$/, '') + '.mp4', info.lastModified);
  if (found) { dedup.markSaved(entry, found); return; }
  let small = null;
  try {
    if ($('saver').checked) {
      try { small = await video.compress({ uri: info.uri }); }
      catch (error) { if (cancelled) return; log(`${info.relativePath}: enviando original (${error.message})`); }
    }
    if (cancelled) return;
    const use = small?.uri && small.size > 0 && small.size < info.size;
    const path = `${folder.name}/${info.relativePath}`;
    $('progress').textContent = `Enviando ${info.name}`;
    dedup.markSaved(entry, await drive.uploadFile(
      source(use ? small.uri : info.uri, use ? small.size : info.size),
      use ? path.replace(/\.[^./]+$/, '') + '.mp4' : path, info.lastModified));
    log(`Enviado: ${info.relativePath}`);
  } finally {
    if (small?.uri) await video.remove({ uri: small.uri });
    $('progress').textContent = '';
  }
}

function render() {
  $('folders').replaceChildren(...folders.folders.map(folder => {
    const box = el('input', { type: 'checkbox', checked: folder.includeSubdirectories,
      onchange: () => folders.setIncludeSubdirectories(folder.uri, box.checked) });
    const label = el('label', {});
    label.append(box, ' incluir subpastas');
    const item = el('li', {});
    item.append(el('strong', { textContent: folder.name }), label,
      el('button', { textContent: 'Remover', onclick: () => { folders.remove(folder.uri); render(); } }));
    return item;
  }));
}

const CLIENT_ID = import.meta.env.VITE_ID_DO_APLICATIVO_MICROSOFT || '';
const status = text => { $('status').textContent = text; };
const connected = ok => { if (ok) status('Conectado ao OneDrive'); };
const failed = error => status(error.message);
const redirect = url => drive.handleRedirect(url).then(connected, failed);
App.addListener('appUrlOpen', event => redirect(event.url));
// Se o Android fechou o app durante o login, o retorno chega na abertura.
App.getLaunchUrl().then(launch => launch?.url && redirect(launch.url)).catch(() => {});
drive.resume().then(connected, failed);
$('login').onclick = () => {
  if (!CLIENT_ID) return status('APK gerado sem o ID do aplicativo Microsoft.');
  status('Aguardando o login…');
  drive.authenticate(CLIENT_ID).catch(failed);
};
$('add').onclick = async () => {
  try {
    const picked = await saf.pickDirectory();
    if (picked?.uri) { folders.add(picked); render(); }
  } catch (error) { log(`Seleção de pasta só funciona no app Android: ${error.message}`); }
};
$('sync').onclick = async () => {
  if (!drive.isAuthenticated() && !(await drive.resume().catch(() => false))) return log('Entre na Microsoft primeiro.');
  $('sync').disabled = true;
  cancelled = false;
  // Sem estas permissões o Android entrega as fotos sem as coordenadas.
  const media = await saf.requestMediaReadPermissions().catch(() => null);
  const location = await saf.requestMediaLocationPermission().catch(() => null);
  if (!media?.granted || media.selectedAccess && !media.fullAccess || !location?.granted) {
    log('Permita o acesso a todas as fotos e vídeos e à localização das mídias nas configurações do app. Nada foi enviado.');
    $('sync').disabled = false;
    return;
  }
  await setKeepScreenOn(true);
  try {
  for (const folder of folders.folders) {
    try {
      const { files } = await saf.listFiles({ treeUri: folder.uri, recursive: folder.includeSubdirectories });
      const videos = files.filter(f => f.mimeType.startsWith('video/')).length;
      log(`${folder.name}: ${files.length - videos} foto(s) e ${videos} vídeo(s) encontrados`);
      for (const info of files) {
        if (!/^(image|video)\//.test(info.mimeType) || !folders.shouldProcessEntry(folder, info.relativePath)) continue;
        if (cancelled) break;
        try {
          if (info.mimeType.startsWith('video/')) { await syncVideo(folder, info); continue; }
          const file = await readSafFile(info.uri, { name: info.name, size: info.size, type: info.mimeType, lastModified: info.lastModified });
          const entry = { name: file.name, size: file.size, hash: await DedupStore.computeHash(file) };
          if (dedup.has(entry)) continue;
          const found = await drive.findUploaded(`${folder.name}/${info.relativePath}`, file.lastModified);
          if (found) { dedup.markSaved(entry, found); continue; }
          const blob = $('saver').checked ? await compressPhoto(file) : file;
          dedup.markSaved(entry, await drive.uploadFile(blob, `${folder.name}/${info.relativePath}`, file.lastModified));
          log(`Enviado: ${info.relativePath}`);
        } catch (error) { log(`${info.relativePath}: ${error.message}`); }
      }
    } catch (error) { log(`${folder.name}: ${error.message}`); }
  }
  log(cancelled ? 'Sincronização cancelada.' : 'Sincronização concluída.');
  } finally {
    await setKeepScreenOn(false);
    $('sync').disabled = false;
  }
};
render();
