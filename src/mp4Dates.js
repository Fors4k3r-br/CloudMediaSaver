// Leitura por intervalos. Os dados codificados (mdat) nunca são decodificados nem movidos.
const view = (a) => new DataView(a.buffer, a.byteOffset, a.byteLength);
const type = (a) => String.fromCharCode(...a.subarray(4, 8));
const size32 = (a) => view(a).getUint32(0);
const header = (a) => (size32(a) === 1 ? 16 : 8);
const same = (a, b) => a.length === b.length && a.every((v, i) => b[i] === v);
function ensure(ok) {
  if (!ok) throw new Error('Não foi possível validar os metadados MP4');
}
function boxLength(a, available) {
  const size = size32(a) === 1 ? Number(view(a).getBigUint64(8)) : size32(a) || available;
  ensure(Number.isSafeInteger(size) && size >= header(a) && size <= available);
  return size;
}
function children(a, extra = 0) {
  const result = [];
  for (let i = header(a) + extra; i < a.length;) {
    ensure(i + 8 <= a.length && result.length < 10000);
    const part = a.subarray(i);
    const n = boxLength(part, part.length);
    result.push(part.subarray(0, n));
    i += n;
  }
  return result;
}
const get = (a, t) => children(a).find((x) => type(x) === t);
function box(name, parts) {
  const out = new Uint8Array(8 + parts.reduce((sum, x) => sum + x.length, 0));
  view(out).setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i);
  let pos = 8;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}
async function read(file, start, end) {
  const chunk = await file.slice(start, end);
  ensure(chunk.size === end - start);
  return new Uint8Array(await chunk.arrayBuffer());
}
async function movie(file, checkpoint) {
  for (let pos = 0, steps = 0; pos + 8 <= file.size && steps++ < 128;) {
    await checkpoint();
    const h = await read(file, pos, Math.min(pos + 16, file.size));
    const length = boxLength(h, file.size - pos);
    if (type(h) === 'moov') {
      ensure(length <= 32 * 1024 * 1024);
      const bytes = new Uint8Array(length);
      for (let i = 0; i < length; i += 1048576) {
        await checkpoint();
        bytes.set(await read(file, pos + i, pos + Math.min(i + 1048576, length)), i);
      }
      ensure(!get(bytes, 'mvex'));
      return { pos, bytes };
    }
    pos += length;
  }
  throw new Error('Vídeo sem cabeçalho MP4 compatível');
}

// Valores absolutos desde 1904 em UTC. Não aplicar a diferença de fuso uma segunda vez.
function dates(a, values) {
  const h = header(a),
    v = view(a);
  ensure(a[h] === 0 || a[h] === 1);
  const wide = a[h] === 1;
  return [0, 1].map((i) => {
    const offset = h + 4 + i * (wide ? 8 : 4);
    if (values) {
      if (wide) v.setBigUint64(offset, values[i]);
      else {
        ensure(values[i] <= 0xffffffffn);
        v.setUint32(offset, Number(values[i]));
      }
    }
    return wide ? v.getBigUint64(offset) : BigInt(v.getUint32(offset));
  });
}
function records(moov) {
  const map = new Map([['movie', get(moov, 'mvhd')]]);
  const counts = new Map();
  for (const track of children(moov).filter((x) => type(x) === 'trak')) {
    const mdia = get(track, 'mdia'),
      hdlr = get(mdia, 'hdlr');
    const kind = view(hdlr).getUint32(header(hdlr) + 8);
    const idx = counts.get(kind) || 0;
    counts.set(kind, idx + 1);
    const key = kind + '-' + idx;
    map.set(key + '-track', get(track, 'tkhd'));
    map.set(key + '-media', get(mdia, 'mdhd'));
  }
  ensure(counts.has(0x76696465));
  return map;
}
function copyDates(input, output, verify = false) {
  const original = records(input);
  const base = dates(original.get('movie'));
  ensure(base[0] !== 0n);
  for (const [key, target] of records(output)) {
    const expected = original.has(key) ? dates(original.get(key)) : base;
    const actual = dates(target, verify ? undefined : expected);
    ensure(actual.every((v, i) => v === expected[i]));
  }
}
// O Android grava localização em udta/©xyz e fuso e FPS em meta/mdta.
function gps(moov) {
  const u = get(moov, 'udta');
  return u && get(u, '©xyz');
}
function mdta(moov) {
  const meta = get(moov, 'meta');
  if (!meta) return null;
  const fields = children(meta, view(meta).getUint32(header(meta)) === 0 ? 4 : 0);
  const keys = fields.find((x) => type(x) === 'keys');
  if (!keys) return null;
  const names = children(keys, 8).map((k) => new TextDecoder().decode(k.subarray(header(k))));
  if (
    !names.some((k) =>
      [
        'com.samsung.android.utc_offset',
        'com.android.capture.fps',
        'com.apple.quicktime.creationdate',
        'com.apple.quicktime.location.ISO6709',
      ].includes(k),
    )
  )
    return null;
  return meta;
}
function rebuild(input, output) {
  copyDates(input, output);
  const location = gps(input),
    meta = mdta(input);
  const parts = children(output).filter((x) => !meta || type(x) !== 'meta');
  if (location) {
    const at = parts.findIndex((x) => type(x) === 'udta');
    const data = at < 0 ? [] : children(parts[at]).filter((x) => type(x) !== '©xyz');
    parts[at < 0 ? parts.length : at] = box('udta', [...data, location]);
  }
  if (meta) parts.push(meta);
  const result = box('moov', parts);
  copyDates(input, result, true);
  if (location) ensure(same(location, gps(result)));
  if (meta) ensure(same(meta, mdta(result)));
  return result;
}
export async function restoreVideoDates(original, compressed, checkpoint = async () => {}) {
  const input = await movie(original, checkpoint);
  const output = await movie(compressed, checkpoint);
  const revised = rebuild(input.bytes, output.bytes);
  const end = output.pos + output.bytes.length;
  // Se houver mídia depois do moov, manter os offsets stco/co64 originais.
  const move = end < compressed.size && revised.length !== output.bytes.length;
  const parts = [[0, output.pos]];
  if (move) {
    const free = new Uint8Array(8);
    view(free).setUint32(0, output.bytes.length);
    free.set([102, 114, 101, 101], 4);
    parts.push(new Blob([free]), [output.pos + 8, compressed.size], new Blob([revised]));
  } else parts.push(new Blob([revised]), [end, compressed.size]);
  const size = parts.reduce((sum, p) => sum + (p.size ?? p[1] - p[0]), 0);
  return {
    size,
    async slice(start, stop) {
      ensure(start >= 0 && stop <= size && start <= stop);
      const result = [];
      let pos = 0;
      for (const part of parts) {
        const n = part.size ?? part[1] - part[0];
        const from = Math.max(0, start - pos),
          to = Math.min(n, stop - pos);
        if (to > from)
          result.push(
            Array.isArray(part) ? await compressed.slice(part[0] + from, part[0] + to) : part.slice(from, to),
          );
        pos += n;
      }
      const blob = new Blob(result, { type: 'video/mp4' });
      ensure(blob.size === stop - start);
      return blob;
    },
  };
}
