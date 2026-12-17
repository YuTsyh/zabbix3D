import { expect, test, vi } from 'vitest';
import { createRackTexturePool } from './rackTextures';

test('50 equal racks share a rail per theme and a shadow across themes', async () => {
  const pool = createRackTexturePool<{dispose: () => void}>();
  const allocate = vi.fn(() => ({dispose: vi.fn()}));
  const racks = Array.from({length:50}, () => {
    const rail = pool.get('rail/dark/42', allocate);
    const shadow = pool.get('shadow', allocate);
    return { rail,shadow,releaseRail:pool.retain(rail),releaseShadow:pool.retain(shadow) };
  });
  expect(allocate).toHaveBeenCalledTimes(2);
  const light = racks.map(() => {
    const entry = pool.get('rail/light/42', allocate);
    return {entry,release:pool.retain(entry)};
  });
  expect(allocate).toHaveBeenCalledTimes(3);
  racks.slice(0,49).forEach(x => {x.releaseRail();x.releaseShadow();});
  await Promise.resolve();
  const dark = racks[49];
  expect(dark.rail.value.dispose).not.toHaveBeenCalled();
  expect(dark.shadow.value.dispose).not.toHaveBeenCalled();
  dark.releaseRail();
  dark.releaseShadow();
  light.forEach(x => x.release());
  await Promise.resolve();
  expect(dark.rail.value.dispose).toHaveBeenCalledTimes(1);
  expect(dark.shadow.value.dispose).toHaveBeenCalledTimes(1);
  expect(light[0].entry.value.dispose).toHaveBeenCalledTimes(1);
});

test('height-specific enclosures do not reuse the wrong rail', () => {
  const pool = createRackTexturePool<{dispose: () => void}>();
  const allocate = vi.fn(() => ({dispose: vi.fn()}));
  const first = pool.get('rail/dark/42', allocate);
  const second = pool.get('rail/dark/24', allocate);
  expect(first.value).not.toBe(second.value);
  expect(allocate).toHaveBeenCalledTimes(2);
});
