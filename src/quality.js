export const profiles = {
  original: ['Original', 'Sem recompressão'],
  high: ['Alta qualidade', 'Até 24 MP • JPEG 95%', 24, 95],
  balanced: ['Equilibrado', 'Até 16 MP • JPEG 90%', 16, 90],
  economy: ['Econômico', 'Até 12 MP • JPEG 85%', 12, 85],
  custom: ['Personalizado', 'Definir resolução e qualidade'],
};
export function quality(pair) {
  if (pair.quality) return normalizeQuality(pair.quality);
  return pair.saver
    ? { photo: 'custom', mp: 16, jpeg: 85, video: 'balanced' }
    : { photo: 'original', video: 'original' };
}
export function limits(q) {
  const [, , mp = q.mp, jpeg = q.jpeg] = profiles[q.photo];
  return { mp, jpeg };
}
export const videoOptions = {
  original: ['Original', 'Sem recompressão'],
  high: ['Alta qualidade', 'Até 4K • 35 Mbps', 2160, 35],
  balanced: ['Equilibrado', 'Até Full HD • 12 Mbps', 1080, 12],
  optimized: ['Otimizado', 'Full HD • 5 Mbps • AAC 128 kbps', 1080, 5],
  economy: ['Econômico', 'HD • 2,5 Mbps • AAC 96 kbps', 720, 2.5],
  custom: ['Personalizado', 'Definir resolução e taxa de bits'],
};
export function normalizeQuality(q) {
  return {
    ...q,
    video: q.video === 'hd' ? 'balanced' : Object.hasOwn(videoOptions, q.video) ? q.video : 'original',
  };
}
export function videoLimits(profile) {
  const q = normalizeQuality(profile);
  if (q.video === 'original') return null;
  const [, , height = q.videoHeight, mbps = q.videoMbps] = videoOptions[q.video];
  if (q.video === 'economy') return { height, mbps, audioKbps: 96 };
  if (![480, 720, 1080, 1440, 2160].includes(height) || !Number.isInteger(mbps) || mbps < 1 || mbps > 100)
    throw new Error('Perfil de vídeo inválido');
  if (q.video === 'optimized') return { height, mbps, audioKbps: 128 };
  if (q.video === 'custom' && q.audioKbps) {
    if (![64, 96, 128, 160, 192, 256].includes(q.audioKbps)) throw new Error('Áudio inválido');
    return { height, mbps, audioKbps: q.audioKbps };
  }
  return { height, mbps };
}
export function videoLabel(profile) {
  const q = normalizeQuality(profile);
  return q.video === 'custom'
    ? q.videoHeight + 'p / ' + q.videoMbps + ' Mbps' + (q.audioKbps ? ' • AAC ' + q.audioKbps + ' kbps' : '')
    : videoOptions[q.video][0];
}
export function qualityLabel(q) {
  return (
    'Fotos · ' +
    (q.photo === 'custom' ? q.mp + ' MP / ' + q.jpeg + '%' : profiles[q.photo][0]) +
    ' • Vídeos · ' +
    videoLabel(q)
  );
}

export function variant(profile, mime) {
  if (mime.startsWith('video/')) {
    const target = videoLimits(profile);
    if (target?.audioKbps)
      return (
        'mp4-sync-v3-' +
        normalizeQuality(profile).video +
        '-' +
        target.height +
        '-' +
        target.mbps +
        '-aac' +
        target.audioKbps
      );
    return target ? 'mp4-dates-v2-' + target.height + '-' + target.mbps : 'original';
  }
  if (mime !== 'image/jpeg' || profile.photo === 'original') return 'original';
  const { mp, jpeg } = limits(profile);
  return 'jpeg-v2-' + mp + '-' + jpeg;
}
