import { describe, expect, it } from 'vitest';
import { acceptGestureDevicePick } from './selectionGesture';

describe('acceptGestureDevicePick', () => {
  it('locks first device in a gesture', () => {
    const first = acceptGestureDevicePick(null, 'nodeB');
    expect(first).toEqual({ accept: true, nextLockedId: 'nodeB' });
  });

  it('allows re-pick of the same device', () => {
    const again = acceptGestureDevicePick('nodeB', 'nodeB');
    expect(again.accept).toBe(true);
    expect(again.nextLockedId).toBe('nodeB');
  });

  it('rejects a different device in the same gesture (stacked overlap)', () => {
    const second = acceptGestureDevicePick('nodeB', 'nodeA');
    expect(second).toEqual({ accept: false, nextLockedId: 'nodeB' });
  });
});
