import { motionProfile, motionProfiles } from './motion.js';
import { specialMode } from './protection.js';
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

export function retrySourceIssue(file, record, info, profile) {
  if (!file || !record) return 'Registro do envio anterior indisponível para esta pasta e arquivo.';
  if (record.pendingDelete) return 'Existe uma exclusão pendente.';
  if (record.kept || !record.original)
    return 'O registro não corresponde a um original enviado pelo aplicativo.';
  if (!record.tag || !record.id) return 'Identificador ou versão ausente no registro do envio.';
  if (file.before !== info.size || info.size !== record.size)
    return 'Tamanho local diferente do envio anterior.';
  if (!(info.lastModified > 0)) return 'Data local indisponível.';
  if (profile.photo === 'original') return 'A pasta está configurada para enviar fotos originais.';
  if (profile.motion !== file.details.profile.motion || record.profile?.motion !== profile.motion)
    return 'Perfil de movimento diferente do envio anterior.';
  if (
    !record.identity ||
    file.details.sent256 !== record.identity ||
    (record.sent256 && record.sent256 !== record.identity)
  )
    return 'Hash do registro diferente do histórico.';
  return '';
}

export function retrySource(...args) {
  return !retrySourceIssue(...args);
}

// The path must still lead to the recorded item. A changed version additionally
// needs content proof from the fresh ID lookup. Never trust size or cTag alone.
export function retryDecision(record, pathItem, hash, byId) {
  const block = (reason) => ({ ok: false, reason });
  if (
    !record?.original ||
    !record.id ||
    !record.tag ||
    !/^[a-f0-9]{64}$/.test(hash) ||
    record.identity !== hash ||
    (record.sent256 && record.sent256 !== hash)
  )
    return block('O original local não corresponde ao comprovante de envio.');
  if (!pathItem || pathItem.deleted) return block('Arquivo ausente no caminho de destino.');
  if (pathItem.id !== record.id) return block('Outro arquivo ocupa o caminho de destino.');
  if (byId === false) return block('O identificador do envio anterior não foi encontrado no OneDrive.');
  if (!byId || byId.deleted) return block('Item removido ou indisponível na consulta por identificador.');
  if (byId.id !== record.id) return block('Identificador remoto diferente do envio anterior.');
  if (!record.size || record.size !== byId.size || record.size !== pathItem.size)
    return block('Tamanho remoto diferente do original.');
  if (!pathItem.eTag || !byId.eTag) return block('O OneDrive não informou a versão atual.');
  if (pathItem.eTag !== byId.eTag || (pathItem.cTag && byId.cTag && pathItem.cTag !== byId.cTag))
    return block('Versões diferentes nas consultas por caminho e identificador. Tente novamente.');
  const changed = record.tag !== byId.eTag || !!(record.content && byId.cTag && record.content !== byId.cTag);
  let proof = '';
  for (const item of [pathItem, byId]) {
    const hashes = item.file?.hashes;
    if (hashes?.sha256Hash != null) {
      if (typeof hashes.sha256Hash !== 'string' || hashes.sha256Hash.toLowerCase() !== hash)
        return block('SHA-256 remoto diferente do original ou inválido.');
      if (item === byId) proof = 'SHA-256';
    }
    if (hashes?.sha1Hash != null) {
      if (typeof hashes.sha1Hash !== 'string' || !/^[a-f0-9]{40}$/i.test(hashes.sha1Hash))
        return block('SHA-1 remoto inválido.');
      if (!record.sent1 || hashes.sha1Hash.toLowerCase() !== record.sent1)
        return block('SHA-1 remoto diferente do original.');
      if (item === byId && !proof && record.sent1) proof = 'SHA-1';
    }
  }
  if (changed && !proof)
    return block('A versão mudou e a consulta por identificador não confirmou o hash do original.');
  return {
    ok: true,
    item: byId,
    reason: changed ? 'Versão atualizada • Original confirmado por ' + proof : '',
  };
}

// A single lookup can only validate the original recorded version.
export function retryRemote(record, remote, hash, byId) {
  if (byId === undefined && remote?.eTag !== record?.tag) return false;
  return retryDecision(record, remote, hash, byId === undefined ? remote : byId).ok;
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
