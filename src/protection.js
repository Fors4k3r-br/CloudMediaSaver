// Only accept well-framed single-image JPEGs with a small allowlist of markers.
// Never search for the last EOI: a gain map can itself end with FF D9.
export function specialPhoto(bytes) {
  if (!bytes || bytes[0] !== 255 || bytes[1] !== 216) return true;
  let p = 2,
    scan = false,
    frame = false,
    seen = false,
    exif = false;
  while (p < bytes.length) {
    if (scan) while (p < bytes.length && bytes[p] !== 255) p++;
    if (bytes[p++] !== 255) return true;
    while (bytes[p] === 255) p++;
    const tag = bytes[p++];
    if (scan && (tag === 0 || (tag >= 208 && tag <= 215))) continue;
    if (tag === 217) return !scan || !seen || p !== bytes.length;
    scan = false;
    const len = bytes[p] * 256 + bytes[p + 1];
    if (!(len >= 2 && p + len <= bytes.length)) return true;
    const data = bytes.subarray(p + 2, p + len);
    if (tag === 225) {
      const text = new TextDecoder('latin1').decode(data);
      if (
        exif ||
        !text.startsWith('Exif\0\0') ||
        /depth|portrait|motionphoto|microvideo|gainmap|hdr|xmp|bokeh|focusmap|mpf\x00/i.test(text)
      )
        return true;
      if (data.length < 20 || !/^(II\x2a\x00|MM\x00\x2a)/.test(text.slice(6))) return true;
      if (uncertainExif(data)) return true;
      exif = true;
    } else if (tag === 224) {
      if (len !== 16 || new TextDecoder().decode(data.slice(0, 5)) !== 'JFIF\0' || data[12] || data[13])
        return true;
    } else if (tag === 192 || tag === 194) {
      if (frame || len < 11 || len !== 8 + 3 * data[5] || !(data[1] || data[2]) || !(data[3] || data[4]))
        return true;
      frame = true;
    } else if (tag === 218) {
      if (!frame || len < 8 || len !== 6 + 2 * data[0]) return true;
      seen = scan = true;
    } else if (![196, 219, 221].includes(tag)) return true;
    p += len;
  }
  return true;
}
export function specialMode(prefs) {
  return ['keep', 'loss', 'motion'].includes(prefs.special) ? prefs.special : 'original';
}
export function canRemove(prefs, details) {
  if (details.method !== 'upload-delete' || typeof details.original !== 'boolean') return false;
  if (details.special) {
    const mode = specialMode(prefs);
    return mode === 'loss' || (mode === 'original' && details.original);
  }
  return details.original || prefs.deleteCompressed === true;
}
export function deletionPlan(pair, info, details, prefs) {
  if (!canRemove(prefs, details) || info.size <= 0 || info.lastModified <= 0) return null;
  return {
    pair: pair.id,
    account: pair.accountId,
    remote: pair.remote,
    uri: info.uri,
    size: info.size,
    lastModified: info.lastModified,
  };
}
export function verified(record, item) {
  if (
    !item ||
    item.deleted ||
    !record.id ||
    item.id !== record.id ||
    !record.size ||
    item.size !== record.size
  )
    return false;
  const h = item.file?.hashes;
  if (h?.sha256Hash)
    return /^[a-f0-9]{64}$/.test(record.sent256) && h.sha256Hash.toLowerCase() === record.sent256;
  return !!h?.sha1Hash && /^[a-f0-9]{40}$/.test(record.sent1) && h.sha1Hash.toLowerCase() === record.sent1;
}
export async function removeVerified(record, info, { lookup, settings, remove, checkpoint }) {
  const plan = record.pendingDelete;
  if (
    !plan ||
    !(plan.size > 0 && plan.lastModified > 0) ||
    plan.uri !== info.uri ||
    plan.size !== info.size ||
    plan.lastModified !== info.lastModified
  )
    return 'changed';
  const valid = () => {
    const { pair, prefs } = settings();
    return (
      pair &&
      pair.enabled !== false &&
      pair.method === 'upload-delete' &&
      pair.id === plan.pair &&
      pair.remote === plan.remote &&
      pair.accountId === plan.account &&
      canRemove(prefs, record)
    );
  };
  if (!valid()) return 'blocked';
  await checkpoint();
  const item = await lookup(record.id);
  if (!verified(record, item)) {
    if (
      item &&
      !item.deleted &&
      item.id === record.id &&
      item.size === record.size &&
      !item.file?.hashes?.sha256Hash &&
      !item.file?.hashes?.sha1Hash
    )
      return 'unverified';
    return 'stale';
  }
  await checkpoint();
  if (!valid()) return 'blocked';
  return (await remove({ uri: info.uri, size: info.size, lastModified: info.lastModified })).ok
    ? 'deleted'
    : 'changed';
}
// Unknown maker data can contain depth information. Leave it in the original.
function uncertainExif(data) {
  const v = new DataView(data.buffer, data.byteOffset + 6, data.length - 6);
  const le = v.getUint16(0) === 0x4949;
  const u16 = (p) => v.getUint16(p, le),
    u32 = (p) => v.getUint32(p, le);
  const pending = [u32(4)],
    seen = new Set();
  const lengths = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
  while (pending.length) {
    const p = pending.pop();
    if (p < 8 || p + 2 > v.byteLength || seen.has(p) || seen.size >= 16) return true;
    seen.add(p);
    const n = u16(p),
      end = p + 2 + 12 * n;
    if (!n || end + 4 > v.byteLength) return true;
    if (u32(end)) pending.push(u32(end));
    for (let pos = p + 2; pos < end; pos += 12) {
      const tag = u16(pos),
        unit = lengths[u16(pos + 2)],
        count = u32(pos + 4);
      if (!unit || !count || [0x927c, 0x02bc, 0x014a, 0x8773].includes(tag)) return true;
      if (unit * count > 4 && (u32(pos + 8) < 8 || u32(pos + 8) + unit * count > v.byteLength)) return true;
      if ([0x8769, 0x8825, 0xa005].includes(tag)) pending.push(u32(pos + 8));
    }
  }
  return false;
}
