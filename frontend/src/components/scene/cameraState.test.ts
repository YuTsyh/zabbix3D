import { describe, test, expect } from 'vitest';
import { isValidCameraState } from './OrbitCameraBridge';

describe('isValidCameraState', () => {
  test('accepts finite position + target', () => {
    expect(
      isValidCameraState({
        position: [10, 5, 12],
        target: [4, 1.2, 3],
      }),
    ).toBe(true);
  });

  test('rejects null / incomplete / non-finite', () => {
    expect(isValidCameraState(null)).toBe(false);
    expect(isValidCameraState(undefined)).toBe(false);
    expect(isValidCameraState({ position: [1, 2, 3], target: [1, 2] as any })).toBe(false);
    expect(isValidCameraState({ position: [1, NaN, 3], target: [0, 0, 0] })).toBe(false);
    expect(isValidCameraState({ position: [1, 2, 3], target: [0, Infinity, 0] })).toBe(false);
  });
});
