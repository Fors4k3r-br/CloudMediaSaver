import assert from 'node:assert/strict';
import {createConflictPolicy} from '../src/conflictPolicy.js';

for (const action of ['keep','copy','replace']) {
  let calls = 0;
  const ask = async () => { calls++; return { action, applyAll: true }; };
  const choose = createConflictPolicy(ask);
  for (const path of ['A/1', 'B/2', 'B/3']) assert.equal(await choose(path,{eTag:path}),action);
  assert.equal(calls,1);
  await createConflictPolicy(ask)('A/4',{eTag:'4'});
  assert.equal(calls,2);
}
const choices = [
  {action:'keep',applyAll:false}, {action:'copy',applyAll:false},
  {action:'replace',applyAll:true}, {action:'keep',applyAll:false}
];
const choose = createConflictPolicy(async () => choices.shift());
assert.equal(await choose('a',{}),'keep');
assert.equal(await choose('b',{}),'copy');
assert.equal(await choose('c',{eTag:'c'}),'replace');
assert.equal(await choose('d',{}),'keep');
assert.equal(await choose('e',{eTag:'e'}),'replace');
console.log('Conflitos individuais, em lote, sem eTag e reinício: OK');
