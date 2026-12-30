import assert from 'node:assert/strict';
import { APP_VERSION, APP_BUILD, CHANGELOG } from '../changelog.js';
assert.equal(CHANGELOG[0].version, APP_VERSION);
assert.equal(CHANGELOG[0].build, APP_BUILD);
CHANGELOG.slice(1).forEach((entry, i) => assert.ok(entry.build < CHANGELOG[i].build));
console.log('Versão e build: OK');
