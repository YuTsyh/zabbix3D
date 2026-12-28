export const heatStops = [0, 25, 50, 75, 100] as const;
const palette = [0x2563eb, 0x06b6d4, 0x34d399, 0xfbbf24, 0xef4444];

export function heatColor(percent: number | null): string {
  if (percent === null || !Number.isFinite(percent)) return '#64748b';
  const point = Math.max(0, Math.min(100, percent)) / 25;
  const left = Math.min(Math.floor(point), palette.length - 2);
  const fraction = point - left;
  const channel = (bits: number) => {
    const from = (palette[left] >> bits) & 255;
    const to = (palette[left + 1] >> bits) & 255;
    return Math.round(from + fraction * (to - from)).toString(16).padStart(2, '0');
  };
  return '#' + channel(16) + channel(8) + channel(0);
}
