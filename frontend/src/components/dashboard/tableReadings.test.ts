import { expect, test } from 'vitest';
import { compile, draft, formatReading, parseCell, presets } from './tableReadings';

const name = 'vmware.hv.datastore.size[{$VMWARE.URL},{$VMWARE.HV.UUID},sample';
const items = [
  { key: name + ']', value: String(3 * 2 ** 40), name: 'Store A: Total capacity', units: 'B' },
  { key: name + ',pfree]', value: '35.6861', name: 'Store A: Free space', units: '%' },
  { key: 'vfs.fs.size[/data,pused]', value: '0', name: 'Data', units: '%' },
  { key: 'vfs.fs.size[/,pused]', value: '31.2', name: 'Root', units: '%' },
];

test('search presets match the complete datastore key and preserve free percentages', () => {
  const [pools, mounts] = presets(items, true);
  expect(pools.rows[0][0]).toEqual('Store A');
  expect(mounts.headers).toEqual(['/data', 'root']);
  const result = compile([pools,mounts], ['demo'], items, []);
  expect(result.issues).toEqual([]);
  expect(result.tables[0].rows[0][2]).toEqual([{ key: items[1].key }]);
  expect(result.tables.map(draft)).toEqual([pools, mounts]);
  expect(items.map(i => formatReading(i,4))).toEqual(['3 TB','35.6861 %','0 %','31.2 %']);
  expect(formatReading(null,4)).toBe('—');
});

test('scopes pasted last expressions to this host and supports composite cells', () => {
  const keys = new Set(items.map(i => i.key));
  const cell = 'Pool: {?last(/example/' + items[1].key + ')} / {?last(//' + items[0].key + ')}';
  expect(parseCell(cell,['example'],keys)).toEqual(['Pool: ', { key: items[1].key }, ' / ', { key: items[0].key }]);
  expect(parseCell('{?last(/example/vfs.fs.size[/data,pused])}', ['example'], keys)).toEqual([{key: items[2].key}]);
  expect(parseCell(cell, ['different'], keys)).toBe('host');
  expect(parseCell('{?last(//missing)}', [], keys)).toBe('unknown');
  expect(parseCell('{?avg(//test)}', [], keys)).toBe('invalid');
  expect(parseCell('{?last(//system.test["x)}"])}', [], new Set(['system.test["x)}"]']))).toEqual([{ key: 'system.test["x)}"]' }]);
});
