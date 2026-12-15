import { describe, expect, test } from 'vitest';
import { splitHostIds, splitHostNames } from './hostIds';

describe('splitHostIds', () => {
  test('ASCII and full-width commas', () => {
    expect(splitHostIds('401,402')).toEqual(['401', '402']);
    expect(splitHostIds('401，402')).toEqual(['401', '402']);
    expect(splitHostIds(null)).toEqual([]);
  });
});

describe('splitHostNames', () => {
  test('keeps empty slots', () => {
    expect(splitHostNames('a，,c')).toEqual(['a', '', 'c']);
  });
});
