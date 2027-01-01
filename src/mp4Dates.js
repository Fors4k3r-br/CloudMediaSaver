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
// Lista de edição MP4: a reprodução começa após o atraso medido no PCM.
// Não há nova compressão nem alteração dos dados de vídeo.
function syncAudio(input, output, { samples = 0, rate = 0 } = {}) {
  if (!samples) return output;
  ensure(Number.isInteger(samples) && samples > 0 && samples <= 4096 && rate > 0);
  function scale(a) {
    return view(a).getUint32(header(a) + (a[header(a)] === 1 ? 20 : 12));
  }
  function duration(a, track = false, value) {
    const wide = a[header(a)] === 1;
    const offset = header(a) + (wide ? 24 : 16) + (track ? 4 : 0);
    if (value !== undefined) {
      ensure(Number.isSafeInteger(value) && value > 0 && (wide || value <= 0xffffffff));
      if (wide) view(a).setBigUint64(offset, BigInt(value));
      else view(a).setUint32(offset, value);
    }
    return wide ? Number(view(a).getBigUint64(offset)) : view(a).getUint32(offset);
  }
  const mvhd = get(output, 'mvhd'),
    movieScale = scale(mvhd);
  const src = records(input).get(0x736f756e + '-0-track'); // soun
  if (!src) return output;
  const sourceSeconds = duration(src, true) / scale(get(input, 'mvhd'));
  let updated = false,
    maxDuration = 0;
  const parts = children(output).map((track) => {
    if (type(track) !== 'trak') return track;
    const mdia = get(track, 'mdia'),
      handler = get(mdia, 'hdlr'),
      tkhd = get(track, 'tkhd');
    if (view(handler).getUint32(header(handler) + 8) !== 0x736f756e || updated || get(track, 'edts')) {
      maxDuration = Math.max(maxDuration, duration(tkhd, true));
      return track;
    }
    const mdhd = get(mdia, 'mdhd'),
      audioScale = scale(mdhd);
    const offset = Math.round((samples * audioScale) / rate);
    const available = (duration(mdhd) - offset) / audioScale;
    ensure(available > 0 && available >= sourceSeconds - 0.025);
    const length = Math.round(movieScale * Math.min(sourceSeconds, available));
    ensure(length > 0 && length <= 0xffffffff);
    const edit = new Uint8Array(20),
      v = view(edit);
    v.setUint32(4, 1);
    v.setUint32(8, length);
    v.setInt32(12, offset);
    v.setUint16(16, 1);
    duration(tkhd, true, length);
    maxDuration = Math.max(maxDuration, length);
    updated = true;
    return box(
      'trak',
      children(track).flatMap((a) => (type(a) === 'tkhd' ? [a, box('edts', [box('elst', [edit])])] : [a])),
    );
  });
  if (!updated) return output;
  duration(mvhd, false, maxDuration);
  return box('moov', parts);
}
// The Samsung MP4s use an empty edit for the time between shutter video
// start and first sound. AAC encoder priming is a separate media offset.
function syncMotion(input, output, { samples, rate }) {
  const field = (a, delta = 0) => header(a) + (a[header(a)] === 1 ? 20 : 12) + delta;
  const scale = (a) => view(a).getUint32(field(a));
  function duration(a, track = false, value) {
    const p = field(a, track ? 8 : 4),
      wide = a[header(a)] === 1;
    if (value !== undefined) {
      ensure(Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff);
      if (wide) view(a).setBigUint64(p, BigInt(value));
      else view(a).setUint32(p, value);
    }
    return wide ? Number(view(a).getBigUint64(p)) : view(a).getUint32(p);
  }
  function tracks(movie) {
    const result = {};
    for (const track of children(movie).filter((a) => type(a) === 'trak')) {
      const media = get(track, 'mdia'),
        handler = get(media, 'hdlr');
      const kind = view(handler).getUint32(header(handler) + 8);
      const key = kind === 0x736f756e ? 'audio' : kind === 0x76696465 ? 'video' : null;
      ensure(key && !result[key]);
      result[key] = {
        track,
        tk: get(track, 'tkhd'),
        md: get(media, 'mdhd'),
        table: get(get(media, 'minf'), 'stbl'),
      };
    }
    ensure(result.video);
    return result;
  }
  const a = tracks(input),
    b = tracks(output);
  const clock = scale(get(input, 'mvhd')),
    mvhd = get(output, 'mvhd'),
    hz = scale(mvhd);
  const frames = (t) => view(get(t.table, 'stsz')).getUint32(16);
  // Samsung sometimes includes the empty edit in mdhd. stts counts media only.
  function span(t) {
    const table = get(t.table, 'stts'),
      v = view(table);
    const n = v.getUint32(12);
    ensure(n > 0 && 16 + 8 * n === table.length);
    let sum = 0,
      count = 0;
    for (let pos = 16; pos < table.length; pos += 8) {
      count += v.getUint32(pos);
      sum += v.getUint32(pos) * v.getUint32(pos + 4);
    }
    ensure(Number.isSafeInteger(sum) && count === frames(t));
    return sum / scale(t.md);
  }
  const codec = (t) => String.fromCharCode(...get(t.table, 'stsd').subarray(20, 24));
  ensure(clock && hz && frames(a.video) > 0 && frames(a.video) === frames(b.video));
  ensure(['hvc1', 'hev1'].includes(codec(b.video)) && Math.abs(span(a.video) - span(b.video)) < 0.045);
  // A 90-degree rotation may be stored in tkhd or baked into the pixels.
  function aspect(t) {
    const tk = t.tk,
      v = view(tk);
    const w = v.getUint32(tk.length - 8),
      h = v.getUint32(tk.length - 4);
    const rotated = v.getInt32(tk.length - 44) === 0;
    return rotated ? h / w : w / h;
  }
  ensure(Math.abs(aspect(a.video) - aspect(b.video)) < 0.015);
  ensure(!!a.audio === !!b.audio);
  if (!a.audio) {
    ensure(!rate && !samples);
    return output;
  }
  ensure(
    codec(b.audio) === 'mp4a' && rate > 0 && Number.isInteger(samples) && samples >= 0 && samples <= rate / 2,
  );
  const edits = get(a.audio.track, 'edts');
  let delay = 0,
    seconds = span(a.audio);
  if (edits) {
    const list = get(edits, 'elst'),
      e = view(list);
    ensure(list[8] === 0 && e.getUint32(12) === 2 && e.getInt32(20) === -1 && e.getInt32(32) === 0);
    delay = e.getUint32(16) / clock;
    seconds = e.getUint32(28) / clock;
    ensure(Math.abs(seconds - span(a.audio)) < 0.025);
  }
  const start = Math.round(delay * hz);
  const skip = Math.round((samples * scale(b.audio.md)) / rate);
  const available = span(b.audio) - skip / scale(b.audio.md);
  ensure(Math.abs(available - seconds) < 0.055 && Math.abs(start / hz - delay) <= 0.002);
  const length = Math.round(Math.min(seconds, available) * hz);
  ensure(length > 0 && Math.abs(length / hz - seconds) < 0.025);
  const edit = new Uint8Array(start ? 32 : 20),
    e = view(edit);
  e.setUint32(4, start ? 2 : 1);
  if (start) {
    e.setUint32(8, start);
    e.setInt32(12, -1);
    e.setUint16(16, 1);
  }
  const p = start ? 20 : 8;
  e.setUint32(p, length);
  e.setInt32(p + 4, skip);
  e.setUint16(p + 8, 1);
  duration(b.audio.tk, true, start + length);
  duration(mvhd, false, Math.max(start + length, duration(b.video.tk, true)));
  const revised = box(
    'trak',
    children(b.audio.track)
      .filter((x) => type(x) !== 'edts')
      .flatMap((x) => (type(x) === 'tkhd' ? [x, box('edts', [box('elst', [edit])])] : [x])),
  );
  return box(
    'moov',
    children(output).map((x) => (x.byteOffset === b.audio.track.byteOffset ? revised : x)),
  );
}
function rebuild(input, output, alignment) {
  output = alignment?.motion ? syncMotion(input, output, alignment) : syncAudio(input, output, alignment);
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
export async function restoreVideoDates(original, compressed, checkpoint = async () => {}, alignment) {
  const input = await movie(original, checkpoint);
  const output = await movie(compressed, checkpoint);
  const revised = rebuild(input.bytes, output.bytes, alignment);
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
