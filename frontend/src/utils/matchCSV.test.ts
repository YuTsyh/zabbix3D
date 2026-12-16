import { test, expect } from 'vitest';
import { matchCSV } from './matchCSV';

const hosts = ['1','2','3'].map(hostid => ({
  hostid, name: hostid === '1' ? 'a, "b"' : 'duplicate', status: '0', interfaces: [{ ip: '192.0.2.' + hostid }],
}));
test('CSV matches exact host attributes, handles quotes, and never guesses ambiguous or conflicting values', () => {
  const csv = '\uFEFFname,ip\r\n"a, ""b""",\r\nduplicate,\nduplicate,192.0.2.3\n,192.0.2.3\nduplicate,192.0.2.1';
  const result = matchCSV(csv, hosts);
  expect([...result.ids]).toEqual(['1','3']);
  expect(result.skipped).toEqual([3,5,6]);
});
test('malformed CSV is rejected', () => {
  for (const text of ['label\nA', 'hostid,hostid\n1,1', 'hostid\n1,2', 'hostid\n"1']) {
    expect(() => matchCSV(text, hosts)).toThrow();
  }
});
