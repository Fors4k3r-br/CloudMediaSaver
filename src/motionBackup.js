import { motionProfile, motionProfiles } from './motion.js';
import { specialMode, verified } from './protection.js';
import { qualityLabel } from './quality.js';

export function folderQuality(profile, prefs) {
  const mode = specialMode(prefs);
  const label =
    profile.photo === 'original' || mode === 'original'
      ? 'Original'
      : mode === 'motion'
        ? motionProfiles[motionProfile(prefs)].label
        : mode === 'keep'
          ? 'Só imagem (original mantido)'
          : 'Só imagem (exclusão permitida)';
  return qualityLabel(profile).replace(' • Vídeos · ', '\nVídeos · ') + '\nFotos em movimento · ' + label;
}

// v0.4.28 wrote the decision in reason and the actual upload hashes in details.
export function retryFiles(run) {
  const targets = new Map();
  for (const f of run?.files || []) {
    const d = f.details;
    if (
      !d?.special ||
      !d.original ||
      !d.profile?.motion ||
      !f.pairId ||
      !f.name ||
      !/^[0-9a-f]{64}$/.test(d.sent256) ||
      f.before !== f.after
    )
      continue;
    const eligible =
      d.motionRetryable ??
      (/Original por segurança/.test(f.reason) && !/incompatível ou incompleta/.test(f.reason));
    if (eligible) targets.set(JSON.stringify([f.pairId, f.name]), f);
  }
  return targets;
}

export function retrySource(file, record, info, profile) {
  return !!(
    file &&
    record?.original &&
    !record.pendingDelete &&
    !record.kept &&
    record.tag &&
    record.id &&
    file.before === info.size &&
    info.size === record.size &&
    info.lastModified > 0 &&
    profile.photo !== 'original' &&
    profile.motion === file.details.profile.motion &&
    record.profile?.motion === profile.motion &&
    file.details.sent256 === record.identity &&
    (!record.sent256 || record.sent256 === record.identity)
  );
}

export function retryRemote(record, remote, hash) {
  if (
    !record?.original ||
    !hash ||
    record.identity !== hash ||
    !remote ||
    remote.deleted ||
    !record.tag ||
    remote.eTag !== record.tag ||
    !record.id ||
    remote.id !== record.id ||
    record.size !== remote.size
  )
    return false;
  const hashes = remote.file?.hashes;
  return !(hashes?.sha256Hash || hashes?.sha1Hash) || verified({ ...record, sent256: hash }, remote);
}

export function backupStats(completed = [], files = []) {
  const totals = { motion: 0, safety: 0, saved: 0 };
  for (const item of completed) {
    if (item.outcome === 'motion') totals.motion++;
    if (item.outcome === 'safety') totals.safety++;
    totals.saved += item.saved || 0;
  }
  for (const f of files) {
    if (f.details?.motionOutcome === 'motion') totals.motion++;
    if (f.details?.motionOutcome === 'safety') totals.safety++;
    if (f.uploaded) totals.saved += Math.max(0, f.before - f.after);
  }
  return totals;
}
export function backupSummary(total, stats, cancelled) {
  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const money = (stats.saved / 1e6).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const lines = [
    (cancelled ? 'Cancelado' : 'Concluído') +
      ': ' +
      count(total.sent, 'arquivo enviado', 'arquivos enviados'),
  ];
  if (stats.motion || stats.safety) {
    lines.push(count(stats.motion, 'foto comprimida com movimento', 'fotos comprimidas com movimento'));
    lines.push(count(stats.safety, 'original mantido por segurança', 'originais mantidos por segurança'));
  }
  if (stats.blocked && !cancelled)
    lines.push(count(stats.blocked, 'tentativa ignorada', 'tentativas ignoradas'));
  lines.push(
    total.skipped + ' já no OneDrive',
    count(total.deleted, 'apagado do celular', 'apagados do celular'),
    count(total.errors, 'erro de envio ou leitura', 'erros de envio ou leitura'),
    money + ' MB economizados',
  );
  return lines.join(' • ');
}
