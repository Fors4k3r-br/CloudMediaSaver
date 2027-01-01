import { motionInputPlan, restoreVideoDates } from './mp4Dates.js';

export const motionProfiles = {
  high: { label: 'Alta qualidade', jpeg: 95, height: 1080, mbps: 7, audioKbps: 128 },
  balanced: { label: 'Equilibrado', jpeg: 90, height: 1080, mbps: 4, audioKbps: 96 },
  optimized: { label: 'Otimizado', jpeg: 88, height: 720, mbps: 2.5, audioKbps: 96 },
  economy: { label: 'Econômico', jpeg: 85, height: 720, mbps: 1.5, audioKbps: 64 },
};
export const motionProfile = (prefs) =>
  Object.hasOwn(motionProfiles, prefs.motionProfile) ? prefs.motionProfile : 'balanced';

function check(ok) {
  if (!ok) throw new Error('Foto em movimento incompatível ou incompleta');
}
const decoder = new TextDecoder();
const text = (data, offset, length) => decoder.decode(data.subarray(offset, offset + length));
const view = (data) => new DataView(data.buffer, data.byteOffset, data.byteLength);

// Samsung JPEG + XMP Container + SEF. Only accept the layout we can rebuild.
export function parseMotion(data) {
  const v = view(data),
    u32 = (p) => v.getUint32(p, true);
  const n = data.length;
  check(n > 64 && v.getUint16(0) === 0xffd8 && text(data, n - 4, 4) === 'SEFT');
  const head = n - 8 - u32(n - 8);
  check(head > 0 && text(data, head, 4) === 'SEFH');
  const count = u32(head + 8);
  check(count > 0 && count <= 5 && head + 12 + count * 12 === n - 8);
  const blocks = [],
    names = new Set();
  for (let i = 0; i < count; i++) {
    const index = head + 12 + i * 12,
      start = head - u32(index + 4),
      end = start + u32(index + 8);
    check(start > 2 && end <= head && start + 8 < end && u32(start) === u32(index));
    const len = u32(start + 4),
      offset = start + 8 + len;
    check(len <= 40 && offset < end);
    const name = text(data, start + 8, len);
    check(
      !names.has(name) &&
        [
          'MotionPhoto_Data',
          'Image_UTC_Data',
          'MCC_Data',
          'Camera_Scene_Info',
          'Camera_Capture_Mode_Info',
        ].includes(name),
    );
    names.add(name);
    blocks.push({ name, start, end, offset, index });
  }
  blocks.sort((a, b) => a.start - b.start);
  blocks.forEach((b, i) => check(b.end === (blocks[i + 1]?.start ?? head)));
  const motion = blocks[0];
  const { start, offset, end } = motion;
  check(
    motion.name === 'MotionPhoto_Data' &&
      v.getUint16(start - 2) === 0xffd9 &&
      text(data, offset + 4, 4) === 'ftyp' &&
      end - offset <= 32 * 1024 * 1024,
  );
  let pos = 2,
    digits,
    width,
    height,
    exif = false,
    body;
  while (pos + 4 < start) {
    check(data[pos] === 255);
    const tag = data[pos + 1],
      next = pos + 2 + v.getUint16(pos + 2);
    check(next > pos + 3 && next <= start);
    if (tag < 224) body ??= pos;
    if (tag >= 224) {
      check(!body && ([225, 228].includes(tag) || (tag === 235 && v.getUint32(pos + 2) === 0x40000)));
      if (tag === 225 && text(data, pos + 4, 6) === 'Exif\0\0') {
        check(!exif);
        exif = true;
      } else if (tag === 225) {
        const xml = text(data, pos + 4, next - pos - 4);
        const matches = [...xml.matchAll(/Item:Length="(\d+)"/g)];
        check(
          !digits &&
            xml.startsWith('http://ns.adobe.com/xap/1.0/\0') &&
            xml.includes('GCamera:MotionPhoto="1"') &&
            xml.includes('Item:Semantic="MotionPhoto"') &&
            xml.includes('Item:Padding="24"') &&
            !/gainmap|depth|portrait|microvideo|hdr/i.test(xml) &&
            matches.length === 1 &&
            Number(matches[0][1]) === n - offset,
        );
        const prefix = xml.slice(0, matches[0].index) + 'Item:Length="';
        digits = { at: pos + 4 + new TextEncoder().encode(prefix).length, length: matches[0][1].length };
      }
    }
    if (tag === 192 || tag === 194) {
      height = v.getUint16(pos + 5);
      width = v.getUint16(pos + 7);
    }
    if (tag === 218) break;
    pos = next;
  }
  check(exif && digits && width && height && width * height <= 26000000 && data[pos + 1] === 218);
  return { ...motion, head, body, digits, width, height };
}

// Strip the APP headers before decoding to avoid applying EXIF rotation twice.
async function encodeStill(raw, photo, quality) {
  const image = await createImageBitmap(raw);
  const canvas = document.createElement('canvas');
  try {
    check(image.width === photo.width && image.height === photo.height);
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality / 100));
    check(blob?.type === 'image/jpeg');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    image.close();
    canvas.width = canvas.height = 0;
  }
}

export async function assembleMotion(data, photo, movie, quality, encode = encodeStill) {
  const { start, offset, end, head, index, body, digits } = photo;
  const raw = new Blob([data.subarray(0, 2), data.subarray(body, start)], { type: 'image/jpeg' });
  const jpeg = await encode(raw, photo, quality);
  const v = view(jpeg);
  check(v.getUint16(0) === 0xffd8 && v.getUint16(jpeg.length - 2) === 0xffd9);
  let p = 2;
  while (jpeg[p] === 255 && jpeg[p + 1] >= 224 && jpeg[p + 1] <= 239) p += 2 + v.getUint16(p + 2);
  check(jpeg[p] === 255 && p < jpeg.length - 2);
  const pixels = jpeg.length - p < start - body ? jpeg.subarray(p) : data.subarray(body, start);
  const header = new Uint8Array(data.subarray(0, body)),
    tail = new Uint8Array(data.subarray(end));
  const length = String(movie.size + tail.length);
  check(length.length <= digits.length && movie.size > 0);
  const attribute = 'Item:Length="';
  header.set(
    new TextEncoder().encode(' '.repeat(digits.length - length.length) + attribute + length),
    digits.at - attribute.length,
  );
  view(tail).setUint32(index - end + 4, head - end + movie.size + offset - start, true);
  view(tail).setUint32(index - end + 8, movie.size + offset - start, true);
  const result = new Blob([header, pixels, data.subarray(start, offset), movie, tail], {
    type: 'image/jpeg',
  });
  const rebuilt = parseMotion(new Uint8Array(await result.arrayBuffer()));
  check(
    rebuilt.end - rebuilt.offset === movie.size &&
      rebuilt.width === photo.width &&
      rebuilt.height === photo.height,
  );
  return result;
}

export async function compressMotion(file, data, uri, id, video, source, checkpoint) {
  let input,
    output,
    phase = 'Leitura Samsung',
    trace = '',
    retryable = false;
  try {
    const photo = parseMotion(data);
    const { offset, end } = photo,
      target = motionProfiles[id];
    const original = file.slice(offset, end);
    phase = 'Preparação MP4';
    retryable = true;
    const { patches, delay } = await motionInputPlan(original, checkpoint);
    trace = 'Início do áudio ' + (delay * 1000).toFixed(2) + ' ms';
    const hash = await crypto.subtle.digest('SHA-256', data.subarray(offset, end));
    const digest = btoa(String.fromCharCode(...new Uint8Array(hash)));
    input = await video.motionInput({ uri, offset, length: end - offset, digest, patches });
    await checkpoint();
    phase = 'Codificação HEVC';
    output = await video.compress({ uri: input.uri, ...target, motion: true });
    if (!output.uri || !output.size || output.size >= original.size)
      return { blob: file, reason: 'Original • vídeo já compacto' };
    await checkpoint();
    phase = 'Sincronismo AAC';
    const alignment = await video.audioDelay({ uri: input.uri, converted: output.uri, motion: true });
    trace = alignment.rate
      ? trace + ' • compensação AAC ' + ((alignment.samples * 1000) / alignment.rate).toFixed(2) + ' ms'
      : 'Sem áudio na origem';
    phase = 'Validação MP4';
    const fixed = await restoreVideoDates(original, source(output.uri, output.size), checkpoint, {
      ...alignment,
      motion: true,
    });
    if (fixed.trimmedBlocks) {
      const removed = ((fixed.trimmedBlocks * 1024000) / alignment.rate).toFixed(2).replace('.', ',');
      trace += ' • ' + fixed.trimmedBlocks + ' blocos AAC silenciosos removidos (' + removed + ' ms)';
    }
    const chunks = [];
    for (let i = 0; i < fixed.size; i += 524288) {
      await checkpoint();
      chunks.push(await fixed.slice(i, Math.min(i + 524288, fixed.size)));
    }
    phase = 'Reconstrução JPEG e SEF';
    const result = await assembleMotion(data, photo, new Blob(chunks), target.jpeg);
    if (result.size >= file.size) return { blob: file, reason: 'Original • sem economia de espaço' };
    const preview = await createImageBitmap(result);
    preview.close();
    return {
      blob: result,
      outcome: 'motion',
      reason: 'Movimento preservado • ' + target.label + ' • ' + trace,
    };
  } catch (error) {
    // A pause, a network interruption or cancellation must still stop the upload.
    await checkpoint();
    return {
      blob: file,
      outcome: 'safety',
      retryable,
      reason: ['Original por segurança', motionProfiles[id]?.label, phase, error.message, trace]
        .filter(Boolean)
        .join(' • '),
    };
  } finally {
    for (const temp of [input, output]) if (temp?.uri) await video.remove({ uri: temp.uri }).catch(() => {});
  }
}
