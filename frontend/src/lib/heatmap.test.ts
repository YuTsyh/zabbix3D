import { expect, test } from 'vitest';
import { heatColor, heatStops } from './heatmap';

test('3D load colors interpolate between the displayed legend stops', () => {
  expect(heatStops.map(heatColor)).toEqual(['#2563eb', '#06b6d4', '#34d399', '#fbbf24', '#ef4444']);
  expect(heatColor(12.5)).toBe('#168de0');
  expect(heatColor(87.5)).toBe('#f58234');
  expect(heatColor(-1)).toBe('#2563eb');
  expect(heatColor(102)).toBe('#ef4444');
});

test('missing samples have a distinct neutral color even when the load is zero elsewhere', () => {
  for (const value of [null, NaN, Infinity, -Infinity]) expect(heatColor(value)).toBe('#64748b');
  expect(heatColor(0)).not.toBe(heatColor(null));
});
