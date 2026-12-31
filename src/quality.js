export const profiles = {
  original: ['Original', 'Sem recompressão'],
  high: ['Alta qualidade', 'Até 24 MP • JPEG 95%', 24, 95],
  balanced: ['Equilibrado', 'Até 16 MP • JPEG 90%', 16, 90],
  economy: ['Econômico', 'Até 12 MP • JPEG 85%', 12, 85],
  custom: ['Personalizado', 'Definir resolução e qualidade'],
};
export function quality(pair) {
  if (pair.quality) return { ...pair.quality };
  return pair.saver
    ? { photo: 'custom', mp: 16, jpeg: 85, video: 'hd' }
    : { photo: 'original', video: 'original' };
}
export function limits(q) {
  const [, , mp = q.mp, jpeg = q.jpeg] = profiles[q.photo];
  return { mp, jpeg };
}
export const videoOptions = {
  original: ['Original', 'Sem recompressão'],
  hd: ['Economia de espaço', 'Reduzir vídeos maiores para Full HD'],
};
export function qualityLabel(q) {
  return (
    'Fotos · ' +
    (q.photo === 'custom' ? q.mp + ' MP / ' + q.jpeg + '%' : profiles[q.photo][0]) +
    ' • Vídeos · ' +
    (q.video === 'original' ? 'Original' : '1080p')
  );
}

export function variant(profile, mime) {
  if (mime.startsWith('video/')) return profile.video === 'hd' ? 'hd-lanczos-v1' : 'original';
  if (mime !== 'image/jpeg' || profile.photo === 'original') return 'original';
  const { mp, jpeg } = limits(profile);
  return 'jpeg-v2-' + mp + '-' + jpeg;
}
