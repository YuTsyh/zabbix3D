import { test } from 'node:test';
import assert from 'node:assert';
import {
  filterZabbixItems,
  hasUsableZabbixValue,
  isMissingZabbixValue,
} from './filterZabbixItems.js';

test('keeps normal numeric lastvalue', () => {
  assert.strictEqual(
    hasUsableZabbixValue({ key_: 'system.cpu.util', lastvalue: '12.5', units: '%' }),
    true
  );
});

test('keeps zero as valid value', () => {
  assert.strictEqual(hasUsableZabbixValue({ lastvalue: '0' }), true);
  assert.strictEqual(hasUsableZabbixValue({ lastvalue: 0 }), true);
});

test('drops empty lastvalue', () => {
  assert.strictEqual(isMissingZabbixValue({ lastvalue: '' }), true);
  assert.strictEqual(isMissingZabbixValue({ lastvalue: '   ' }), true);
  assert.strictEqual(isMissingZabbixValue({}), true);
  assert.strictEqual(hasUsableZabbixValue({ lastvalue: '' }), false);
});

test('drops placeholder text', () => {
  for (const v of ['N/A', '-', 'unknown', 'Not Supported', 'no data']) {
    assert.strictEqual(isMissingZabbixValue({ lastvalue: v }), true, v);
  }
});

test('drops not-supported and disabled', () => {
  assert.strictEqual(
    hasUsableZabbixValue({ lastvalue: '10', state: 1 }),
    false
  );
  assert.strictEqual(
    hasUsableZabbixValue({ lastvalue: '10', status: 1 }),
    false
  );
});

test('drops never collected lastclock', () => {
  assert.strictEqual(
    hasUsableZabbixValue({ lastvalue: '1', lastclock: 0 }),
    false
  );
  assert.strictEqual(
    hasUsableZabbixValue({ lastvalue: '1', lastclock: '0' }),
    false
  );
});

test('filterZabbixItems splits and counts', () => {
  const { usable, skipped, counts } = filterZabbixItems([
    { key_: 'a', lastvalue: '1' },
    { key_: 'b', lastvalue: '' },
    { key_: 'c', lastvalue: '2', state: '1' },
    { key_: 'd', lastvalue: '3', status: 1 },
    { key_: 'e', lastvalue: 'N/A' },
    { key_: 'f', lastvalue: '4', lastclock: 1710000000 },
  ]);
  assert.strictEqual(usable.length, 2);
  assert.strictEqual(usable[0].key_, 'a');
  assert.strictEqual(usable[1].key_, 'f');
  assert.strictEqual(skipped.length, 4);
  assert.strictEqual(counts.total, 6);
  assert.strictEqual(counts.usable, 2);
  assert.strictEqual(counts.emptyValue, 2); // '' and N/A
  assert.strictEqual(counts.notSupported, 1);
  assert.strictEqual(counts.disabled, 1);
});
