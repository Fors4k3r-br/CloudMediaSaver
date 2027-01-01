import { specialPhoto } from './protection.js';
// Os offsets TIFF são relativos ao início do cabeçalho TIFF, não ao início do JPEG.
function fixExif(seg, width, height) {
  const view = new DataView(seg.buffer, seg.byteOffset, seg.byteLength);
  const t = 10,
    le = view.getUint16(t) === 0x4949;
  const u16 = (p) => view.getUint16(p, le),
    u32 = (p) => view.getUint32(p, le);
  if (![0x4949, 0x4d4d].includes(u16(t)) || u16(t + 2) !== 42) throw new Error('TIFF inválido');
  function directory(offset, main) {
    const base = t + offset,
      n = u16(base);
    if (offset < 8 || base + 2 + n * 12 > seg.length) throw new Error('EXIF incompleto');
    for (let i = 0; i < n; i++) {
      const entry = base + 2 + 12 * i,
        tag = u16(entry),
        type = u16(entry + 2);
      if (u32(entry + 4) !== 1) continue;
      if (main && tag === 0x8769 && type === 4) {
        directory(u32(entry + 8), false);
        continue;
      }
      // Não alterar IFD1 (miniatura), GPS nem MakerNote.
      const value =
        main && tag === 0x112
          ? 1
          : tag === (main ? 0x100 : 0xa002)
            ? width
            : tag === (main ? 0x101 : 0xa003)
              ? height
              : null;
      if (!value) continue;
      if (type === 3) view.setUint16(entry + 8, value, le);
      if (type === 4) view.setUint32(entry + 8, value, le);
    }
  }
  directory(u32(t + 4), true);
  return seg;
}
function metadata(bytes, width, height) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const segments = [];
  let exif = null;
  for (let p = 2; p + 3 < bytes.length && bytes[p] === 255;) {
    if (bytes[p + 1] === 255) {
      p++;
      continue;
    }
    const marker = bytes[p + 1];
    if (marker === 218 || marker === 217) break;
    const len = view.getUint16(p + 2),
      end = p + 2 + len;
    if (len < 2 || end > bytes.length) throw new Error('Segmento JPEG inválido');
    if (marker === 225 && len >= 8 && view.getUint32(p + 4) === 0x45786966 && view.getUint16(p + 8) === 0) {
      exif = fixExif(bytes.slice(p, end), width, height);
      segments.push(exif);
    } else if (marker === 228) segments.push(bytes.slice(p, end));
    p = end;
  }
  return { segments, exif };
}
export function extractExif(bytes, width, height) {
  return metadata(bytes, width, height).exif;
}

// Somente SEF independente, com offsets relativos ao próprio bloco e registros conhecidos.
function samsungTail(bytes) {
  const n = bytes.length;
  const v = new DataView(bytes.buffer, bytes.byteOffset, n);
  if (n < 24 || v.getUint32(n - 4) !== 0x53454654) return [];
  const read = (p) => v.getUint32(p, true);
  const head = n - 8 - read(n - 8);
  if (head < 2 || v.getUint32(head) !== 0x53454648) return [];
  const count = read(head + 8);
  if (!count || head + 12 + count * 12 !== n - 8) return [];
  const allowed = ['Image_UTC_Data', 'MCC_Data', 'Camera_Scene_Info', 'Camera_Capture_Mode_Info'];
  let start = head,
    utc = false;
  for (let i = 0; i < count; i++) {
    const at = head + 12 + i * 12,
      offset = head - read(at + 4),
      size = read(at + 8);
    if (offset < 2 || size < 9 || offset + size > head || read(offset) !== read(at)) return [];
    const len = read(offset + 4);
    if (len > 64 || len + 8 >= size) return [];
    const key = new TextDecoder().decode(bytes.subarray(offset + 8, offset + 8 + len));
    if (!allowed.includes(key)) return [];
    if (key === 'Image_UTC_Data') utc = true;
    start = Math.min(start, offset);
  }
  return utc && v.getUint16(start - 2) === 0xffd9 ? [bytes.slice(start)] : [];
}
export function withMetadata(bytes, blob, width, height) {
  const { segments } = metadata(bytes, width, height);
  return new Blob([blob.slice(0, 2), ...segments, blob.slice(2), ...samsungTail(bytes)], {
    type: 'image/jpeg',
  });
}
/** Só JPEG é comprimido; o original nunca é alterado. */
export async function compressPhoto(file, { mp = 16, jpeg = 85, allowSpecial = false, bytes } = {}) {
  if (file.type !== 'image/jpeg') return file;
  bytes ??= new Uint8Array(await file.arrayBuffer());
  if (!allowSpecial && specialPhoto(bytes)) return file;
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, Math.sqrt((mp * 1e6) / (image.width * image.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(image.width * scale);
  canvas.height = Math.floor(image.height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', jpeg / 100));
  if (!blob) throw new Error('Falha ao comprimir');
  const out = withMetadata(bytes, blob, canvas.width, canvas.height);
  return out.size < file.size ? out : file;
}
