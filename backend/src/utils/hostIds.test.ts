import { test } from 'node:test';
import assert from 'node:assert';
import {
  joinHostIds,
  joinHostNames,
  splitHostIds,
  splitHostNames,
  HOST_NAME_SEP,
} from './hostIds.js';

test('splitHostIds handles ASCII and full-width commas', () => {
  assert.deepStrictEqual(splitHostIds('401,402'), ['401', '402']);
  assert.deepStrictEqual(splitHostIds('401，402'), ['401', '402']);
  assert.deepStrictEqual(splitHostIds('  a , b ， c  '), ['a', 'b', 'c']);
  assert.deepStrictEqual(splitHostIds(null), []);
  assert.deepStrictEqual(splitHostIds(''), []);
});

test('splitHostNames keeps empty slots for index alignment (legacy comma)', () => {
  assert.deepStrictEqual(splitHostNames('nodeB,vm1,vm2'), ['nodeB', 'vm1', 'vm2']);
  assert.deepStrictEqual(splitHostNames('nodeB， ,vm2'), ['nodeB', '', 'vm2']);
});

test('join/split host names with ;; preserves commas inside names', () => {
  const joined = joinHostNames(['Node B, lab A', 'vm-web', 'vm-db']);
  assert.ok(joined.includes(HOST_NAME_SEP));
  assert.deepStrictEqual(splitHostNames(joined), ['Node B, lab A', 'vm-web', 'vm-db']);
  assert.strictEqual(joinHostIds(['302', '303']), '302,303');
});
