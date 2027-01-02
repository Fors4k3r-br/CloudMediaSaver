import {
  folderQuality,
  retryFiles,
  retryDecision,
  retrySourceIssue,
  backupStats,
  backupSummary,
} from './motionBackup.js';
import { compressMotion, motionProfile, motionProfiles } from './motion.js';
import { openBatch, batchKey, restoreQueue, counters } from './batch.js';
import { BackupStorage, HISTORY, boundedHistory } from './storage.js';
import { specialPhoto, specialMode, deletionPlan, removeVerified } from './protection.js';
import { sameTarget } from './providers/resume.js';
import { background, rpc, workerSaf, workerPlugin } from './workerBridge.js';
import { scheduleDefaults, policy, insideWindow, enabledPairs } from './schedule.js';
import { formatSize, savedQuality, lookupDetails, checkedCopy } from './mediaDetails.js';
import { rules, defaults as policyDefaults, permitted, decide, stamp, Changes } from './backupPolicy.js';
import { createConflictPolicy } from './conflictPolicy.js';
import { APP_VERSION, APP_BUILD } from '../changelog.js';
import { originalSha1, receipt, hasProof, identical, stageJobs, uploadDigest } from './receipt.js';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { compressPhoto } from './compress.js';
import { restoreVideoDates } from './mp4Dates.js';
import { video, source } from './video.js';
import { DedupStore } from './dedupStore.js';
import { FolderManager } from './folderManager.js';
import { readSafFile, setKeepScreenOn } from './platform/fileAccess.js';
import {
  onedriveProvider as drive,
  listAccounts,
  secureAccounts,
  updateAccount,
  removeAccount,
} from './providers/onedriveProvider.js';

const scheduler = background
  ? workerPlugin(['status', 'update'])
  : Capacitor.isNativePlatform()
    ? registerPlugin('BackupScheduler')
    : null;
const journal = background
  ? {
      ...workerPlugin(['stage', 'saveTransfer', 'store', 'token', 'catalog', 'thumbnail']),
      finish: (args) => rpc('journalFinish', args),
    }
  : Capacitor.isNativePlatform()
    ? registerPlugin('BackupJournal')
    : null;
const saf = background ? workerSaf : registerPlugin('CloudMediaSaverSAF');
const $ = (id) => document.getElementById(id);
const el = (tag, props, ...children) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children);
  return n;
};
const button = (text, onclick) => el('button', { type: 'button', textContent: text, onclick });
const card = (...children) => el('div', { className: 'card' }, ...children);
const folders = new FolderManager();
const CLIENT_ID = import.meta.env.VITE_ID_DO_APLICATIVO_MICROSOFT || '';
let current = null; // execução em andamento
const log = (text) => {
  $('log').prepend(el('li', { textContent: text }));
  current?.notes.push(text);
};
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
const gb = (n) => (n / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB';
import {
  createElement,
  Cloud,
  Smartphone,
  RefreshCw,
  Folder,
  Image as Photo,
  Video,
  House,
  Menu,
  CloudUpload,
  Settings,
  History,
  Brush,
  Palette,
  Activity,
  Info,
  Search,
  CircleCheck,
  ArrowLeft,
  ChevronRight,
  Pause,
  Play,
  SlidersHorizontal,
  Trash2,
  Wifi,
} from 'lucide';
import {
  quality,
  profiles,
  limits,
  qualityLabel,
  videoOptions,
  variant,
  videoLimits,
  videoLabel,
  normalizeQuality,
} from './quality.js';
const icons = {
  cloud: Cloud,
  phone: Smartphone,
  sync: RefreshCw,
  folder: Folder,
  image: Photo,
  video: Video,
  home: House,
  menu: Menu,
  upload: CloudUpload,
  gear: Settings,
  clock: History,
  clean: Brush,
  theme: Palette,
  pulse: Activity,
  info: Info,
  search: Search,
  check: CircleCheck,
  back: ArrowLeft,
  next: ChevronRight,
  pause: Pause,
  play: Play,
  settings: SlidersHorizontal,
  trash: Trash2,
  wifi: Wifi,
};
const icon = (name) => createElement(icons[name]);
const cloud = () => el('span', { className: 'drive' });
const row = (...kids) => el('div', { className: 'row' }, ...kids);
const stack = (title, sub) =>
  el('div', { className: 'grow' }, el('b', { textContent: title }), el('small', { textContent: sub }));
const panel = (title, ...kids) => {
  $('caption').textContent = title;
  $('body').replaceChildren(...kids);
  if (!$('info').open) $('info').showModal();
};
for (const n of document.querySelectorAll('[data-icon]')) {
  n.prepend(icon(n.dataset.icon));
  if (n.matches('.list button,button.item')) n.append(icon('next'));
}
for (const n of document.querySelectorAll('[data-close]')) n.onclick = () => n.closest('dialog').close();
$('target').prepend(cloud());
const line = (name, text) => el('p', { className: 'line' }, icon(name), el('span', { textContent: text }));
const empty = (name, title, hint) =>
  el(
    'div',
    { className: 'empty' },
    icon(name),
    el('strong', { textContent: title }),
    el('p', { textContent: hint }),
  );
const SAVED = 'cloudMediaSaver_saved_v1';
const duration = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
let progress = null;

let paused = false,
  releasePause,
  pausedAt,
  pausedMs = 0,
  controller;
function draw() {
  if (!progress) return;
  const { count, done, name, stage, bytes = 0, started, expected = 0 } = progress;
  const elapsed = Math.max(0, ((paused ? pausedAt : Date.now()) - current.start - pausedMs) / 1000);
  const pct = current.mirror
    ? progress.pct || 0
    : count
      ? Math.floor((100 * (done + (expected ? Math.min(0.99, bytes / expected) : 0))) / count)
      : 0;
  const title =
    progress.waitingNetwork || current.waitingNetwork
      ? 'Aguardando conexão'
      : progress.resuming
        ? 'Retomando backup…'
        : cancelled
          ? 'Cancelando…'
          : paused
            ? 'Backup pausado'
            : 'Backup em andamento';
  $('status').textContent = title;
  $('p-title').textContent = count ? done + ' de ' + count + ' arquivos' : 'Preparando…';
  $('mini-title').textContent = title;
  $('percent').textContent = $('mini-val').textContent = count ? pct + '%' : '…';
  for (const bar of [$('p-bar'), $('mini-bar')])
    if (count) bar.value = pct;
    else bar.removeAttribute('value');
  $('p-time').textContent = duration(elapsed);
  $('p-eta').textContent = done ? duration((elapsed * (count - done)) / done) : 'Calculando…';
  $('p-speed').textContent =
    started && !paused && bytes
      ? mb(Math.max(0, bytes - (progress.base || 0)) / Math.max(0.1, elapsed - started)) + '/s'
      : '—';
  $('p-stage').textContent = stage;
  $('p-file').textContent = name;
  if (
    scheduler &&
    !current?.mirror &&
    current?.locked &&
    (Date.now() - lastReport > 500 || (done === count && count > 0))
  ) {
    lastReport = Date.now();
    scheduler
      .update({
        count,
        done,
        pct,
        name,
        stage,
        speed: $('p-speed').textContent,
        sent: total?.sent || 0,
        skipped: total?.skipped || 0,
        errors: total?.errors || 0,
        activeKey: progress.activeKey,
        preparing: !!progress.preparing,
        resuming: !!progress.resuming,
        elapsed,
      })
      .catch(() => {});
  }
}
const step = (changes) => {
  if (progress) {
    Object.assign(progress, changes);
    draw();
  }
};
function pause(value) {
  if (paused === value) return;
  paused = value;
  if (value) pausedAt = Date.now();
  else {
    pausedMs += Date.now() - pausedAt;
    releasePause?.();
    releasePause = null;
  }
  $('pause').replaceChildren(icon(value ? 'play' : 'pause'), value ? 'Continuar' : 'Pausar');
  draw();
}
async function checkpoint() {
  while (paused && !cancelled)
    await new Promise((resolve) => {
      releasePause = resolve;
    });
  if (Date.now() - lastNetworkCheck > 1000) {
    lastNetworkCheck = Date.now();
    await watchNetwork(controller);
    if (paused && !cancelled) return checkpoint();
  }
  if (current?.interrupted) throw new Error('Backup interrompido');
  if (cancelled) throw new Error('Backup cancelado');
}
$('pause').onclick = () => {
  if (scheduler)
    scheduler
      .command({ action: paused ? 'resume' : 'pause' })
      .then(monitor)
      .catch(failed);
  if (!current?.mirror) pause(!paused);
};
$('cancel').onclick = () => {
  if (!background && scheduler) scheduler.command({ action: 'cancel' }).then(monitor).catch(failed);
  if (current?.mirror) return;
  cancelled = true;
  pause(false);
  controller?.abort();
  video.cancel().catch(() => {});
  draw();
  $('pause').disabled = true;
};
const UPLOAD_DELETE = 'upload-delete';
let cancelled = false,
  total;

const storage = journal ? new BackupStorage(journal, localStorage) : localStorage;
const history = () => JSON.parse(storage.getItem(HISTORY)) || [];
async function persist(final = false) {
  if (!current) return;
  try {
    const runs = boundedHistory([current, ...history().filter((r) => r.start !== current.start)]);
    storage.setItem(HISTORY, JSON.stringify(runs));
    if (journal) await storage.flush(final ? undefined : HISTORY);
    return true;
  } catch {
    current.attention = true;
    log('Não foi possível gravar o histórico ou índice. Confira o espaço disponível.');
    return false;
  }
}
const when = (t) => (t ? new Date(t).toLocaleString('pt-BR') : '—');

function renderHistory() {
  const runs = history(),
    total = Number(localStorage.getItem(SAVED)) || 0;
  $('history').replaceChildren(
    ...(runs.length
      ? [
          card(
            el('p', { textContent: 'Total economizado' }),
            el('p', { className: 'big', textContent: mb(total) }),
          ),
          ...runs.map((r) =>
            card(
              el('p', { textContent: `Início: ${when(r.start)}` }),
              el('p', {
                textContent: `Fim: ${r.end ? when(r.end) : current?.start === r.start ? 'em andamento' : 'interrompida'}`,
              }),
              el('p', {
                className: 'big',
                textContent: `${formatSize(r.stats?.saved ?? r.files.reduce((n, f) => n + f.before - f.after, r.resumedStats?.saved || 0))} economizados`,
              }),
              el('p', { textContent: r.summary || `${r.files.length} enviados` }),
              button('Detalhes', () => details(r)),
            ),
          ),
        ]
      : [
          empty(
            'sync',
            'Nenhuma sincronização ainda',
            'Toque em sincronizar numa pasta para ver o histórico aqui.',
          ),
        ]),
  );
}

function details(r) {
  const targets = retryFiles(r);
  const retry = $('retryMotion');
  retry.hidden = !journal || targets.size === 0;
  retry.disabled = !!current || launching;
  retry.textContent = 'Tentar comprimir novamente (' + targets.size + ')';
  retry.onclick = () => {
    const ids = new Set(
      [...targets.values()]
        .filter((f) => f.details.profile.motion === motionProfile(prefs))
        .map((f) => f.pairId),
    );
    const pairs = folders.folders.filter(
      (p) => ids.has(p.id) && p.enabled !== false && quality(p).photo !== 'original',
    );
    if (specialMode(prefs) !== 'motion' || !pairs.length)
      return alert('Ative a pasta, permita compressão e selecione o mesmo perfil de movimento deste backup.');
    if (
      !confirm(
        'Repetir apenas as compressões que falharam neste backup? Uma cópia menor com movimento substituirá o original no OneDrive somente se os arquivos continuarem iguais. O original no celular será mantido.',
      )
    )
      return;
    $('detail').close();
    launchManual(pairs, r.start);
  };
  $('files').replaceChildren(
    ...r.files.map((f) =>
      el(
        'li',
        { className: 'line' },
        f.thumb
          ? el('img', { src: f.thumb, className: 'thumb', alt: '' })
          : icon(/\.(mp4|mov|m4v|3gp|mkv|webm|avi)$/i.test(f.name) ? 'video' : 'image'),
        el(
          'div',
          {},
          el('strong', { textContent: f.name }),
          el('p', {
            textContent: `Original ${mb(f.before)} · ${f.uploaded === false ? 'mantido na nuvem' : 'enviado'} ${mb(f.after)}`,
          }),
          el('small', { textContent: f.reason || '' }),
        ),
      ),
    ),
    ...r.notes.map((n) => el('li', { textContent: n })),
  );
  if (!$('files').children.length) $('files').append(el('li', { textContent: 'Nenhum arquivo enviado.' }));
  $('detail').showModal();
}
$('detail-close').onclick = () => $('detail').close();

const TABS = ['home', 'photos', 'folders', 'accounts', 'menu'];
let active = 'home',
  previous = 'home';
const defaults = () =>
  JSON.parse(localStorage.cmsDefaults || 'null') || { photo: 'balanced', video: 'original' };
const accounts = () =>
  listAccounts().sort(
    (a, b) => Number(b.id === localStorage.cmsPrimary) - Number(a.id === localStorage.cmsPrimary),
  );
function show(tab) {
  if (tab !== active) {
    observer.disconnect();
    previous = active;
    $('main').scrollTop = 0;
  }
  active = tab;
  for (const s of document.querySelectorAll('main>section')) s.hidden = s.id !== 'tab-' + tab;
  for (const b of document.querySelectorAll('nav button')) {
    const on = b.dataset.tab === (tab === 'history' ? 'menu' : tab);
    b.classList.toggle('on', on);
    b.setAttribute('aria-current', on ? 'page' : 'false');
  }
  $('mini').hidden = !current || tab === 'home';
  $('idle').hidden = Boolean(current);
  $('progress-card').hidden = !current;
  ({
    home: home,
    photos: gallery,
    accounts: renderAccounts,
    folders: renderFolders,
    menu: menu,
    history: renderHistory,
  })[tab]();
}
$('mini').onclick = () => show('home');
$('avatar').onclick = () => show('menu');
$('all').onclick = $('runs').onclick = () => show('history');
$('back').onclick = () => show(previous === 'home' ? 'home' : 'menu');
$('theme').value = localStorage.cmsTheme || 'light dark';
$('theme').onchange = () =>
  (document.documentElement.style.colorScheme = localStorage.cmsTheme = $('theme').value);
$('about').onclick = () =>
  panel(
    'CloudMediaSaver',
    line('info', $('version').textContent),
    line('cloud', 'Backup de fotos e vídeos no OneDrive'),
  );
$('diagnostics').onclick = () =>
  panel(
    'Diagnóstico',
    line('info', $('version').textContent),
    line('folder', folders.folders.length + ' pastas configuradas'),
    line('cloud', accounts().length + ' contas'),
    ...[current || history()[0]]
      .filter((r) => r?.checked != null)
      .map((r) =>
        el('p', {
          textContent: `Última execução • ${r.mode === 'automatic' ? 'Automática' : 'Manual'} · ${r.checked} envios validados por conteúdo · ${r.sizeOnly} por tamanho · ${r.matched} reconhecidos pela conferência individual · ${r.resumed} pendentes retomados`,
        }),
      ),
    ...((current || history()[0])?.notes || ['Nenhuma ocorrência registrada.']).map((t) =>
      el('p', { textContent: t }),
    ),
  );
$('free').onclick = $('clean').onclick = () =>
  panel(
    'Liberar espaço',
    el('p', { textContent: 'A limpeza manual ainda não está disponível. Nenhum arquivo foi apagado.' }),
    line('cloud', 'Economia acumulada nos envios: ' + mb(Number(localStorage.getItem(SAVED)) || 0)),
  );
function menu() {
  const a = accounts()[0];
  $('profile').replaceChildren(
    el('div', { className: 'avatar', textContent: (a?.name || 'C')[0] }),
    stack(a?.name || 'CloudMediaSaver', a?.email || 'Conecte seu OneDrive'),
  );
}
App.addListener('backButton', () => {
  const modal = $('applyScope').open
    ? $('applyScope')
    : $('qualityDlg').open
      ? $('qualityDlg')
      : [...document.querySelectorAll('dialog[open]')].pop();
  if (modal) modal.close();
  else if (active === 'history') $('back').click();
  else if (active !== 'home') show('home');
  else App.minimizeApp();
}).catch(() => {});
for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.tab);
// Deslizar para os lados troca de aba.
let touch;
$('main').addEventListener(
  'touchstart',
  (e) => {
    touch = e.touches[0];
  },
  { passive: true },
);
$('main').addEventListener(
  'touchend',
  (e) => {
    const dx = e.changedTouches[0].clientX - touch.clientX,
      dy = e.changedTouches[0].clientY - touch.clientY;
    if (active === 'history') return;
    const next = TABS[TABS.indexOf(active) + (dx < 0 ? 1 : -1)];
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy) && next) show(next);
  },
  { passive: true },
);
$('version').textContent = `v${APP_VERSION} (build ${APP_BUILD})`;

const quotaCache = new Map();
function spaceCard(a, compact) {
  const bar = el('progress', { max: 1 }),
    text = el('small', { textContent: 'Consultando espaço…' });
  let cached = quotaCache.get(a.id);
  if (!cached || Date.now() - cached.time > 60000) {
    cached = { time: Date.now(), request: drive.quota(a.id) };
    quotaCache.set(a.id, cached);
  }
  cached.request.then(
    (q) => {
      bar.max = q.total || 1;
      bar.value = q.used || 0;
      text.textContent = gb(q.used) + ' de ' + gb(q.total) + ' usados';
    },
    (e) => {
      text.textContent = e.message;
      quotaCache.delete(a.id);
    },
  );
  const title = button('', () => (compact ? show('accounts') : accountOptions(a)));
  title.className = 'item';
  title.style.padding = '0';
  title.style.minHeight = '32px';
  title.append(
    cloud(),
    compact ? el('b', { textContent: 'OneDrive' }) : stack('OneDrive', a.email),
    !compact && a.id === accounts()[0]?.id
      ? el('span', { className: 'badge', textContent: 'Principal' })
      : icon('next'),
  );
  const box = card(title, bar, text);
  if (!compact) {
    const n = folders.folders.filter((f) => f.accountId === a.id && f.enabled !== false).length;
    const link = button('', () => accountOptions(a));
    link.className = 'item divider';
    link.append(
      icon('folder'),
      n === 1 ? '1 pasta ativa' : n ? n + ' pastas ativas' : 'Nenhuma pasta ativa',
      icon('next'),
    );
    box.append(link);
  }
  return box;
}
function accountOptions(a) {
  const close = (fn) => () => {
    $('info').close();
    fn();
  };
  const remove = button(
    'Remover conta',
    close(() => {
      if (confirm('Remover esta conta do app?')) {
        journal?.clear({ account: a.id }).catch(() => alert('Não foi possível limpar a fila local.'));
        storage.removeItem('cmsChanges1:' + a.id);
        if (journal) storage.flush('cmsChanges1:' + a.id).catch(failed);
        removeAccount(a.id);
        renderAccounts();
      }
    }),
  );
  remove.disabled = !!current;
  panel(
    a.name || 'OneDrive',
    line('cloud', a.email),
    line('sync', 'Última sincronização: ' + (a.lastSync || 'nunca')),
    line(
      'folder',
      folders.folders
        .filter((f) => f.accountId === a.id)
        .map((f) => f.name)
        .join(', ') || 'Nenhuma pasta',
    ),
    button(
      'Definir como principal',
      close(() => {
        localStorage.cmsPrimary = a.id;
        renderAccounts();
      }),
    ),
    button('Reconectar', close(login)),
    remove,
  );
}
function renderAccounts() {
  const all = accounts();
  $('accounts').replaceChildren(
    ...(all.length
      ? all.map((a) => spaceCard(a, false))
      : [empty('cloud', 'Conecte seu OneDrive', 'Adicione uma conta para começar.')]),
  );
}
function recent() {
  const files = [];
  for (const r of history()) {
    files.push(
      ...r.files
        .slice(-4)
        .reverse()
        .slice(0, 4 - files.length),
    );
    if (files.length === 4) break;
  }
  $('recent').replaceChildren(...files.map((f) => tile(f, () => inspect(f))));
  if (!files.length)
    $('recent').append(
      el('small', {
        textContent: 'As miniaturas aparecerão aqui após o primeiro envio.',
        style: 'grid-column:1/-1',
      }),
    );
}
function home() {
  const a = accounts()[0],
    n = folders.folders.filter((f) => f.enabled !== false).length;
  $('avatar').textContent = (a?.name || 'C')[0];
  recent();
  if (current) {
    draw();
    return;
  }
  const last = history()[0];
  $('status').textContent = !a
    ? 'Comece seu backup'
    : !n
      ? 'Escolha suas pastas'
      : !last
        ? 'Pronto para o backup'
        : last.summary?.split(':')[0] === 'Concluído'
          ? 'Backup finalizado'
          : 'Backup interrompido';
  $('p-title').textContent = !a
    ? 'Conecte o OneDrive'
    : !n
      ? 'Nenhuma pasta ativa'
      : n === 1
        ? '1 pasta ativa'
        : n + ' pastas ativas';
  $('sync').replaceChildren(
    icon('upload'),
    !a ? 'Conectar OneDrive' : !n ? 'Escolher pastas' : 'Fazer backup agora',
  );
  $('quota').replaceChildren(...(a ? [spaceCard(a, true)] : []));
}
let items = null,
  loading = null,
  limit = 90,
  selecting = false;
const selected = new Set();
function invalidate() {
  items = null;
  loading = null;
  selected.clear();
  limit = 90;
}
const catalogKey = (pair) => JSON.stringify([pair.uri, !!pair.includeSubdirectories]);
async function list(pair, cached = false) {
  const folder = catalogKey(pair);
  const { files } = cached
    ? await journal.catalog({ folder })
    : await saf.listFiles({ treeUri: pair.uri, recursive: pair.includeSubdirectories });
  if (!cached && journal)
    await journal
      .catalog({ folder, files })
      .catch(() => log('Não foi possível atualizar o catálogo de ' + pair.name));

  return files.filter(
    (f) => /^(image|video)\//.test(f.mimeType) && folders.shouldProcessEntry(pair, f.relativePath),
  );
}
const isVideo = (f) => f.mimeType?.startsWith('video/') || /\.(mp4|mov|m4v|3gp|mkv|webm|avi)$/i.test(f.name);
async function thumbnailUri(uri, size = 280, version) {
  try {
    const key = version && journal && size <= 280 ? JSON.stringify([uri, version, size]) : null;
    if (key) {
      const saved = await journal.thumbnail({ key }).catch(() => null);
      if (saved?.value) return saved.value;
    }
    const value = 'data:image/jpeg;base64,' + (await saf.preview({ uri, size })).base64;
    if (key && value.length <= 131072) await journal.thumbnail({ key, value }).catch(() => {});
    return value;
  } catch {
    return '';
  }
}
const observer = new IntersectionObserver((entries) => {
  for (const e of entries)
    if (e.isIntersecting) {
      const t = e.target;
      observer.unobserve(t);
      thumbnailUri(t.dataset.uri, 280, t.dataset.version).then((src) => {
        if (src && t.isConnected)
          t.replaceChildren(el('img', { src, alt: '' }), ...(t.dataset.movie ? [icon('play')] : []));
      });
    }
});
function tile(f, click, small = false) {
  const t = button('', click);
  t.className = small ? 'thumb' : 'tile';
  t.ariaLabel = f.name;
  if (f.thumb) t.append(el('img', { src: f.thumb, alt: '' }));
  else if (f.uri) {
    t.dataset.uri = f.uri;
    if (f.lastModified && f.size) t.dataset.version = f.lastModified + '-' + f.size;
    observer.observe(t);
  }
  if (isVideo(f)) {
    t.dataset.movie = 'yes';
    t.append(icon('play'));
  } else if (!f.thumb) t.append(icon('image'));
  return t;
}
function mediaRow(symbol, title, value) {
  return el(
    'div',
    { className: 'mediaRow' },
    symbol,
    el('span', { textContent: title }),
    el('strong', { textContent: value }),
  );
}
function copyCard(f, record, caption) {
  const box = el('section', { className: 'copyCard' });
  function render(r) {
    box.replaceChildren(
      mediaRow(cloud(), 'OneDrive', r.missing ? 'Cópia não encontrada' : formatSize(r.size)),
    );
    if (caption) box.append(el('small', { textContent: caption }));
    const label = savedQuality(r);
    if (label) box.append(mediaRow(icon('settings'), 'Qualidade', label));
    if (r.method)
      box.append(
        mediaRow(icon('upload'), 'Método', r.method === UPLOAD_DELETE ? 'Enviar e excluir' : 'Envio apenas'),
      );
    if (r.mode)
      box.append(mediaRow(icon('clock'), 'Backup', r.mode === 'automatic' ? 'Automático' : 'Manual'));
    const before = f.size ?? f.before;
    if (r.size > 0 && before > r.size && !r.kept && r.id) {
      const pct = (((before - r.size) * 100) / before).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
      box.append(
        el('div', {
          className: 'saving',
          textContent: formatSize(before - r.size) + ' de economia (' + pct + '%)',
        }),
      );
    }
    if (r.status) box.append(el('small', { textContent: r.status }));
  }
  render(record);
  box.render = render;
  return box;
}
async function galleryDetails(f, container) {
  const groups = await Promise.all(
    f.targets.map(async ({ pair, relativePath }) => {
      try {
        return { pair, records: await lookupDetails(pair, { ...f, relativePath }, journal, storage) };
      } catch {
        return { pair, records: [], failed: true };
      }
    }),
  );
  if (!container.isConnected || !$('info').open) return;
  container.replaceChildren();
  const requests = [];
  for (const { pair, records, failed } of groups) {
    const caption =
      groups.length > 1
        ? pair.name + ' · ' + (accounts().find((a) => a.id === pair.accountId)?.email || pair.remote)
        : '';
    if (!records.length) {
      container.append(
        mediaRow(cloud(), 'OneDrive', failed ? 'Histórico indisponível' : 'Sem backup confirmado'),
      );
      if (caption) container.append(el('small', { textContent: caption }));
    }
    for (const r of records) {
      const cached = {
        ...r,
        status: r.kept ? 'Versão existente mantida · histórico local' : 'Última confirmação local',
      };
      const box = copyCard(f, cached, caption);
      container.append(box);
      requests.push(async () => {
        if (!box.isConnected || !$('info').open) return;
        box.render({ ...cached, status: 'Conferindo no OneDrive…' });
        try {
          const item = await drive.itemById(pair.accountId, r.id);
          box.render(checkedCopy(r, item));
        } catch {
          box.render({ ...cached, status: 'Sem conexão com o OneDrive · histórico local' });
        }
      });
    }
  }
  if (requests.length && navigator.onLine && (await allowed())) {
    for (const check of requests) await check();
  }
}
function inspect(f) {
  const photo = el('img', { className: 'mediaPreview', alt: '', hidden: !f.thumb });
  if (f.thumb) photo.src = f.thumb;
  if (f.uri)
    thumbnailUri(f.uri, 960).then((src) => {
      if (src) {
        photo.src = src;
        photo.hidden = false;
      }
    });
  const details = el('div', { className: 'mediaDetails' });
  const copies = el('div', { ariaLive: 'polite' });
  details.append(
    mediaRow(icon('phone'), f.uri ? 'No dispositivo' : 'Antes do envio', formatSize(f.size ?? f.before)),
    copies,
  );
  if (f.lastModified) details.append(el('small', { textContent: 'Modificado em ' + when(f.lastModified) }));
  panel(f.name, photo, details);
  if (f.targets) {
    copies.append(mediaRow(cloud(), 'OneDrive', 'Consultando…'));
    galleryDetails(f, copies).catch(() => {
      copies.textContent = 'Não foi possível consultar o histórico.';
    });
  } else
    copies.append(
      copyCard(f, { ...f.details, size: f.after, id: 'history', status: f.reason || 'Histórico do envio' }),
    );
}
async function gallery() {
  if (!folders.folders.length) {
    $('more').hidden = $('selection').hidden = true;
    $('source').textContent = '';
    $('photos').replaceChildren(
      empty('image', 'Nenhuma pasta configurada', 'Escolha as pastas que deseja ver aqui.'),
      button('Escolher pastas', () => show('folders')),
    );
    return;
  }
  if (items) paintGallery();
  if (loading) return;
  const request = (loading = {}),
    parts = new Map(),
    errors = [];
  if (!items) $('source').textContent = 'Lendo pastas…';
  const publish = () => {
    if (loading !== request) return;
    const grouped = new Map();
    for (const [pair, files] of parts) {
      for (const f of files) {
        if (!grouped.has(f.uri)) grouped.set(f.uri, { ...f, targets: [] });
        grouped.get(f.uri).targets.push({ pair, relativePath: f.relativePath });
      }
    }
    items = [...grouped.values()].sort((a, b) => b.lastModified - a.lastModified);
    $('source').textContent =
      [...parts].map(([p, f]) => p.name + ' (' + f.length + ')').join(' • ') +
      (errors.length ? ' • Falha ao atualizar ' + errors.join(', ') : '');
    if (active === 'photos') paintGallery();
  };
  const pairs = folders.folders.slice();
  if (journal) {
    await Promise.all(
      pairs.map(async (pair) => {
        try {
          const files = await list(pair, true);
          if (files.length) parts.set(pair, files);
        } catch {}
      }),
    );
    if (parts.size) publish();
  }
  for (const pair of pairs) {
    if (loading !== request) return;
    try {
      const fresh = await list(pair),
        old = parts.get(pair);
      if (
        old &&
        old.length === fresh.length &&
        fresh.every((file, i) =>
          ['uri', 'size', 'lastModified', 'relativePath', 'mimeType'].every((k) => file[k] === old[i][k]),
        )
      )
        continue;
      parts.set(pair, fresh);
    } catch {
      errors.push(pair.name);
    }
    publish();
  }
  if (loading === request) loading = null;
}
function paintGallery(append = false) {
  if (!append) observer.disconnect();
  const term = $('query').value.toLocaleLowerCase();
  const filtered = (items || []).filter((f) => f.relativePath.toLocaleLowerCase().includes(term));
  const groups = new Map();
  const date = (n) => new Date(n).toLocaleDateString('pt-BR');
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  for (const f of filtered.slice(0, limit)) {
    const day = f.lastModified ? date(f.lastModified) : 'Sem data';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(f);
  }
  if (!append) $('photos').replaceChildren();
  $('more').hidden = filtered.length <= limit;
  scrollObserver.disconnect();
  if (!$('more').hidden) scrollObserver.observe($('more'));
  $('selection').hidden = !selecting;
  $('selection').textContent =
    selected.size +
    ' selecionados • ' +
    mb((items || []).reduce((s, f) => s + (selected.has(f.uri) ? f.size : 0), 0));
  if (!filtered.length)
    $('photos').append(empty('image', 'Nenhum resultado', 'Confira as pastas e os filtros.'));
  let previous = append ? $('photos').querySelectorAll('.tile').length : 0;
  for (const [day, files] of groups) {
    if (previous >= files.length) {
      previous -= files.length;
      continue;
    }
    // Only the last, partially rendered date group needs a new selection handler.
    const offset = previous;
    previous = 0;
    const group = button('', () => {
      selecting = true;
      const all = files.every((f) => selected.has(f.uri));
      for (const f of files) all ? selected.delete(f.uri) : selected.add(f.uri);
      paintGallery();
    });
    group.ariaLabel = 'Selecionar grupo visível';
    group.append(icon('check'));
    group.style.opacity = files.every((f) => selected.has(f.uri)) ? '1' : '.45';
    const grid = offset ? $('photos').lastElementChild : el('div', { className: 'grid' });
    for (const f of files.slice(offset)) {
      const t = tile(f, () => {
        if (!selecting) return inspect(f);
        selected.has(f.uri) ? selected.delete(f.uri) : selected.add(f.uri);
        paintGallery();
      });
      t.classList.toggle('selected', selected.has(f.uri));
      grid.append(t);
    }
    const header = row(
      el('h2', {
        textContent: day === date(Date.now()) ? 'Hoje' : day === date(yesterday) ? 'Ontem' : day,
      }),
      group,
    );
    if (offset) grid.previousElementSibling.replaceWith(header);
    else $('photos').append(header, grid);
  }
}
const scrollObserver = new IntersectionObserver(
  (entries) => {
    if (active === 'photos' && entries.some((e) => e.isIntersecting) && !$('more').hidden) {
      limit += 90;
      paintGallery(true);
    }
  },
  { root: $('main'), rootMargin: '300px' },
);
$('refresh').onclick = () => {
  invalidate();
  gallery();
};
$('select').onclick = () => {
  selecting = !selecting;
  selected.clear();
  paintGallery();
};
$('search').onclick = () => {
  const q = $('query');
  q.hidden = !q.hidden;
  if (q.hidden) {
    q.value = '';
    paintGallery();
  } else q.focus();
};
$('query').oninput = () => {
  limit = 90;
  paintGallery();
};

const prefs = { ...policyDefaults, ...scheduleDefaults, ...JSON.parse(localStorage.cmsPolicies || '{}') };
function setPrefs(changes) {
  const next = { ...prefs, ...changes };
  try {
    localStorage.cmsPolicies = JSON.stringify(next);
  } catch {
    alert('Não foi possível salvar as configurações.');
    return false;
  }
  Object.assign(prefs, next);
  return true;
}
for (const select of [$('ruleManual'), $('ruleAutomatic')]) {
  for (const [value, label] of Object.entries(rules)) select.add(new Option(label, value));
}
function scheduleFields() {
  $('autoFields').hidden = !$('autoMode').checked;
  $('timeFields').hidden = !$('useWindow').checked;
  $('scheduleHint').textContent = $('bgMode').checked
    ? 'O Android agenda os envios mesmo com o aplicativo fechado. O horário pode variar.'
    : 'A contagem reinicia ao abrir ou voltar ao aplicativo.';
}
for (const id of ['autoMode', 'bgMode', 'useWindow']) $(id).onchange = scheduleFields;
async function saveSchedule(next) {
  const merged = { ...prefs, ...next };
  try {
    const data = policy(merged);
    if (data.auto && data.background) {
      if (!scheduler) throw new Error('O segundo plano requer o aplicativo Android.');
      if (!(await scheduler.alerts()).ok)
        throw new Error('Permita as notificações do CloudMediaSaver para acompanhar o backup.');
      const media = await saf.requestMediaReadPermissions();
      const location = await saf.requestMediaLocationPermission();
      if (!media.granted || (media.selectedAccess && !media.fullAccess) || !location.granted)
        throw new Error('Permita acesso completo às mídias e à localização das mídias.');
    } else if (data.auto && scheduler) await scheduler.alerts();
    if (scheduler && (data.background || prefs.background)) await scheduler.schedule(data);
    if (!setPrefs(next)) {
      if (scheduler) await scheduler.schedule(policy(prefs));
      return false;
    }
    scheduleAutomatic();
    return true;
  } catch (e) {
    alert(e.message);
    return false;
  }
}
$('backupOptions').onclick = () => {
  $('bgMode').checked = prefs.background;
  $('period').value = prefs.minutes;
  $('chargeOnly').checked = prefs.charging;
  $('minBattery').value = prefs.battery;
  $('useWindow').checked = prefs.windowed;
  $('fromTime').value = prefs.from;
  $('untilTime').value = prefs.until;
  $('notifyEnd').checked = prefs.notifyEnd;
  $('scheduleNetwork').value = prefs.network;
  $('autoMode').checked = prefs.auto;
  $('special').value = specialMode(prefs);
  $('motionProfile').value = motionProfile(prefs);
  updateMotionFields();
  $('deleteCompressed').checked = prefs.deleteCompressed === true;
  $('fastMode').checked = prefs.fast;
  $('ruleManual').value = prefs.manual;
  $('ruleAutomatic').value = prefs.automatic;
  scheduleFields();
  $('syncOptions').showModal();
};
for (const [id, preset] of Object.entries(motionProfiles))
  $('motionProfile').add(new Option(preset.label, id));
function updateMotionFields() {
  $('motionSettings').hidden = $('special').value !== 'motion';
  const q = motionProfiles[$('motionProfile').value];
  $('motionHint').textContent =
    'JPEG ' +
    q.jpeg +
    '% • até ' +
    q.height +
    'p • ' +
    q.mbps.toLocaleString('pt-BR') +
    ' Mbps • Áudio original';
}
$('special').onchange = $('motionProfile').onchange = updateMotionFields;
$('saveRules').onclick = async () => {
  const next = {
    background: $('bgMode').checked,
    minutes: Number($('period').value),
    charging: $('chargeOnly').checked,
    battery: Number($('minBattery').value),
    windowed: $('useWindow').checked,
    from: $('fromTime').value,
    until: $('untilTime').value,
    notifyEnd: $('notifyEnd').checked,
    network: $('scheduleNetwork').value,
    manual: $('ruleManual').value,
    automatic: $('ruleAutomatic').value,
    auto: $('autoMode').checked,
    fast: $('fastMode').checked,
    special: $('special').value,
    motionProfile: $('motionProfile').value,
    deleteCompressed: $('deleteCompressed').checked,
  };
  if (
    next.special === 'loss' &&
    specialMode(prefs) !== 'loss' &&
    !confirm(
      'Em pastas com “Enviar e excluir”, o original será apagado após verificar a cópia. Movimento, HDR, profundidade do retrato, metadados e resolução podem ser perdidos definitivamente. Permitir a exclusão?',
    )
  )
    return;
  if (
    next.deleteCompressed &&
    prefs.deleteCompressed !== true &&
    !confirm(
      'Em pastas com “Enviar e excluir”, restará apenas a cópia comprimida das demais fotos e vídeos. Resolução, detalhes, metadados e qualidade de áudio podem ser perdidos definitivamente. Permitir a exclusão?',
    )
  )
    return;
  if (
    ['manual', 'automatic'].some((k) => ['best', 'replace'].includes(next[k]) && next[k] !== prefs[k]) &&
    !confirm('Essas regras podem substituir arquivos no OneDrive sem nova confirmação. Salvar?')
  )
    return;
  if (
    next.auto &&
    (!prefs.auto || (next.background && !prefs.background)) &&
    !confirm(
      'Ativar o backup automático nas pastas ativas? Pastas com “Enviar e excluir” poderão apagar os arquivos do celular após o envio.',
    )
  )
    return;
  $('saveRules').disabled = true;
  try {
    if (await saveSchedule(next)) $('syncOptions').close();
  } finally {
    $('saveRules').disabled = false;
  }
};
$('networkOptions').onclick = () => {
  $('networkMode').value = prefs.network;
  $('networkDlg').showModal();
};
$('saveNetwork').onclick = async () => {
  if (await saveSchedule({ network: $('networkMode').value })) {
    $('networkDlg').close();
    if (current) watchNetwork(controller);
  }
};

let lastNetworkCheck = 0;
async function allowed() {
  try {
    return permitted(prefs.network, (await video.connection()).kind);
  } catch {
    return prefs.network === 'both' && navigator.onLine;
  }
}
let lastReport = 0;
async function watchNetwork(token) {
  const session = current;
  if (!session || session.mirror || token !== controller || cancelled) return;
  const state = scheduler ? await scheduler.status(policy(prefs)).catch(() => null) : null;
  if (current !== session || cancelled) return;
  if (state?.cancelled) {
    $('cancel').click();
    if ($('collision').open) $('collision').close('cancel');
    return;
  }
  if (state && state.paused !== paused) pause(state.paused);
  const allowedNow =
    session.mode === 'automatic'
      ? state
        ? state.eligible
        : !scheduler && insideWindow(prefs) && (await allowed())
      : await allowed();
  if (current === session && !cancelled && background && (state?.networkReady === false || !allowedNow)) {
    session.interrupted = true;
    session.waitingNetwork = state?.networkReady === false || !(await allowed());
    session.retry = true;
    token.abort();
    return;
  }
  if (!allowedNow && current === session && !cancelled) {
    session.retry = true;
    log('Backup interrompido. Confira a rede, o horário e a bateria.');
    $('cancel').click();
    if ($('collision').open) $('collision').close('cancel');
  }
}
let automaticTimer;
async function autoBackup() {
  if (
    background ||
    !prefs.auto ||
    prefs.background ||
    current ||
    document.hidden ||
    document.querySelector('dialog[open]')
  )
    return;
  const pairs = enabledPairs(folders.folders, listAccounts());
  const ok = scheduler
    ? (await scheduler.status(policy(prefs))).eligible
    : insideWindow(prefs) && (await allowed());
  if (pairs.length && ok && !current && !document.hidden && prefs.auto && !prefs.background)
    await run(pairs, 'automatic');
}
function scheduleAutomatic() {
  clearTimeout(automaticTimer);
  if (background || document.hidden || !prefs.auto || prefs.background) return;
  automaticTimer = setTimeout(async () => {
    try {
      await autoBackup();
    } finally {
      scheduleAutomatic();
    }
  }, prefs.minutes * 60000);
}

function removePair(pair) {
  if (
    current ||
    !confirm('Remover “' + pair.name + '” do backup? Os arquivos do celular e do OneDrive serão mantidos.')
  )
    return;
  folders.remove(pair.id);
  invalidate();
  if ($('editor').open) $('editor').close();
  renderFolders();
}

function renderFolders() {
  const all = folders.folders;
  const covers = new Map();
  for (const r of history())
    for (const f of r.files) if (f.thumb && !covers.has(f.pairId)) covers.set(f.pairId, f);
  $('folders').replaceChildren(
    ...all.map((pair) => {
      const toggle = el('input', {
        type: 'checkbox',
        className: 'switch',
        checked: pair.enabled !== false,
        ariaLabel: 'Ativar ' + pair.name,
        disabled: !!current,
      });
      toggle.onchange = () => {
        folders.save({ ...pair, enabled: toggle.checked });
        renderFolders();
      };
      const title = button(pair.name, () => edit(pair));
      title.className = 'folderTitle';
      title.disabled = !!current;
      const trash = button('', () => removePair(pair));
      trash.className = 'trash';
      trash.disabled = !!current;
      trash.ariaLabel = 'Remover ' + pair.name + ' do backup';
      trash.append(icon('trash'));
      const configure = button('', () => edit(pair));
      configure.disabled = !!current;
      cardAction(
        configure,
        'settings',
        toggle.checked ? folderQuality(quality(pair), prefs) : 'Backup desativado',
      );
      const now = button('Sincronizar', () => run([pair]));
      now.disabled = !!current || !toggle.checked;
      now.prepend(icon('sync'));
      const thumb = button('', () => edit(pair));
      thumb.className = 'thumb';
      thumb.ariaLabel = 'Configurar ' + pair.name;
      thumb.disabled = !!current;
      thumb.append(icon('folder'));
      const box = card(
        el(
          'div',
          { className: 'line' },
          thumb,
          el(
            'div',
            { className: 'grow' },
            row(title, toggle),
            el('small', { className: 'line' }, cloud(), pair.remote),
          ),
        ),
        configure,
        row(
          el('small', { textContent: pair.method === UPLOAD_DELETE ? 'Enviar e excluir' : 'Envio apenas' }),
          now,
          trash,
        ),
      );
      box.classList.add('folder');
      const last = covers.get(pair.id);
      if (last) thumb.replaceChildren(el('img', { src: last.thumb, alt: '' }));
      else if (!current)
        list(pair)
          .then(async (files) => {
            if (!files.length || !box.isConnected) return;
            const src = await thumbnailUri(files[0].uri);
            if (src) thumb.replaceChildren(el('img', { src, alt: '' }));
          })
          .catch(() => {});
      return box;
    }),
  );
  if (!all.length)
    $('folders').append(
      empty('folder', 'Adicione sua primeira pasta', 'Escolha uma pasta do celular e o destino no OneDrive.'),
    );
  $('add').disabled = !!current;
}
let q, field, forFolder;
function config(folder) {
  forFolder = folder;
  q = folder ? quality(draft) : normalizeQuality(defaults());
  $('audioKbps').value = q.audioKbps || 0;
  $('videoHeight').value = q.videoHeight || 1080;
  $('videoMbps').value = q.videoMbps || 12;
  field = 'photo';
  $('scope').textContent = folder
    ? 'Para novos envios desta pasta'
    : 'Ao salvar, escolha em quais pastas aplicar.';
  $('mp').value = q.mp || 16;
  $('jpeg').value = q.jpeg || 85;
  renderOptions();
  $('qualityDlg').showModal();
}
function renderOptions() {
  const photos = field === 'photo';
  $('qPhoto').classList.toggle('primary', photos);
  $('qVideo').classList.toggle('primary', !photos);
  $('customVideo').hidden = photos || q.video !== 'custom';
  $('audioOptions').hidden = $('customVideo').hidden;
  $('videoHint').hidden = photos || q.video === 'original';
  $('custom').hidden = !photos || q.photo !== 'custom';
  $('options').replaceChildren(
    ...Object.entries(photos ? profiles : videoOptions).map(([id, [name, hint]]) => {
      const radio = el('input', { type: 'radio', name: 'choice', value: id, checked: q[field] === id });
      radio.onchange = () => {
        q[field] = id;
        renderOptions();
      };
      return el('label', { className: 'item' }, stack(name, hint), radio);
    }),
  );
  $('other').replaceChildren(
    icon(photos ? 'video' : 'image'),
    photos ? 'Vídeos' : 'Fotos',
    el('small', { textContent: photos ? videoOptions[q.video][0] : profiles[q.photo][0] }),
    icon('next'),
  );
}
$('qPhoto').onclick = () => {
  field = 'photo';
  renderOptions();
};
$('qVideo').onclick = () => {
  field = 'video';
  renderOptions();
};
$('other').onclick = () => (field === 'photo' ? $('qVideo').click() : $('qPhoto').click());
$('settings').onclick = $('quality').onclick = () => config(false);
$('editQuality').onclick = () => config(true);
$('apply').onclick = () => {
  if (q.photo === 'custom') {
    for (const id of ['mp', 'jpeg']) {
      $(id).required = true;
      if (!$(id).checkValidity()) {
        $('qPhoto').click();
        $(id).reportValidity();
        return;
      }
      q[id] = Number($(id).value);
    }
  }
  if (q.video === 'custom') {
    if (!$('videoMbps').checkValidity()) {
      $('qVideo').click();
      $('videoMbps').reportValidity();
      return;
    }
    q.audioKbps = Number($('audioKbps').value);
    q.videoHeight = Number($('videoHeight').value);
    q.videoMbps = Number($('videoMbps').value);
  }
  if (forFolder) {
    draft.quality = q;
    showQuality(q);
    $('qualityDlg').close();
    return;
  }
  $('chosen').textContent = qualityLabel(q);
  $('existingHint').textContent = current
    ? 'Aguarde o término do backup.'
    : 'Atualiza os perfis de fotos e vídeos. Não inicia o backup.';
  $('everyFolder').disabled = !!current;
  $('applyScope').showModal();
};
function cardAction(control, symbol, text) {
  control.className = 'divider item';
  control.replaceChildren(icon(symbol), el('span', { textContent: text }), icon('next'));
}
function showQuality(profile) {
  const text = folderQuality(profile, prefs);
  cardAction($('editQuality'), 'settings', text);
  $('editQuality').ariaLabel = 'Alterar qualidade. ' + text;
}
function showLocal(name) {
  cardAction($('local'), 'folder', name || 'Escolher pasta do celular');
}
function saveScope(all) {
  if (all && current) return;
  const old = localStorage.getItem('cmsDefaults');
  try {
    localStorage.setItem('cmsDefaults', JSON.stringify(q));
    if (all) folders.setQuality(q);
  } catch {
    if (old === null) localStorage.removeItem('cmsDefaults');
    else localStorage.setItem('cmsDefaults', old);
    alert('Não foi possível salvar a qualidade. Confira o espaço disponível.');
    return;
  }
  $('applyScope').close();
  $('qualityDlg').close();
  if (active === 'folders') renderFolders();
}
$('newOnly').onclick = () => saveScope(false);
$('everyFolder').onclick = () => saveScope(true);
function askConflict(path, remote) {
  const dialog = $('collision');
  const checkbox = $('applyAll');
  checkbox.checked = false;
  $('remoteName').textContent = path;
  $('replaceRemote').disabled = !remote.eTag;
  dialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    dialog.onclose = () => {
      const applyAll = checkbox.checked;
      checkbox.checked = false;
      resolve({ action: dialog.returnValue, applyAll });
    };
    $('retain').onclick = () => dialog.close('keep');
    $('duplicate').onclick = () => dialog.close('copy');
    $('replaceRemote').onclick = () => {
      const question = checkbox.checked
        ? 'Substituir este arquivo e todos os próximos conflitos deste backup no OneDrive? As versões anteriores serão sobrescritas em todas as pastas e contas deste backup, sem nova confirmação.'
        : 'Substituir ' + path + ' no OneDrive? A versão anterior será sobrescrita.';
      if (confirm(question)) dialog.close('replace');
    };
    dialog.showModal();
  });
}
let draft;
function edit(pair) {
  draft = { ...pair };
  showQuality(quality(pair));
  $('delete').hidden = !pair.uri;
  $('account').replaceChildren(...accounts().map((a) => el('option', { value: a.id, textContent: a.email })));
  for (const key of ['name', 'remote', 'filter', 'method']) $(key).value = draft[key] ?? '';
  if (draft.accountId) $('account').value = draft.accountId;
  for (const key of ['includeSubdirectories', 'skipHidden']) $(key).checked = draft[key];
  showLocal(draft.localName);
  $('editor').showModal();
}
$('add').onclick = () =>
  !accounts().length
    ? show('accounts')
    : edit({
        id: crypto.randomUUID(),
        name: '',
        remote: '',
        filter: '',
        method: 'upload',
        enabled: true,
        includeSubdirectories: false,
        skipHidden: true,
        quality: defaults(),
      });
$('local').onclick = async () => {
  try {
    const picked = await saf.pickDirectory();
    if (!picked?.uri) return;
    Object.assign(draft, { uri: picked.uri, localName: picked.name });
    showLocal(picked.name);
    $('name').value ||= picked.name;
    $('remote').value ||= `CloudMediaSaver/${picked.name}`;
  } catch (error) {
    alert(error.message);
  }
};
$('save').onclick = () => {
  for (const key of ['name', 'filter', 'method']) draft[key] = $(key).value.trim();
  draft.remote = $('remote')
    .value.split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '..' && p !== '.')
    .join('/');
  draft.accountId = $('account').value;
  for (const key of ['includeSubdirectories', 'skipHidden']) draft[key] = $(key).checked;
  if (!draft.uri || !draft.name || !draft.remote || !draft.accountId)
    return alert('Informe conta, pasta local, nome e pasta no OneDrive.');
  if (
    draft.method === UPLOAD_DELETE &&
    !confirm(
      'Após verificar o hash no OneDrive, os originais poderão ser apagados do celular conforme as opções de proteção. Continuar?',
    )
  )
    return;
  folders.save(draft);
  invalidate();
  $('editor').close();
  renderFolders();
};
$('close').onclick = () => $('editor').close();
$('delete').onclick = () => removePair(draft);
const connected = (ok) => {
  if (ok) show('accounts');
};
const failed = (error) => alert(error.message);
const redirect = (url) => ready.then(() => drive.handleRedirect(url)).then(connected, failed);
if (!background) App.addListener('appUrlOpen', (event) => redirect(event.url)).catch(() => {});
// Se o Android fechou o app durante o login, o retorno chega na abertura.
if (!background)
  App.getLaunchUrl()
    .then((launch) => launch?.url && redirect(launch.url))
    .catch(() => {});

function login() {
  if (!CLIENT_ID) return alert('APK gerado sem o ID do aplicativo Microsoft.');
  drive.authenticate(CLIENT_ID).catch(failed);
}
$('login').onclick = login;
video.addListener('progress', (e) => step({ stage: `Comprimindo vídeo: ${e.percent}%` })).catch(() => {});
function identicalPayloadProof(item, session) {
  // This proof recovers the upload only. A separate fresh hash is mandatory before deletion.
  const hashes = item.file?.hashes;
  if (hashes?.sha256Hash) return hashes.sha256Hash.toLowerCase() === session.fingerprint;
  if (hashes?.sha1Hash) return hashes.sha1Hash.toLowerCase() === session.sha1;
  return !!session.fingerprint;
}
function backupKey(pair, info, profile) {
  const key = stamp(pair, info, profile);
  if (info.mimeType === 'image/jpeg' && profile.photo !== 'original' && specialMode(prefs) === 'motion')
    return key + '|motion-' + motionProfile(prefs);
  // Prior JPEG receipts do not establish that auxiliary content survived.
  return info.mimeType === 'image/jpeg' && profile.photo !== 'original'
    ? key + '|protected-' + (specialMode(prefs) === 'original' ? 'original' : 'compress')
    : key;
}
async function settle(pair, info, signature, record, entry) {
  if (!record.pendingDelete) return;
  const finish = () =>
    journal.finish({ account: pair.accountId, key: signature, receipt: JSON.stringify(record) });
  const result = await removeVerified(record, info, {
    lookup: (id) => drive.itemById(pair.accountId, id),
    checkpoint,
    settings: () => {
      const manager = new FolderManager(),
        fresh = manager.folders.find((f) => f.id === pair.id);
      const valid =
        fresh &&
        fresh.uri === pair.uri &&
        manager.shouldProcessEntry(fresh, info.relativePath) &&
        variant(quality(fresh), info.mimeType) === variant(quality(pair), info.mimeType);
      return { pair: valid ? fresh : null, prefs: JSON.parse(localStorage.cmsPolicies || '{}') };
    },
    remove: (args) => saf.deleteUri(args),
  });
  if (result === 'deleted') total.deleted++;
  entry.reason +=
    ' • ' +
    {
      deleted: 'Original excluído após verificar o hash',
      unverified: 'Original mantido • hash ausente ou divergente',
      stale: 'Original mantido • cópia remota ausente ou alterada',
      changed: 'Original mantido • dados locais não conferem',
      blocked: 'Original mantido • configuração atual',
    }[result];
  if (result !== 'unverified') {
    delete record.pendingDelete;
    await finish();
  }
  if (result === 'deleted' && current.files.length % 25 === 0) await persist();
}
async function syncFile(pair, info, dedup, resolveConflict, index, rule, job) {
  const profile = quality(pair);
  await checkpoint();
  const signature = backupKey(pair, info, profile);
  const cacheable = info.size > 0 && info.lastModified > 0;
  if (job.retryFile) {
    const issue =
      signature !== job.signature ? 'O arquivo ou a configuração da pasta mudou durante a leitura.' :
      specialMode(prefs) !== 'motion' ? 'A preservação de movimento foi desativada.' :
      job.upload && job.upload.retryStart !== current.retryStart ? 'Existe outra sessão de envio pendente.' :
      retrySourceIssue(job.retryFile, job.record, info, { ...profile, motion: motionProfile(prefs) });
    if (issue) {
      log(info.relativePath + ' • ' + issue + ' Nenhuma substituição.');
      return;
    }
  }
  if (job.record?.pendingDelete) {
    const record = job.record;
    const entry = {
      name: info.relativePath,
      before: info.size,
      after: record.size,
      details: record,
      pairId: pair.id,
      reason: 'Revisão da exclusão pendente',
    };
    current.files.push(entry);
    await settle(pair, info, signature, record, entry);
    return total.skipped++;
  }
  if (!job.retryFile && cacheable && index.matches(signature, rule) && !job.upload) return total.skipped++;
  const isVideo = info.mimeType.startsWith('video/');
  let transfer = cacheable ? job.upload : null;
  let retainTemp = !!transfer?.temp;
  const persistTransfer = async (value) => {
    if (!journal || !cacheable) return;
    await journal.saveTransfer({
      account: pair.accountId,
      key: signature,
      upload: value ? JSON.stringify(value) : null,
    });
    transfer = value;
    retainTemp = !!value?.temp;
  };
  let path = `${pair.remote}/${info.relativePath}`,
    small = null,
    blob,
    file;
  const mp4 = path.replace(/\.[^./]+$/, '') + '.mp4';
  const entry = isVideo ? { name: `${info.uri}|${info.lastModified}`, size: info.size } : null;
  let key = entry,
    bytes,
    special = false;
  const tilePreview = el('div', { className: 'thumb' }, icon(isVideo ? 'video' : 'image'));
  $('preview').replaceChildren(tilePreview);
  const thumb = (background ? Promise.resolve('') : thumbnailUri(info.uri, 144)).then((src) => {
    if (src) tilePreview.replaceChildren(el('img', { src, alt: '' }));
    return src;
  });
  step({ started: null, bytes: 0, expected: 0, name: info.name, stage: 'Lendo o arquivo' });
  if (!isVideo) {
    file = await readSafFile(info.uri, {
      name: info.name,
      size: info.size,
      type: info.mimeType,
      lastModified: info.lastModified,
    });
    if (info.lastModified > 0 && file.lastModified !== info.lastModified)
      throw new Error('Arquivo alterado durante a leitura. Original mantido.');
    bytes = new Uint8Array(await file.arrayBuffer());
    special = file.type !== 'image/jpeg' || specialPhoto(bytes);
    key = { name: file.name, size: file.size, hash: await DedupStore.computeHash(bytes) };
  }
  await checkpoint();
  step({ stage: 'Conferindo no OneDrive' });
  key.providerId = JSON.stringify([dedup.providerId, info.relativePath, variant(profile, info.mimeType)]);
  if (!isVideo && special && specialMode(prefs) === 'original')
    key.providerId = JSON.stringify([dedup.providerId, info.relativePath, 'original']);
  const preserveMotion =
    !isVideo && special && profile.photo !== 'original' && specialMode(prefs) === 'motion';
  if (preserveMotion) {
    profile.motion = motionProfile(prefs);
    key.providerId = JSON.stringify([dedup.providerId, info.relativePath, 'motion-' + profile.motion]);
  }
  const identity = isVideo ? (cacheable ? JSON.stringify([entry.name, entry.size]) : null) : key.hash;
  if (job.retryFile && (!preserveMotion || identity !== job.retryFile.details.sent256)) {
    log(info.relativePath + ' • Conteúdo local alterado. Nenhuma substituição.');
    return;
  }
  const local = { identity, profile, mime: info.mimeType };
  const remember = (id, tag, extra = {}) => {
    if (cacheable) index.remember(signature, { id, tag, ...local, ...extra });
  };
  async function confirmItem(item, kept, extra = {}) {
    const details = { ...local, ...extra, ...receipt(item, kept), checkedAt: Date.now() };
    job.confirmed = details;
    if (cacheable) {
      remember(item.id, item.eTag, details);
      if (!journal && index.ready && index.save() === false) log('Índice incremental indisponível.');
    }
    if (!kept && item.eTag && (cacheable || !isVideo) && !dedup.markSaved(key, item.id, item.eTag))
      log('O índice de envios não pôde ser salvo.');
    if (journal)
      await journal.finish({
        account: pair.accountId,
        key: signature,
        receipt: JSON.stringify(details),
      });
    retainTemp = false;
    if (transfer?.temp?.uri && transfer.temp.uri !== small?.uri)
      await video.remove({ uri: transfer.temp.uri }).catch(() => {});
    transfer = null;
    return details;
  }
  const sentId = dedup.remoteId(key);
  const saved = cacheable ? job.record : null;
  const known = saved?.id ? saved : { id: sentId, tag: dedup.tag(key) };
  if (!job.retryFile && !transfer?.session && known.id && (cacheable || !isVideo)) {
    const item = await drive.itemById(pair.accountId, known.id);
    await checkpoint();
    if (hasProof(known, item, rule)) {
      const prior = saved?.profile ? saved : index.rows.get(signature);
      current.matched++;
      await confirmItem(item, known.kept, {
        special: prior?.special,
        sent256: prior?.sent256,
        sent1: prior?.sent1,
        motionOutcome: prior?.motionOutcome,
        motionRetryable: prior?.motionRetryable,
        unknown: !prior || prior.unknown,
        original: prior?.original,
        profile: prior?.profile || profile,
        method: prior?.method,
        mode: prior?.mode,
      });
      return total.skipped++;
    }
  }
  if (transfer?.session?.completed) {
    const previous = transfer.session.completed;
    const item = await drive.itemById(pair.accountId, previous.id);
    if (
      item &&
      item.size === previous.size &&
      previous.eTag &&
      item.eTag === previous.eTag &&
      identicalPayloadProof(item, transfer.session)
    ) {
      const { session, details } = transfer;
      const record = await confirmItem(item, undefined, {
        ...details,
        sent256: session.fingerprint,
        sent1: session.sha1,
      });
      const entry = {
        name: info.relativePath,
        before: info.size,
        after: item.size,
        details,
        pairId: pair.id,
        uploaded: true,
        reason:
          (details.motionReason ? details.motionReason + ' • ' : '') +
          'Envio recuperado • ' +
          (record.pendingDelete ? 'exclusão pendente' : 'original mantido'),
      };
      current.files.push(entry);
      await settle(pair, info, signature, record, entry);
      return total.skipped++;
    }
  }
  // A legacy or untracked collision in automatic mode should not start the encoder.
  let preflight, earlyAction;
  if (
    isVideo &&
    current.mode === 'automatic' &&
    !transfer?.session &&
    ['ask', 'keep'].includes(rule) &&
    (path === mp4 || !videoLimits(profile))
  ) {
    preflight = await drive.findUploaded(pair.accountId, path);
    await checkpoint();
    if (preflight) {
      earlyAction =
        rule === 'keep'
          ? 'keep'
          : await resolveConflict(
              path +
                ' • Na nuvem: ' +
                mb(preflight.size) +
                ' • Original no celular: ' +
                mb(info.size) +
                ' • Vídeo ainda não comprimido.',
              preflight,
            );
      if (earlyAction === 'defer') return;
      if (earlyAction === 'cancel') {
        $('cancel').click();
        return;
      }
      if (earlyAction === 'keep') {
        await confirmItem(preflight, rule);
        return total.skipped++;
      }
    }
  }
  let reason = 'Original solicitado',
    replace = null;
  try {
    if (isVideo) {
      const target = videoLimits(profile);
      const original = source(info.uri, info.size);
      blob = original;
      if (target) {
        step({ stage: transfer?.temp ? 'Reutilizando vídeo comprimido' : 'Comprimindo vídeo' });
        try {
          small = transfer?.temp || (await video.compress({ uri: info.uri, ...target }));
          await checkpoint();
          reason = small.skipped
            ? 'Original mantido • dentro dos limites do perfil'
            : 'Original mantido • sem economia de espaço';
          if (small.uri && small.size > 0 && small.size < info.size) {
            step({ stage: 'Restaurando datas e verificando metadados' });
            const alignment = target.audioKbps
              ? await video.audioDelay({ uri: info.uri, converted: small.uri })
              : undefined;
            const fixed = await restoreVideoDates(
              original,
              source(small.uri, small.size),
              checkpoint,
              alignment,
            );
            if (fixed.size < info.size) {
              blob = fixed;
              path = mp4;
              reason = videoLabel(profile) + ' • Datas MP4 verificadas';
            }
          }
        } catch (error) {
          if (cancelled) return;
          if (transfer?.temp) {
            await persistTransfer(null);
            throw new Error('Cópia temporária inválida. Nova conversão necessária.');
          }
          reason = 'Original mantido por falha na conversão';
          log(info.relativePath + ' • Enviando original. ' + error.message);
        }
      }
    } else {
      if (profile.photo === 'original' || (special && specialMode(prefs) === 'original')) blob = file;
      else if (preserveMotion && file.type === 'image/jpeg') {
        step({ stage: 'Comprimindo foto em movimento • ' + motionProfiles[profile.motion].label });
        const result = await compressMotion(file, bytes, info.uri, profile.motion, video, source, checkpoint);
        ({ blob, reason } = result);
        local.motionOutcome = result.outcome;
        local.motionRetryable = !!result.retryable;
        local.motionReason = reason;
      } else if (file.type !== 'image/jpeg') {
        blob = file;
        reason = 'Original mantido • formato sem recompressão';
      } else {
        blob = await compressPhoto(file, {
          ...limits(profile),
          bytes,
          allowSpecial: specialMode(prefs) !== 'original',
        });
        reason =
          blob === file
            ? 'Original mantido • sem economia de espaço'
            : 'JPEG • ' + limits(profile).jpeg + '%';
      }
    }
    await checkpoint();
    local.original = isVideo
      ? path === pair.remote + '/' + info.relativePath && blob.size === info.size
      : blob === file;
    if (job.retryFile) {
      step({ stage: 'Confirmando a cópia no OneDrive' });
      // Keep the local result even if the lookup or conditional upload fails.
      job.retryResult = info.relativePath + ' • ' + reason + ' • Original ' + mb(file.size) +
        (local.original ? ' • Sem cópia menor' : ' • Comprimida localmente ' + mb(blob.size));
    }
    let remote = await drive.findUploaded(pair.accountId, path);
    await checkpoint();
    if (job.retryFile) {
      const previous = job.record;
      const byId = await drive.itemById(pair.accountId, previous.id);
      await checkpoint();
      const checkSha1 = byId?.file?.hashes?.sha1Hash || remote?.file?.hashes?.sha1Hash;
      const proof = checkSha1 ? { ...previous, sent1: originalSha1(bytes) } : previous;
      const decision = retryDecision(proof, remote, identity, byId);
      if (!decision.ok) {
        log(job.retryResult + ' • ' + decision.reason + ' Nenhuma substituição.');
        return;
      }
      remote = decision.item;
      if (decision.reason) reason += ' • ' + decision.reason;
      if (local.original || local.motionOutcome !== 'motion' || blob.size >= file.size) {
        current.files.push({
          ...job.retryFile,
          uploaded: false,
          reason: 'Nova tentativa • ' + reason + ' • Original mantido no OneDrive e no celular',
          details: { ...job.retryFile.details, ...local },
        });
        if (transfer) await persistTransfer(null);
        return total.skipped++;
      }
      replace = remote;
    }
    const continuing =
      transfer?.session?.uploadUrl &&
      transfer.path === path &&
      transfer.session.size === blob.size &&
      sameTarget(transfer.target, remote) &&
      (!remote || (transfer.rule === rule && transfer.mode === current.mode));
    if (continuing && transfer.replace) replace = remote;
    if (!job.retryFile && remote && !continuing) {
      if (await identical(blob, remote, checkpoint)) {
        current.matched++;
        await confirmItem(remote);
        return total.skipped++;
      }
      await checkpoint();
      const previous = index.byId.get(remote.id);
      let action =
        earlyAction && preflight.id === remote.id && preflight.eTag && preflight.eTag === remote.eTag
          ? earlyAction
          : decide(rule, remote, local, previous?.unknown || previous?.kept ? null : previous);
      if (action === 'ask')
        action = await resolveConflict(
          path + ' • Na nuvem: ' + mb(remote.size) + ' • Novo envio: ' + mb(blob.size),
          remote,
        );
      if (action === 'defer') return;
      if (action === 'cancel') {
        $('cancel').click();
        return;
      }
      if (action === 'keep') {
        await confirmItem(remote, rule);
        log(path + ' • Versão existente mantida por escolha do usuário.');
        return total.skipped++;
      }
      if (action === 'replace') replace = remote;
    }
    await checkpoint();
    step({
      expected: blob.size,
      base: 0,
      stage: isVideo ? 'Enviando vídeo' : 'Enviando foto',
      started: Math.max(0.001, (Date.now() - current.start - pausedMs) / 1000),
    });
    const digest = uploadDigest();
    const details = {
      profile,
      mime: info.mimeType,
      original: local.original,
      method: pair.method || 'upload',
      mode: current.mode,
    };
    details.special = special;
    if (preserveMotion) {
      details.motionOutcome = local.motionOutcome;
      details.motionRetryable = local.motionRetryable;
      details.motionReason = reason;
    }
    if (journal && cacheable) details.pendingDelete = deletionPlan(pair, info, details, prefs);
    const context = {
      retryStart: current.retryStart,
      details,
      rule,
      mode: current.mode,
      path,
      target: remote ? { id: remote.id, eTag: remote.eTag } : null,
      replace: !!replace,
      temp: !local.original && small?.uri ? { uri: small.uri, size: small.size } : null,
    };
    const item = await drive.uploadFile(pair.accountId, blob, path, info.lastModified, {
      signal: controller.signal,
      replace,
      checkpoint: async () => {
        await watchNetwork(controller);
        await checkpoint();
      },
      digest,
      session: continuing ? transfer.session : undefined,
      save: (session) => persistTransfer(session ? { ...context, session } : null),
      onResume: (offset) => {
        const text = offset ? 'Retomando envio em ' + mb(offset) : 'Enviando desde o início';
        step({ bytes: offset, base: offset, stage: text });
        if (offset) {
          current.restoredBytes = (current.restoredBytes || 0) + offset;
          log(info.relativePath + ' • ' + text);
        }
      },
      onBytes: (bytes) => step({ bytes }),
    });
    if (!item.id || item.size !== blob.size) throw new Error('Envio não confirmado pelo OneDrive');
    if (replace) dedup.forgetRemote(replace.id);
    const confirmed = item.eTag && item.file?.hashes ? item : await drive.itemById(pair.accountId, item.id);
    if (!confirmed || confirmed.size !== blob.size || (item.eTag && confirmed.eTag !== item.eTag))
      throw new Error('A versão enviada não pôde ser confirmada. Original mantido.');
    const hashes = confirmed.file?.hashes;
    details.sent256 = digest.snapshot();
    details.sent1 = digest.snapshotSha1();
    const verify = digest.check(hashes);
    if (verify !== null) {
      step({ stage: 'Conferindo integridade do envio' });
      if (!verify) throw new Error('Conteúdo divergente no OneDrive. Original mantido.');
    }
    if (verify) current.checked++;
    else current.sizeOnly++;
    const record = await confirmItem(confirmed, undefined, details);
    total.sent++;
    current.files.push({
      uploaded: true,
      name: info.relativePath,
      before: info.size,
      after: blob.size,
      details,
      reason:
        (special ? 'Foto especial ou incerta • ' : '') +
        reason +
        (record.pendingDelete ? ' • Exclusão solicitada' : ' • Original mantido no celular'),
      pairId: pair.id,
      thumb: current.files.length < 200 ? await thumb : '',
    });
    try {
      localStorage.setItem(SAVED, String((Number(localStorage.getItem(SAVED)) || 0) + info.size - blob.size));
    } catch {
      log('Sem espaço para atualizar a economia acumulada.');
    }
    if (current.files.length === 1 || (!record.pendingDelete && current.files.length % 25 === 0))
      await persist();
    if (!background && active === 'home') {
      if (current.files.length === 1) $('recent').replaceChildren();
      const latest = current.files.at(-1);
      $('recent').prepend(tile(latest, () => inspect(latest)));
      if ($('recent').childElementCount > 4) $('recent').lastChild.remove();
    }
    await checkpoint();
    if (!cancelled) await settle(pair, info, signature, record, current.files.at(-1));
  } finally {
    if (small?.uri && !retainTemp) await video.remove({ uri: small.uri });
  }
}

$('sync').onclick = () =>
  !accounts().length
    ? login()
    : !folders.folders.some((f) => f.enabled !== false)
      ? show('folders')
      : run(folders.folders.filter((f) => f.enabled !== false));

let launching = false;
async function launchManual(pairs, retryStart) {
  if (launching || current) return;
  launching = true;
  $('sync').disabled = true;
  try {
    if (!(await scheduler.alerts()).ok)
      throw new Error('Ative as notificações para acompanhar o backup manual em segundo plano.');
    const media = await saf.requestMediaReadPermissions();
    const location = await saf.requestMediaLocationPermission();
    if (!media.granted || (media.selectedAccess && !media.fullAccess) || !location.granted)
      throw new Error('Permita acesso às mídias e à localização das mídias.');
    const ids = pairs.map((p) => p.id);
    const result = await scheduler.manual({
      network: prefs.network,
      notifyEnd: prefs.notifyEnd,
      pairIds: ids,
      retryStart,
    });
    if (!result.ok) throw new Error('Já existe um backup. Aguarde ou retome a execução pendente.');
    show('home');
    await monitor();
  } catch (error) {
    alert(error.message);
  } finally {
    launching = false;
    $('sync').disabled = false;
  }
}
async function run(pairs, mode = 'manual', batchId, previousProgress, retryStart) {
  if (current) return;
  if (!pairs.length) return log('Adicione ou ative um par de pastas.');
  if (mode === 'manual' && scheduler && !background) return launchManual(pairs);
  const retryTargets = retryStart ? retryFiles(history().find((r) => r.start === retryStart)) : null;
  const rule = prefs[mode],
    fast = prefs.fast;
  const indexes = new Map(),
    deltas = new Map();
  const batch = background && batchId ? await openBatch((args) => rpc('batch', args), mode, batchId) : null;
  const resolveConflict =
    background && mode === 'automatic'
      ? async () => {
          current.conflicts++;
          return 'defer';
        }
      : createConflictPolicy(
          background
            ? async (path, remote) => {
                step({ stage: 'Toque na notificação para decidir sobre o arquivo' });
                const answer = await rpc('ask', { path, eTag: remote.eTag || '' });
                await checkpoint();
                return answer;
              }
            : askConflict,
        );
  current = {
    mode,
    conflicts: 0,
    retryStart,
    locked: false,
    checked: 0,
    sizeOnly: 0,
    matched: 0,
    resumed: 0,
    start: Date.now(),
    end: null,
    summary: '',
    files: [],
    notes: [],
  };
  if (scheduler && !background) {
    try {
      if (!(await scheduler.start()).ok) {
        current = null;
        alert('Já há um backup em andamento.');
        return;
      }
    } catch (e) {
      current = null;
      alert('Não foi possível iniciar o backup. ' + e.message);
      return;
    }
  }
  total = { sent: 0, skipped: 0, errors: 0, deleted: 0 };
  current.locked = true;
  lastReport = 0;
  $('log').replaceChildren();
  $('sync').disabled = true;
  await persist();
  controller = new AbortController();
  pausedMs = 0;
  cancelled = false;
  $('pause').disabled = false;
  $('pause').replaceChildren(icon('pause'), 'Pausar');
  $('preview').replaceChildren();
  if (!background) show('home');
  progress = { preparing: true, done: 0, count: 0, start: Date.now(), name: '', stage: 'Lendo as pastas' };
  $('progress-card').hidden = false;
  draw();
  const timer = setInterval(draw, 1000);
  const networkTimer = setInterval(() => watchNetwork(controller), 1500);
  cancelled = false;
  try {
    if (!(await allowed())) {
      current.retry = true;
      current.waitingNetwork = background;
      current.summary = 'Rede não permitida ou indisponível. Confira Menu → Rede para backup.';
      log(current.summary);
      return;
    }
    const media = await saf.requestMediaReadPermissions().catch(() => null);
    const location = await saf.requestMediaLocationPermission().catch(() => null);
    if (!media?.granted || (media.selectedAccess && !media.fullAccess) || !location?.granted) {
      current.summary = 'Verifique as permissões de mídia no aplicativo.';
      current.attention = true;
      log(
        'Permita o acesso a todas as fotos e vídeos e à localização das mídias nas configurações do app. Nada foi enviado.',
      );
      return;
    }
    if (!background) await setKeepScreenOn(true);
    const candidates = [],
      read = [];
    for (const pair of pairs) {
      if (cancelled) break;
      if (!indexes.has(pair.accountId)) {
        const index = new Changes(pair.accountId, storage);
        indexes.set(pair.accountId, index);
        if (fast) {
          step({ stage: 'Conferindo alterações no OneDrive' });
          try {
            await index.refresh(async (cursor) => {
              const key = 'cursor:' + pair.accountId;
              const anchor = cursor || batch?.saved.get(key)?.cursor;
              const delta = await drive.changes(pair.accountId, anchor, checkpoint, controller.signal);
              if (anchor) deltas.set(pair.accountId, delta.changes);
              if (batch && !batch.saved.has(key) && delta.cursor)
                await batch.save(key, { cursor: delta.cursor });
              return delta;
            });
          } catch (e) {
            if (background) await watchNetwork(controller);
            if (cancelled || current.interrupted) break;
            index.storage.removeItem(index.key);
            log('Verificação completa nesta execução. ' + e.message);
          }
        } else index.storage.removeItem(index.key);
      }
      const dedup = new DedupStore({ storage, providerId: `onedrive:${pair.accountId}:${pair.remote}` });
      try {
        const files = await list(pair);
        const jobs = [];
        for (const info of files) {
          if (!/^(image|video)\//.test(info.mimeType) || !folders.shouldProcessEntry(pair, info.relativePath))
            continue;
          const retryFile = retryTargets?.get(JSON.stringify([pair.id, info.relativePath]));
          if (
            retryTargets &&
            (!retryFile || retryFile.before !== info.size || info.mimeType !== 'image/jpeg')
          )
            continue;
          const signature = backupKey(pair, info, quality(pair));
          if (
            info.size > 0 &&
            info.lastModified > 0 &&
            !journal &&
            indexes.get(pair.accountId).matches(signature, rule)
          ) {
            total.skipped++;
            continue;
          }
          jobs.push({
            retryFile,
            pair,
            info,
            dedup,
            signature,
            cached:
              !retryFile &&
              info.size > 0 &&
              info.lastModified > 0 &&
              indexes.get(pair.accountId).matches(signature, rule),
          });
        }
        if (journal) await stageJobs(journal, pair.accountId, jobs, !!retryTargets);
        for (const job of jobs) candidates.push(job);
        read.push(pair);
      } catch (error) {
        total.errors++;
        log(`${pair.name}: ${error.message}`);
      }
    }
    if (retryTargets) {
      const found = new Set(candidates.map(job => job.retryFile));
      for (const f of retryTargets.values()) {
        if (!found.has(f)) log(f.name + ' • Original JPEG do mesmo tamanho não localizado nas pastas elegíveis. Nenhuma substituição.');
      }
    }
    if (retryTargets && !candidates.length) {
      current.summary = 'Nova tentativa sem arquivos elegíveis. Confira o histórico e a pasta de origem.';
      current.attention = true;
      log(current.summary);
      return;
    }
    const { queue, completed, cached } = restoreQueue(
      candidates,
      batch?.saved || new Map(),
      rule,
      deltas,
      previousProgress?.activeKey,
    );
    const errors = total.errors;
    total = counters(completed);
    current.resumedStats = backupStats(completed);
    total.skipped += cached;
    total.errors = errors;
    current.resumed = queue.filter((job) => job.resume).length;
    if (completed.length) log('Retomada • ' + completed.length + ' arquivos já conferidos neste backup.');
    lastReport = 0;
    if (!current.interrupted)
      step({
        preparing: false,
        resuming: completed.length > 0,
        done: completed.length,
        count: queue.length + completed.length,
        start: Date.now(),
        stage: completed.length ? 'Retomando backup…' : 'Conferindo arquivos',
      });
    for (const job of queue) {
      const { pair, info, dedup } = job;
      if (cancelled || current.interrupted) break;
      const before = current.files.length,
        conflicts = current.conflicts,
        prior = { ...total };
      try {
        await checkpoint();
        lastReport = 0;
        step({
          activeKey: batchKey(job, rule),
          resuming: false,
          name: info.name,
          stage: 'Conferindo arquivo',
          bytes: 0,
          expected: 0,
        });
        await syncFile(pair, info, dedup, resolveConflict, indexes.get(pair.accountId), rule, job);
        if (cancelled || current.interrupted) break;
        if (!job.retryFile && before === current.files.length)
          log(
            info.relativePath +
              ' • Original mantido • ' +
              (current.conflicts > conflicts ? 'conflito pendente' : 'cópia existente'),
          );
        if (
          batch &&
          current.conflicts === conflicts &&
          (total.sent > prior.sent || total.skipped > prior.skipped)
        ) {
          const record = job.confirmed || job.record;
          const row = current.files.length > before ? current.files.at(-1) : null;
          await batch.save(batchKey(job, rule), {
            outcome: row?.details?.motionOutcome,
            saved: row?.uploaded ? Math.max(0, row.before - row.after) : 0,
            id: record?.id,
            tag: record?.tag,
            sent: total.sent - prior.sent,
            skipped: total.skipped - prior.skipped,
            deleted: total.deleted - prior.deleted,
          });
        }
      } catch (error) {
        if (background && !cancelled) await watchNetwork(controller);
        if (cancelled || current.interrupted) break;
        total.errors++;
        log(job.retryResult ? job.retryResult + ' • ' + error.message : info.relativePath + ': ' + error.message);
        // Failure is not a completed check. Retry this file before the remaining queue.
        if (
          background &&
          (error.name === 'AbortError' ||
            (error.name === 'TypeError' && /fetch|network/i.test(error.message)))
        ) {
          current.retry = true;
          current.interrupted = true;
          break;
        }
        continue;
      }
      lastReport = 0;
      step({ activeKey: null, done: progress.done + 1, expected: 0, bytes: 0 });
    }
    if (current.interrupted && !cancelled) {
      current.summary =
        (current.waitingNetwork ? 'Aguardando conexão' : 'Aguardando nova tentativa') +
        ' • ' +
        progress.done +
        ' de ' +
        progress.count +
        ' conferidos';
      current.quiet = true;
      return;
    }
    if (!cancelled)
      for (const pair of read)
        updateAccount(pair.accountId, { lastSync: new Date().toLocaleString('pt-BR') });
    current.stats = backupStats(completed, current.files);
    if (retryTargets) {
      current.stats.blocked = Math.max(0, retryTargets.size - total.sent - total.skipped - total.errors);
      if (current.stats.blocked && !cancelled) current.attention = true;
    }
    current.summary = backupSummary(total, current.stats, cancelled);
    if (retryTargets && total.sent === 0 && !total.skipped && !total.errors && !cancelled) {
      current.summary += ' • Nenhuma cópia elegível para substituição. Consulte os detalhes.';
      current.attention = true;
    }
    if (current.restoredBytes)
      current.summary += ' ' + mb(current.restoredBytes) + ' reaproveitados do envio anterior.';
    if (current.conflicts) {
      current.summary +=
        ' ' +
        current.conflicts +
        (current.conflicts === 1 ? ' conflito.' : ' conflitos.') +
        ' Faça um backup manual para revisar.';
      current.attention = true;
    }
    if (total.errors && !cancelled) current.retry = true;
    if (
      background &&
      !current.attention &&
      !retryTargets &&
      total.errors === 0 &&
      !cancelled &&
      !current.conflicts &&
      !current.files.length
    )
      current.quiet = true;
    log(current.summary);
  } finally {
    pause(false);
    if (!background) await setKeepScreenOn(false);
    clearInterval(timer);
    clearInterval(networkTimer);
    for (const index of indexes.values())
      if (index.save() === false) log('Sem espaço para o índice incremental.');
    progress = null;
    $('progress-card').hidden = true;
    $('sync').disabled = false;

    scheduleAutomatic();
    current.end = Date.now();
    if (!(await persist(true))) current.summary += ' Falha ao salvar o histórico ou índice.';
    const result = {
      summary: current.summary,
      retry: !!current.retry && !cancelled,
      waitingNetwork: !!current.waitingNetwork && !cancelled,
      attention: !!current.attention,
      notify: !!current.attention || prefs.notifyEnd,
      quiet: !!current.quiet,
    };
    if (batch && !result.retry) await batch.clear();
    if (!background && scheduler) await scheduler.finish(result).catch(() => {});
    current = null;
    quotaCache.clear();
    if (!background) show(active);
    if (background) rpc('finish', result);
  }
}
let questionKey = null;
async function monitor() {
  if (document.hidden || (current && !current.mirror)) return;
  const state = await scheduler.status(policy(prefs)).catch(() => null);
  if (!state || (current && !current.mirror)) return;
  if (!state.question && questionKey && $('collision').open) $('collision').close('cancel');
  if (!state.active) {
    if (current?.mirror) {
      if (journal) await storage.init(listAccounts()).catch(failed);
      const last = history()[0];
      if (last?.summary) $('log').replaceChildren(el('li', { textContent: last.summary }));
      $('pause').disabled = false;
      current = null;
      progress = null;
      paused = false;
      cancelled = false;
      pausedMs = 0;
      quotaCache.clear();
      show(active);
    }
    return;
  }
  if (state.question && state.question.key !== questionKey && !$('collision').open) {
    const question = state.question;
    questionKey = question.key;
    askConflict(question.path, question)
      .then((choice) => scheduler.answer({ ...choice, key: question.key }))
      .catch(() => {
        questionKey = null;
      });
  }
  const p = state.progress || {};
  if (!current) {
    current = { mirror: true, files: [], notes: [], start: Date.now() };
    $('log').replaceChildren();
    $('preview').replaceChildren();
    $('pause').disabled = false;
    show(active);
  }
  current.start = Date.now() - (p.elapsed || 0) * 1000;
  pausedMs = 0;
  paused = state.paused;
  pausedAt = Date.now();
  cancelled = state.cancelled;
  progress = { count: 0, done: 0, stage: 'Preparando…', name: '', ...p };
  draw();
  $('p-speed').textContent = p.speed || '—';
  $('pause').disabled = !!state.waiting && !paused;
  $('pause').replaceChildren(icon(paused ? 'play' : 'pause'), paused ? 'Continuar' : 'Pausar');
}
async function runWorker() {
  const job = await rpc('job');
  const manual = job.manual === true;
  const pairs = enabledPairs(folders.folders, listAccounts()).filter(
    (pair) => !manual || job.pairIds.includes(pair.id),
  );
  if ((!manual && (!prefs.auto || !prefs.background)) || !pairs.length) {
    rpc('finish', manual ? { attention: true, summary: 'Nenhuma pasta selecionada está ativa.' } : {});
    return;
  }
  await run(
    pairs,
    manual ? 'manual' : 'automatic',
    job.batchId,
    job.previousProgress,
    manual ? job.retryStart : undefined,
  );
}
async function startApp() {
  if (journal) {
    await storage.init(listAccounts());
    await secureAccounts(journal);
  }
  if (background)
    runWorker().catch(() =>
      rpc('finish', { retry: true, summary: 'Backup interrompido. Nova tentativa agendada.' }),
    );
  else {
    document.addEventListener('visibilitychange', scheduleAutomatic);
    scheduleAutomatic();
    show('home');
    if (scheduler) {
      monitor();
      setInterval(monitor, 1500);
      document.addEventListener('visibilitychange', monitor);
    }
  }
}
const ready = startApp();
ready.catch((error) =>
  background
    ? rpc('finish', { retry: true, attention: true, summary: 'Falha ao abrir dados do backup.' })
    : alert(error.message),
);
