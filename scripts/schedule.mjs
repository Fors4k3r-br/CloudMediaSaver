import assert from 'node:assert/strict';
import { scheduleDefaults, policy, insideWindow, enabledPairs, intervals } from '../src/schedule.js';
const base = { ...scheduleDefaults, auto: true, network: 'wifi', windowed: true };
assert.equal(policy(base).background, false);
for (const minutes of intervals) assert.equal(policy({ ...base, minutes }).minutes, minutes);
for (const bad of [{ minutes: 10 }, { from: '24:00' }, { until: '22:00' }, { battery: 99 }])
  assert.throws(() => policy({ ...base, ...bad }));
for (const [h, m, value] of [
  [21, 59, false],
  [22, 0, true],
  [0, 0, true],
  [5, 59, true],
  [6, 0, false],
])
  assert.equal(insideWindow(base, new Date(2026, 11, 31, h, m)), value);
const day = { ...base, from: '08:00', until: '18:00' };
assert.equal(insideWindow(day, new Date(2026, 11, 31, 12)), true);
assert.equal(insideWindow(day, new Date(2026, 11, 31, 18)), false);
assert.ok(insideWindow({ ...day, windowed: false }));
assert.deepEqual(
  enabledPairs([{ accountId: 'a' }, { accountId: 'a', enabled: false }, { accountId: 'b' }], [{ id: 'a' }]),
  [{ accountId: 'a' }],
);
assert.equal(policy({ ...base, token: 'never' }).token, undefined);
console.log('Agendamento, horários, limites e seleção de pastas OK');
