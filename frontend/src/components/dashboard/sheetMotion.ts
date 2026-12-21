export type Sheet = 'peek' | 'half' | 'full';

// Distances are CSS pixels upwards from the bottom stop. A short flick
// advances one stop. Only a longer throw can skip the middle stop.
export function snapSheet(travel: number, half: number, lift: number, velocity: number, delta: number): Sheet {
  const flick = Math.abs(velocity) >= .45 && Math.abs(delta) >= 16;
  const projected = lift + (flick ? velocity * 175 : 0);
  const nearest = (position: number) =>
    position < half / 2 ? 'peek' : position > (travel + half) / 2 ? 'full' : 'half';
  const start = nearest(lift - delta);
  if (!flick || delta * velocity <= 0) return nearest(lift);
  if (velocity > 0) {
    if (start === 'half') return 'full';
    if (start === 'peek' && delta < half * .65) return 'half';
  } else {
    if (start === 'half') return 'peek';
    if (start === 'full' && -delta < (travel - half) * .65) return 'half';
  }
  return nearest(projected);
}
