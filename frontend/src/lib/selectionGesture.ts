/**
 * One pointer gesture → at most one device id wins.
 *
 * Stacked rack devices (e.g. Node B above Node A) often share screen pixels.
 * pointerDown may hit the front device, then after re-render onClick raycasts
 * the rear device and flips selection back — looks like a flicker.
 */

export function acceptGestureDevicePick(
  lockedId: string | null,
  candidateId: string
): { accept: boolean; nextLockedId: string } {
  if (lockedId == null) {
    return { accept: true, nextLockedId: candidateId };
  }
  if (lockedId === candidateId) {
    return { accept: true, nextLockedId: lockedId };
  }
  return { accept: false, nextLockedId: lockedId };
}
