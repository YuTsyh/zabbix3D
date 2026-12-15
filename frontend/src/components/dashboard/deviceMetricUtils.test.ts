import { describe, expect, test } from 'vitest';
import { formatMetricDisplay } from './deviceMetricUtils';

describe('formatMetricDisplay', () => {
  test('scales bytes to MB/GB with one decimal', () => {
    expect(formatMetricDisplay(1536, 'B')).toBe('1.5 KB');
    expect(formatMetricDisplay(1024 * 1024 * 1.5, 'B')).toBe('1.5 MB');
    expect(formatMetricDisplay(1024 ** 3 * 2.3, 'B')).toBe('2.3 GB');
  });

  test('scales Bps and bps', () => {
    expect(formatMetricDisplay(2048, 'Bps')).toBe('2.0 KBps');
    expect(formatMetricDisplay(1_500_000, 'bps')).toBe('1.5 Mbps');
  });

  test('leaves non-byte units alone (keeps raw string form)', () => {
    expect(formatMetricDisplay('12.34', 'ms')).toBe('12.34 ms');
    expect(formatMetricDisplay(88.5, '%')).toBe('88.5 %');
  });

  test('handles non-numeric values', () => {
    expect(formatMetricDisplay('N/A', 'B')).toBe('N/A B');
  });
});
