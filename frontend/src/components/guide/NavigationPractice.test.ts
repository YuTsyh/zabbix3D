import { expect, test } from 'vitest';
import { motionKind } from './NavigationPractice';
import { capacity } from '../admin/RacksTab';
import type { CameraViewState } from '../scene/cameraTypes';

test('only actual camera movements satisfy the practice steps', () => {
  const a: CameraViewState = { target: [0,0,0], position: [0,3,4] };
  expect(motionKind(a, a)).toBe(-1);
  expect(motionKind(a, { ...a, position: [4,3,0] })).toBe(0);
  expect(motionKind(a, { target: [1,0,0], position: [1,3,4] })).toBe(1);
  expect(motionKind(a, { ...a, position: [0,1.5,2] })).toBe(2);
});

test('capacity distinguishes total free units and the longest contiguous run', () => {
  expect(capacity({ heightU: 42 })).toEqual({ free: 42, largest: 42 });
  const devices = [8, 3].map(uPosition => ({ uPosition, assetModel: { heightU: 2 } }));
  expect(capacity({ heightU: 10, devices })).toEqual({ free: 6, largest: 3 });
});
