import { expect, test, vi } from 'vitest';
import { createDeferredNameplate } from './nameplateAsset';

test('defer inactive masks, rasterize once when visible, then release exact asset', () => {
  const baseline = { width: 900 };
  const edited = { width: 945 };
  const asset = createDeferredNameplate<typeof baseline, { dispose(): void }>();
  const original = { dispose: vi.fn() };
  const rasterize = vi.fn(() => original);
  expect(asset.peek(baseline)).toBeNull();
  expect(rasterize).not.toHaveBeenCalled();
  expect(asset.reveal(baseline, rasterize)).toBe(original);
  expect(asset.reveal(baseline, rasterize)).toBe(original);
  expect(rasterize).toHaveBeenCalledTimes(1);
  expect(asset.peek(edited)).toBeNull();
  expect(original.dispose).not.toHaveBeenCalled();
  const replacement = { dispose: vi.fn() };
  expect(asset.reveal(edited, () => replacement)).toBe(replacement);
  expect(original.dispose).toHaveBeenCalledTimes(1);
  asset.clear();
  asset.clear();
  expect(replacement.dispose).toHaveBeenCalledTimes(1);
  expect(asset.peek(edited)).toBeNull();
});

test('a failed raster does not dispose the last available label or cache the failure', () => {
  const before = {}, after = {};
  const asset = createDeferredNameplate<object, { dispose(): void }>();
  const old = asset.reveal(before, () => ({ dispose: vi.fn() }));
  expect(() => asset.reveal(after, () => { throw new Error('paint failed'); })).toThrow('paint failed');
  expect(asset.peek(before)).toBe(old);
  expect(asset.peek(after)).toBeNull();
  expect(old.dispose).not.toHaveBeenCalled();
});
