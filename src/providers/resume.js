// Every session belongs to one account, source version, profile and destination.
// The preauthenticated URL is kept in private Android storage, never in diagnostics.
export const CHUNK = 320 * 1024 * 16;
export function nextRange(ranges, size) {
  if (!Array.isArray(ranges) || !ranges.length)
    throw new Error('O OneDrive não informou a posição do envio.');
  return ranges
    .map((range) => {
      const match = /^(\d+)-(\d*)$/.exec(range);
      if (!match) throw new Error('Intervalo inválido no OneDrive.');
      const start = Number(match[1]),
        end = match[2] ? Number(match[2]) + 1 : size;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end || end > size)
        throw new Error('Posição de envio inválida.');
      return { start, end };
    })
    .sort((a, b) => a.start - b.start)[0];
}
export function sameTarget(previous, remote) {
  return previous ? !!previous.eTag && previous.id === remote?.id && previous.eTag === remote?.eTag : !remote;
}
export async function sendParts(
  blob,
  { open, session, save, signal, checkpoint, onBytes, onResume, digest, request = fetch },
) {
  const size = blob.size;
  let state = session,
    range,
    hashed = 0,
    restarts = 0,
    rechecks = 0;
  const persist = async () => save({ ...state });
  const status = async () => {
    await checkpoint();
    const res = await request(state.uploadUrl, { signal, cache: 'no-store' });
    if ([404, 410].includes(res.status)) return false;
    if (!res.ok) throw new Error('Não foi possível consultar o envio (' + res.status + ').');
    const data = await res.json();
    range = nextRange(data.nextExpectedRanges, size);
    if (range.start > hashed) throw new Error('O OneDrive retornou uma posição sem confirmação local.');
    state.offset = range.start;
    state.expirationDateTime = data.expirationDateTime || state.expirationDateTime;
    await persist();
    onResume?.(range.start);
    return true;
  };
  const fresh = async () => {
    await checkpoint();
    const data = await open();
    if (!data.uploadUrl?.startsWith('https://')) throw new Error('Sessão de upload inválida.');
    state = {
      uploadUrl: data.uploadUrl,
      expirationDateTime: data.expirationDateTime,
      size,
      offset: 0,
      hashed: 0,
    };
    digest.reset();
    hashed = 0;
    range = { start: 0, end: size };
    await persist();
  };
  if (
    state?.uploadUrl?.startsWith('https://') &&
    state.size === size &&
    Number.isSafeInteger(state.hashed) &&
    state.hashed >= 0 &&
    state.hashed <= size
  ) {
    // Rebuild the hash locally, including a block whose ACK may have been lost.
    while (hashed < state.hashed) {
      await checkpoint();
      const end = Math.min(hashed + CHUNK, state.hashed);
      await digest.add(await blob.slice(hashed, end));
      hashed = end;
    }
    if (hashed && digest.snapshot() !== state.fingerprint) {
      await save(null);
      throw new Error('O conteúdo mudou. A sessão anterior foi descartada.');
    }
    if (!(await status())) await fresh();
  } else await fresh();
  while (true) {
    await checkpoint();
    const at = range.start,
      end = Math.min(at + CHUNK, range.end);
    const body = await blob.slice(at, end);
    if (body.size !== end - at) throw new Error('O arquivo local mudou de tamanho.');
    if (end > hashed) {
      await digest.add(hashed > at ? body.slice(hashed - at) : body);
      hashed = end;
      state.hashed = end;
      state.fingerprint = digest.snapshot();
      if (end === size) state.sha1 = digest.snapshotSha1();
      await persist();
    }
    await checkpoint();
    const res = await request(state.uploadUrl, {
      method: 'PUT',
      signal,
      headers: { 'Content-Range': `bytes ${at}-${end - 1}/${size}` },
      body,
    });
    if (res.status === 416 && ++rechecks <= 3) {
      if (await status()) continue;
    } else if (res.status !== 404 && res.status !== 410) {
      if (!res.ok) throw new Error('Envio interrompido (' + res.status + ').');
      const data = await res.json();
      if (res.status === 200 || res.status === 201) {
        if (!data.id || data.size !== size || hashed !== size)
          throw new Error('Confirmação de envio incompleta.');
        state.offset = size;
        state.completed = { id: data.id, eTag: data.eTag, size };
        delete state.uploadUrl;
        await persist();
        onBytes(size);
        return data;
      }
      if (res.status !== 202) throw new Error('Resposta de envio inesperada.');
      range = nextRange(data.nextExpectedRanges, size);
      if (range.start > hashed || (range.start <= at && ++rechecks > 3))
        throw new Error('Não foi possível avançar no envio.');
      state.offset = range.start;
      state.expirationDateTime = data.expirationDateTime || state.expirationDateTime;
      await persist();
      onBytes(range.start);
      continue;
    }
    if (++restarts > 1) throw new Error('Sessão expirada. Tente novamente.');
    await fresh();
    onBytes(0);
  }
}
