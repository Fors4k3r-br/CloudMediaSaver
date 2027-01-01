// Leitura por intervalos para vídeos. Nas fotos em movimento, só o AAC muda de posição.
const view = (a) => new DataView(a.buffer, a.byteOffset, a.byteLength);
const type = (a) => String.fromCharCode(...a.subarray(4, 8));
const size32 = (a) => view(a).getUint32(0);
const header = (a) => (size32(a) === 1 ? 16 : 8);
const same = (a, b) => a.length === b.length && a.every((v, i) => b[i] === v);
function ensure(ok, detail = 'estrutura ou limites de um bloco inválidos') {
  if (!ok) throw new Error('MP4 • ' + detail);
}
function measured(ok, name, expected, found) {
  ensure(ok, name + ' • esperado ' + expected + ' • encontrado ' + found);
}
function ms(seconds) {
  return (seconds * 1000).toFixed(2).replace('.', ',') + ' ms';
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
  ensure(base[0] !== 0n, 'data de criação ausente');
  for (const [key, target] of records(output)) {
    const expected = original.has(key) ? dates(original.get(key)) : base;
    const actual = dates(target, verify ? undefined : expected);
    measured(
      actual.every((v, i) => v === expected[i]),
      'datas ' + key,
      expected.join('/'),
      actual.join('/'),
    );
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
    ensure(key && !result[key], 'faixa MP4 desconhecida ou duplicada');
    result[key] = {
      track,
      tk: get(track, 'tkhd'),
      md: get(media, 'mdhd'),
      table: get(get(media, 'minf'), 'stbl'),
    };
  }
  ensure(result.video, 'faixa de vídeo ausente');
  return result;
}
const frames = (t) => view(get(t.table, 'stsz')).getUint32(16);
// Samsung sometimes includes the empty edit in mdhd. stts counts media only.
function span(t) {
  const table = get(t.table, 'stts'),
    v = view(table);
  const n = v.getUint32(12);
  ensure(n > 0 && 16 + 8 * n === table.length, 'tabela de tempos stts inválida');
  let sum = 0,
    count = 0;
  for (let pos = 16; pos < table.length; pos += 8) {
    count += v.getUint32(pos);
    sum += v.getUint32(pos) * v.getUint32(pos + 4);
  }
  measured(
    Number.isSafeInteger(sum) && count === frames(t) && scale(t.md) > 0,
    'amostras stts',
    frames(t),
    count,
  );
  return sum / scale(t.md);
}
const codec = (t) => String.fromCharCode(...get(t.table, 'stsd').subarray(20, 24));

// Keep the capture offset separate from AAC encoder priming. Only a leading empty
// edit and an untrimmed sound track can be safely normalized without remuxing.
function audioTimeline(audio, clock) {
  const seconds = span(audio),
    edits = get(audio.track, 'edts');
  if (!edits) return { delay: 0, seconds };
  const list = get(edits, 'elst');
  ensure(list && list[8] <= 1, 'edição de áudio elst ausente ou incompatível');
  const e = view(list),
    wide = list[8] === 1,
    step = wide ? 20 : 12,
    count = e.getUint32(12);
  ensure(
    (count === 1 || count === 2) && list.length === 16 + count * step,
    'lista de edição de áudio inválida',
  );
  const entry = (i) => {
    const at = 16 + i * step;
    ensure(e.getUint32(at + step - 4) === 65536, 'velocidade de áudio incompatível');
    return {
      duration: (wide ? Number(e.getBigUint64(at)) : e.getUint32(at)) / clock,
      time: wide ? Number(e.getBigInt64(at + 8)) : e.getInt32(at + 4),
    };
  };
  const first = entry(0),
    last = entry(count - 1);
  ensure((count === 1 || first.time === -1) && last.time === 0, 'corte de áudio original não suportado');
  measured(
    Math.abs(last.duration - seconds) < 0.025,
    'duração AAC original (tolerância de 25 ms)',
    ms(seconds),
    ms(last.duration),
  );
  return { delay: count === 2 ? first.duration : 0, seconds: last.duration, edits };
}

// Word offsets refer only to the temporary MP4. A free box keeps stco/co64 valid.
export async function motionInputPlan(file, checkpoint = async () => {}, preserve = false) {
  const { bytes, pos } = await movie(file, checkpoint);
  const { audio, video } = tracks(bytes);
  if (!audio) return { patches: [], delay: 0 };
  const mvhd = get(bytes, 'mvhd'),
    clock = scale(mvhd);
  ensure(clock > 0, 'escala de tempo inválida');
  const { edits, delay } = audioTimeline(audio, clock);
  if (preserve || !edits || !delay) return { patches: [], delay, hasAudio: true };
  const patches = [];
  function patch(box, at, value) {
    ensure(
      at + 4 <= box.length && Number.isInteger(value) && value >= 0 && value <= 0xffffffff,
      'campo de tempo fora dos limites',
    );
    patches.push({
      at: pos + box.byteOffset - bytes.byteOffset + at,
      expected: view(box).getInt32(at),
      value,
    });
  }
  function setDuration(box, ticks, track = false) {
    const at = field(box, track ? 8 : 4);
    if (box[header(box)] === 1) patch(box, at, 0);
    patch(box, at + (box[header(box)] === 1 ? 4 : 0), ticks);
  }
  const sound = span(audio),
    ticks = Math.round(sound * clock);
  patch(edits, 4, 0x66726565);
  setDuration(audio.md, Math.round(sound * scale(audio.md)));
  setDuration(audio.tk, ticks, true);
  setDuration(mvhd, Math.max(duration(video.tk, true), ticks));
  return { patches, delay, hasAudio: true };
}
// Remove only complete terminal AAC access units from the playback tables.
// mdat stays in place: offsets of the interleaved video and retained audio never change.
function trimAacTable(audio, dropped) {
  const parts = children(audio.table);
  const names = parts.map(type);
  const allowed = ['stsd', 'stts', 'stsz', 'stsc', 'stco', 'co64', 'sgpd', 'sbgp'];
  ensure(
    names.every((n) => allowed.includes(n)) && new Set(names).size === names.length,
    'tabela AAC com extensões não suportadas para corte',
  );
  const atom = (name) => get(audio.table, name);
  const count = frames(audio),
    keep = count - dropped;
  const offsets = atom('co64') || atom('stco'),
    stride = atom('co64') ? 8 : 4;
  ensure(keep > 0 && offsets && !(atom('co64') && atom('stco')), 'índice AAC incompatível');
  const chunks = view(offsets).getUint32(12);
  const map = atom('stsc'),
    m = view(map),
    rows = m.getUint32(12);
  ensure(
    chunks > 0 &&
      chunks <= count &&
      offsets.length === 16 + chunks * stride &&
      rows > 0 &&
      map.length === 16 + rows * 12 &&
      m.getUint32(16) === 1,
    'mapa de blocos AAC inválido',
  );
  const word = (n) => {
    const data = new Uint8Array(4);
    view(data).setUint32(0, n);
    return data;
  };
  let seen = 0,
    keptChunks = 0,
    last = 0;
  const entries = [];
  for (let i = 0; i < rows; i++) {
    const at = 16 + i * 12,
      first = m.getUint32(at),
      per = m.getUint32(at + 4);
    const next = i + 1 < rows ? m.getUint32(at + 12) : chunks + 1;
    ensure(next > first && next <= chunks + 1 && per > 0 && m.getUint32(at + 8) === 1, 'grupo AAC inválido');
    for (let c = first; c < next; c++) {
      const n = Math.min(keep - seen, per);
      if (n > 0) {
        keptChunks++;
        if (n !== last) entries.push(word(c), word(n), word(1));
        last = n;
      }
      seen += per;
    }
  }
  measured(seen === count, 'amostras no mapa AAC', count, seen);
  const size = atom('stsz'),
    fixed = view(size).getUint32(12);
  ensure(size.length === 20 + (fixed ? 0 : count * 4), 'tamanhos AAC inconsistentes');
  // Preserve the exact per-packet clock, including one-tick quantization.
  const times = atom('stts'),
    tv = view(times),
    runs = [];
  let ticks = 0,
    remaining = keep,
    allTicks = 0;
  for (let i = 16; i < times.length; i += 8) {
    const n = tv.getUint32(i),
      delta = tv.getUint32(i + 4);
    ensure(n > 0 && Math.abs(delta - 1024) <= 1, 'duração de bloco AAC incompatível');
    const used = Math.min(remaining, n);
    if (used) runs.push(word(used), word(delta));
    ticks += used * delta;
    allTicks += n * delta;
    remaining -= used;
  }
  ensure(
    !remaining &&
      Math.abs(allTicks - count * 1024) <= Math.ceil(scale(audio.md) / 10000) &&
      Math.abs(ticks - keep * 1024) <= Math.ceil(scale(audio.md) / 10000),
    'relógio AAC divergente do PCM',
  );
  const changes = {
    stts: box('stts', [word(0), word(runs.length / 2), ...runs]),
    stsz: box('stsz', [word(0), word(fixed), word(keep), size.subarray(20, fixed ? 20 : 20 + keep * 4)]),
    stsc: box('stsc', [word(0), word(entries.length / 3), ...entries]),
    [type(offsets)]: box(type(offsets), [
      word(0),
      word(keptChunks),
      offsets.subarray(16, 16 + keptChunks * stride),
    ]),
  };
  const group = atom('sbgp');
  if (group) {
    ensure(
      group.length === 28 &&
        view(group).getUint32(8) === 0 &&
        view(group).getUint32(16) === 1 &&
        view(group).getUint32(20) === count,
      'agrupamento AAC incompatível',
    );
    changes.sbgp = group.slice();
    view(changes.sbgp).setUint32(20, keep);
  }
  const table = box(
    'stbl',
    parts.map((p) => changes[type(p)] || p),
  );
  duration(audio.md, false, ticks);
  const media = get(audio.track, 'mdia'),
    minf = get(media, 'minf');
  const replace = (parent, name, child) =>
    box(
      type(parent),
      children(parent).map((x) => (type(x) === name ? child : x)),
    );
  const track = replace(audio.track, 'mdia', replace(media, 'minf', replace(minf, 'stbl', table)));
  measured(
    span({ table, md: audio.md }) === ticks / scale(audio.md),
    'blocos úteis AAC',
    keep,
    frames({ table }),
  );
  return track;
}

// A matching count alone does not rule out a shift after the first frame.
// For the Samsung layout compare decode timestamps only when they are also PTS.
function verifyFrameClock(src, dst) {
  function* starts(video) {
    const table = get(video.table, 'stts'),
      v = view(table);
    ensure(
      !get(video.table, 'ctts') && frames(video) <= 10000,
      'ordem dos quadros incompatível com a correção AAC',
    );
    const edits = get(video.track, 'edts');
    if (edits) {
      const list = get(edits, 'elst'),
        e = view(list);
      ensure(
        e.getUint32(12) === 1 &&
          (list[8] === 0 ? e.getInt32(20) === 0 : list[8] === 1 && e.getBigInt64(24) === 0n),
        'início do vídeo não confirmado',
      );
    }
    let time = 0;
    for (let p = 16; p < table.length; p += 8) {
      for (let i = 0; i < v.getUint32(p); i++) {
        yield time / scale(video.md);
        time += v.getUint32(p + 4);
      }
    }
  }
  const output = starts(dst);
  for (const expected of starts(src)) {
    const actual = output.next().value;
    measured(
      Math.abs(actual - expected) <= 0.002,
      'instante do quadro (tolerância de 2 ms)',
      ms(expected),
      ms(actual),
    );
  }
}
function confirmedPadding(audio, seconds, delay, alignment) {
  const { rate, samples, sourceFrames, decodedFrames, silentFrames, channels } = alignment;
  const extra = frames(audio) * 1024 - samples - sourceFrames;
  const excess = Math.round((span(audio) - seconds) * rate) - samples;
  const detail =
    'AAC • excesso ' +
    ms(excess / rate) +
    ' • silêncio final ' +
    (Number.isInteger(silentFrames) ? ms(silentFrames / rate) : 'não verificado');
  ensure(
    [sourceFrames, decodedFrames, silentFrames, channels].every(Number.isSafeInteger) &&
      channels > 0 &&
      channels <= 32 &&
      sourceFrames > 0 &&
      silentFrames >= 0 &&
      silentFrames <= decodedFrames,
    detail + ' • leitura incompleta',
  );
  // Samsung elst has a 0.1 ms clock. Only allow rounding at that precision.
  ensure(
    scale(audio.md) === rate &&
      Math.abs(seconds * rate - sourceFrames) <= Math.ceil(rate / 10000) &&
      decodedFrames === frames(audio) * 1024 &&
      extra > 0 &&
      extra % 1024 === 0,
    detail + ' • contagem PCM divergente ou bloco parcial',
  );
  ensure(
    extra <= Math.min(rate / 2, Math.ceil(delay * rate) + 2048),
    detail + ' • excedente incompatível com o atraso original',
  );
  ensure(silentFrames >= extra, detail + ' • som detectado no trecho excedente');
  return extra / 1024;
}

function syncMotion(input, output, alignment) {
  const { samples, rate } = alignment;
  const a = tracks(input),
    b = tracks(output);
  const clock = scale(get(input, 'mvhd')),
    mvhd = get(output, 'mvhd'),
    hz = scale(mvhd);
  ensure(clock && hz, 'escala de tempo MP4 inválida');
  measured(
    frames(a.video) > 0 && frames(a.video) === frames(b.video),
    'quadros de vídeo',
    frames(a.video),
    frames(b.video),
  );
  measured(['hvc1', 'hev1'].includes(codec(b.video)), 'codec de vídeo', 'HEVC', codec(b.video));
  measured(
    Math.abs(span(a.video) - span(b.video)) < 0.045,
    'duração do vídeo (tolerância de 45 ms)',
    ms(span(a.video)),
    ms(span(b.video)),
  );
  // A 90-degree rotation may be stored in tkhd or baked into the pixels.
  function aspect(t) {
    const tk = t.tk,
      v = view(tk);
    const w = v.getUint32(tk.length - 8),
      h = v.getUint32(tk.length - 4);
    const rotated = v.getInt32(tk.length - 44) === 0;
    return rotated ? h / w : w / h;
  }
  measured(
    Math.abs(aspect(a.video) - aspect(b.video)) < 0.015,
    'proporção do vídeo',
    aspect(a.video).toFixed(3),
    aspect(b.video).toFixed(3),
  );
  measured(!!a.audio === !!b.audio, 'faixas de áudio', Number(!!a.audio), Number(!!b.audio));
  if (!a.audio) {
    ensure(!rate && !samples);
    return output;
  }
  if (alignment.originalAudio) {
    verifyFrameClock(a.video, b.video);
    return output;
  }
  measured(codec(b.audio) === 'mp4a', 'codec de áudio', 'AAC', codec(b.audio));
  measured(
    rate > 0 && Number.isInteger(samples) && samples >= 0 && samples <= rate / 2,
    'atraso do codificador',
    '0 a 500 ms',
    ms(samples / rate),
  );
  const { delay, seconds } = audioTimeline(a.audio, clock);
  const start = Math.round(delay * hz);
  const skip = Math.round((samples * scale(b.audio.md)) / rate);
  let available = span(b.audio) - skip / scale(b.audio.md);
  let audioTrack = b.audio.track;
  if (available - seconds >= 0.055) {
    verifyFrameClock(a.video, b.video);
    const dropped = confirmedPadding(b.audio, seconds, delay, alignment);
    audioTrack = trimAacTable(b.audio, dropped);
    available = (duration(b.audio.md) - skip) / rate;
    alignment.trimmedBlocks = dropped;
  }
  measured(
    Math.abs(available - seconds) < 0.055,
    'duração AAC após compensação (tolerância de 55 ms)',
    ms(seconds),
    ms(available),
  );
  measured(Math.abs(start / hz - delay) <= 0.002, 'início do áudio', ms(delay), ms(start / hz));
  const length = Math.round(Math.min(seconds, available) * hz);
  measured(
    length > 0 && Math.abs(length / hz - seconds) < 0.025,
    'áudio útil (tolerância de 25 ms)',
    ms(seconds),
    ms(length / hz),
  );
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
  duration(get(audioTrack, 'tkhd'), true, start + length);
  duration(mvhd, false, Math.max(start + length, duration(b.video.tk, true)));
  const revised = box(
    'trak',
    children(audioTrack)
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
  const timing = alignment ? { ...alignment, trimmedBlocks: 0 } : undefined;
  const revised = rebuild(input.bytes, output.bytes, timing);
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
    trimmedBlocks: timing?.trimmedBlocks || 0,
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

// Keep the original AAC sample descriptions, timing and edit list. Only the
// chunk addresses change when the interleaved samples move to their own mdat.
function audioChunks(audio, file, destination) {
  const table = audio.table;
  for (const name of ['stsc', 'stsz', 'stsd', 'stts'])
    ensure(children(table).filter((x) => type(x) === name).length === 1, 'tabela AAC inválida: ' + name);
  const offsets = children(table).filter((x) => ['stco', 'co64'].includes(type(x)));
  ensure(
    offsets.length === 1 && codec(audio) === 'mp4a' && view(get(table, 'stsd')).getUint32(12) === 1,
    'faixa AAC incompatível',
  );
  const index = offsets[0],
    wide = type(index) === 'co64',
    step = wide ? 8 : 4,
    v = view(index);
  const sizes = get(table, 'stsz'),
    sz = view(sizes),
    fixed = sz.getUint32(12),
    count = frames(audio);
  const map = get(table, 'stsc'),
    sc = view(map),
    rows = sc.getUint32(12),
    chunks = v.getUint32(12);
  ensure(
    count > 0 &&
      count <= 10000 &&
      sizes.length === 20 + (fixed ? 0 : 4 * count) &&
      chunks > 0 &&
      chunks <= count &&
      index.length === 16 + step * chunks &&
      rows > 0 &&
      rows <= chunks &&
      map.length === 16 + 12 * rows &&
      sc.getUint32(16) === 1,
    'índice AAC inválido',
  );
  const ranges = topBoxes(file).filter((x) => type(x) === 'mdat');
  const parts = [];
  let sample = 0,
    lastEnd = 0;
  for (let row = 0; row < rows; row++) {
    const p = 16 + 12 * row,
      first = sc.getUint32(p),
      n = sc.getUint32(p + 4);
    const next = row + 1 < rows ? sc.getUint32(p + 12) : chunks + 1;
    ensure(first < next && next <= chunks + 1 && n > 0 && sc.getUint32(p + 8) === 1);
    for (let i = first - 1; i < next - 1; i++) {
      const at = 16 + step * i,
        start = wide ? Number(v.getBigUint64(at)) : v.getUint32(at);
      let end = start;
      ensure(sample + n <= count);
      for (let j = 0; j < n; j++) {
        const length = fixed || sz.getUint32(20 + sample * 4);
        ensure(length > 0);
        end += length;
        sample++;
      }
      ensure(
        start >= lastEnd &&
          ranges.some((x) => {
            const base = x.byteOffset - file.byteOffset;
            return start >= base + header(x) && end <= base + x.length;
          }),
        'bloco AAC fora da mídia',
      );
      parts.push(file.subarray(start, end));
      if (destination !== undefined) {
        if (wide) v.setBigUint64(at, BigInt(destination));
        else v.setUint32(at, destination);
        destination += end - start;
      }
      lastEnd = end;
    }
  }
  ensure(sample === count, 'amostras AAC ausentes');
  return parts;
}

export function restoreMotionMovie(original, encoded) {
  function parse(file) {
    ensure(file.length <= 32 * 1024 * 1024);
    const entries = topBoxes(file);
    const movies = entries.filter((x) => type(x) === 'moov');
    ensure(
      movies.length === 1 && !get(movies[0], 'mvex') && entries.every((x) => size32(x) !== 0),
      'estrutura MP4 incompatível',
    );
    return movies[0];
  }
  const src = parse(original),
    target = parse(encoded),
    input = tracks(src),
    output = tracks(target);
  ensure(!output.audio, 'saída HEVC contém áudio inesperado');
  const mvhd = get(target, 'mvhd'),
    clock = scale(get(src, 'mvhd')),
    hz = scale(mvhd);
  let movie = target,
    media,
    packets;
  if (input.audio) {
    ensure(clock && hz && mvhd.length >= header(mvhd) + 100);
    const track = input.audio.track.slice();
    const sound = tracks(box('moov', [input.video.track, track])).audio;
    packets = audioChunks(sound, original, encoded.length + 8);
    media = box('mdat', packets);
    // Keep the capture movie clock so AAC edit durations are exact. Convert
    // only the new video track's movie-relative fields (never its sample times).
    const video = output.video,
      videoID = scale(video.tk);
    ensure(videoID > 0 && videoID < 0xfffffffe);
    view(sound.tk).setUint32(field(sound.tk), videoID + 1);
    view(mvhd).setUint32(mvhd.length - 4, videoID + 2);
    const ticks = Math.round((duration(video.tk, true) * clock) / hz);
    duration(video.tk, true, ticks);
    const edits = get(video.track, 'edts');
    if (edits) {
      const list = get(edits, 'elst'),
        e = view(list);
      ensure(e.getUint32(12) === 1 && list[8] <= 1 && e.getUint32(list.length - 4) === 65536);
      const len = list[8] ? Number(e.getBigUint64(16)) : e.getUint32(16);
      const converted = Math.round((len * clock) / hz);
      ensure(converted > 0 && converted <= 0xffffffff);
      if (list[8]) e.setBigUint64(16, BigInt(converted));
      else e.setUint32(16, converted);
    }
    view(mvhd).setUint32(field(mvhd), clock);
    duration(mvhd, false, Math.max(ticks, duration(sound.tk, true)));
    movie = box('moov', [...children(target), sound.track]);
  }
  const revised = rebuild(src, movie, { motion: true, originalAudio: true });
  // Retain video chunk offsets even for fast-start encoders.
  target.set([102, 114, 101, 101], 4);
  const out = new Uint8Array(encoded.length + (media?.length || 0) + revised.length);
  out.set(encoded);
  if (media) out.set(media, encoded.length);
  out.set(revised, out.length - revised.length);
  const result = tracks(parse(out));
  if (input.audio) {
    const copied = audioChunks(result.audio, out);
    ensure(
      copied.length === packets.length && packets.every((part, i) => same(part, copied[i])),
      'conteúdo AAC divergente',
    );
    const before = audioTimeline(input.audio, clock),
      after = audioTimeline(result.audio, clock);
    ensure(before.delay === after.delay && before.seconds === after.seconds, 'sincronismo AAC divergente');
  }
  return out;
}
function topBoxes(file) {
  const boxes = [];
  for (let pos = 0; pos < file.length;) {
    ensure(pos + 8 <= file.length && boxes.length < 128);
    const part = file.subarray(pos);
    const size = boxLength(part, part.length);
    boxes.push(part.subarray(0, size));
    pos += size;
  }
  return boxes;
}
