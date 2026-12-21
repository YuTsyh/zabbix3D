import { expect, test } from 'vitest';
import { snapSheet } from './sheetMotion';

test('slow drag and release after a pause settle at the nearest edge', () => {
  expect(snapSheet(740, 362, 110, .15, 110)).toBe('peek');
  expect(snapSheet(740, 362, 290, 0, 290)).toBe('half');
  expect(snapSheet(740, 362, 560, .1, 198)).toBe('full');
  expect(snapSheet(740, 362, 300, 0, -440)).toBe('half');
});

test('short flick moves one stop and ignores jitter or a late reversal', () => {
  expect(snapSheet(740, 362, 45, 3, 45)).toBe('half');
  expect(snapSheet(740, 362, 680, -3, -60)).toBe('half');
  expect(snapSheet(740, 362, 415, .7, 53)).toBe('full');
  expect(snapSheet(740, 362, 317, -.7, -45)).toBe('peek');
  expect(snapSheet(740, 362, 370, 1.3, 8)).toBe('half');
  expect(snapSheet(740, 362, 460, -1, 98)).toBe('half');
});

test('a long quick throw can skip a stop in either direction', () => {
  expect(snapSheet(740, 362, 350, 1.4, 350)).toBe('full');
  expect(snapSheet(740, 362, 365, -1.4, -375)).toBe('peek');
});
