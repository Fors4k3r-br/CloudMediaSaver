/** Extrai o bloco EXIF (data, GPS) e redefine a orientação, já aplicada pelo canvas. */
export function extractExif(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let p = 2; p + 10 < bytes.length && bytes[p] === 0xff && bytes[p + 1] !== 0xda;) {
    const len = v.getUint16(p + 2);
    if (bytes[p + 1] === 0xe1 && v.getUint32(p + 4) === 0x45786966) {
      const seg = bytes.slice(p, p + 2 + len),
        s = new DataView(seg.buffer),
        t = 10;
      const le = s.getUint16(t) === 0x4949,
        ifd = t + s.getUint32(t + 4, le);
      for (let i = 0; i < s.getUint16(ifd, le); i++) {
        const e = ifd + 2 + i * 12;
        if (s.getUint16(e, le) === 0x0112) s.setUint16(e + 8, 1, le);
      }
      return seg;
    }
    p += 2 + len;
  }
  return null;
}

/** Só JPEG é comprimido; o original nunca é alterado. */
export async function compressPhoto(file, { mp = 16, jpeg = 85 } = {}) {
  if (file.type !== 'image/jpeg') return file;
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, Math.sqrt((mp * 1e6) / (image.width * image.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(image.width * scale);
  canvas.height = Math.floor(image.height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', jpeg / 100));
  if (!blob) throw new Error('Falha ao comprimir');
  const exif = extractExif(new Uint8Array(await file.arrayBuffer()));
  const out = exif ? new Blob([blob.slice(0, 2), exif, blob.slice(2)], { type: blob.type }) : blob;
  return out.size < file.size ? out : file;
}
