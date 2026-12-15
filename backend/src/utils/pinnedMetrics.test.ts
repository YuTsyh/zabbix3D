import { test } from 'node:test';
import assert from 'node:assert';
import { parsePinnedMetricKeys, serializePinnedMetricKeys } from './pinnedMetrics.js';

test('parsePinnedMetricKeys from array and JSON string', () => {
  assert.deepStrictEqual(parsePinnedMetricKeys(['a', 'b']), ['a', 'b']);
  assert.deepStrictEqual(parsePinnedMetricKeys('["x","y"]'), ['x', 'y']);
  assert.deepStrictEqual(parsePinnedMetricKeys(null), []);
  assert.deepStrictEqual(parsePinnedMetricKeys(''), []);
  assert.deepStrictEqual(parsePinnedMetricKeys('not-json'), []);
});

test('dedupe and trim', () => {
  assert.deepStrictEqual(parsePinnedMetricKeys([' a ', 'a', '', 'b']), ['a', 'b']);
});

test('serializePinnedMetricKeys', () => {
  assert.strictEqual(serializePinnedMetricKeys([]), null);
  assert.strictEqual(serializePinnedMetricKeys(['k1']), '["k1"]');
});
