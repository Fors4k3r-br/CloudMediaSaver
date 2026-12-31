export const intervals = [15, 30, 60, 180, 360, 720, 1440];
export const scheduleDefaults = {
  background: false,
  minutes: 15,
  charging: false,
  battery: 0,
  windowed: false,
  from: '22:00',
  until: '06:00',
  notifyEnd: true,
};
export function minutesOfDay(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Escolha um horário válido.');
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}
export function policy(p) {
  const { auto, background, minutes, charging, battery, network, windowed, from, until, notifyEnd } = p;
  if (!intervals.includes(minutes) || ![0, 10, 20, 30, 50].includes(battery))
    throw new Error('Confira a frequência e a bateria.');
  const startMin = windowed ? minutesOfDay(from) : 0,
    endMin = windowed ? minutesOfDay(until) : 0;
  if (windowed && startMin === endMin) throw new Error('Escolha horários diferentes para início e fim.');
  return { auto, background, minutes, charging, battery, network, startMin, endMin, notifyEnd };
}
export function insideWindow(p, date = new Date()) {
  const { startMin: a, endMin: b } = policy(p),
    now = date.getHours() * 60 + date.getMinutes();
  return a === b || (a < b ? now >= a && now < b : now >= a || now < b);
}
export function enabledPairs(pairs, accounts) {
  const ids = new Set(accounts.map((a) => a.id));
  return pairs.filter((f) => f.enabled !== false && ids.has(f.accountId));
}
