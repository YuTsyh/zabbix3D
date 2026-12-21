import { describe, expect, it } from 'vitest';
import {
  filterZabbixHostsBySearch,
  hostMatchesSearch,
  normalizeSearchText,
  tokenizeSearchQuery,
} from './zabbixHostSearch';

const sample = [
  { hostid: '301', host: 'labnode8.example.invalid', name: 'LabNode8 (192.0.2.35)' },
  { hostid: '401', host: 'Zabbix server', name: 'Zabbix server' },
  { hostid: '302', host: '192.0.2.31', name: '192.0.2.31 (LabNode6)' },
];

describe('zabbixHostSearch', () => {
  it('normalizes full-width digits', () => {
    expect(normalizeSearchText('ＬａｂＮｏｄｅ８')).toContain('labnode8');
  });

  it('tokenizes multi-word and punctuation', () => {
    expect(tokenizeSearchQuery('LabNode  35')).toEqual(['labnode', '35']);
    expect(tokenizeSearchQuery('labnode,35')).toEqual(['labnode', '35']);
  });

  it('matches visible name even when technical host differs', () => {
    // Old bug: host || name only used technical host
    expect(
      hostMatchesSearch(
        { hostid: '1', host: 'uuid-abc', name: 'My Web VM' },
        'Web'
      )
    ).toBe(true);
    expect(
      hostMatchesSearch(
        { hostid: '1', host: 'uuid-abc', name: 'My Web VM' },
        'uuid'
      )
    ).toBe(true);
  });

  it('matches multi-token across name and id', () => {
    expect(hostMatchesSearch(sample[0], 'LabNode 35')).toBe(true);
    expect(hostMatchesSearch(sample[0], '301')).toBe(true);
    expect(hostMatchesSearch(sample[0], 'labnode8')).toBe(true);
    expect(hostMatchesSearch(sample[0], 'nomatch')).toBe(false);
  });

  it('empty query returns all', () => {
    expect(filterZabbixHostsBySearch(sample, '').length).toBe(3);
    expect(filterZabbixHostsBySearch(sample, '   ').length).toBe(3);
  });

  it('filters list', () => {
    expect(filterZabbixHostsBySearch(sample, 'zabbix').map((h) => h.hostid)).toEqual(['401']);
    expect(filterZabbixHostsBySearch(sample, '2.31').map((h) => h.hostid)).toEqual(['302']);
  });
});

it('finds one host by display alias, original visible name, technical name or ID', () => {
  const host = { hostid: '705', name: 'Compute A', host: 'node.example.invalid', alias: '業務主機 VM-01' };
  for (const query of ['業務', 'vm-01', 'compute', 'node', '705', '業務 compute 705']) {
    expect(filterZabbixHostsBySearch([host], query)).toEqual([host]);
  }
});
