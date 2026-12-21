// Positive series use a true log axis. When zero or negatives are present,
// mirror the logarithm on each side of a linear interval around zero.
// Tie that interval to the smallest nonzero magnitude, independent of units.
export function logAxis(values: number[]) {
  const min = Math.min(...values), max = Math.max(...values);
  if (min === max) return { ticks: [min], y: () => 50 };
  const signed = min <= 0 && max >= 0;
  const threshold = signed ? Math.min(...values.filter(v => v !== 0).map(Math.abs)) : 0;
  const offset = signed ? Math.log10(threshold) - 1 : 0;
  const project = (v: number) => signed && Math.abs(v) <= threshold ? v / threshold
    : Math.sign(v) * (Math.log10(Math.abs(v)) - offset);
  const lower = project(min), upper = project(max);
  const width = upper - lower;
  // Floating point logs can coincide for extremely close measurements.
  const y = width > 0 ? (v: number) => 100 * (upper - project(v)) / width
    : (v: number) => 100 * (max - v) / (max - min);
  const ticks = [max, min];
  // Prefer powers of ten. Reserve a tick for zero and leave enough room
  // between labels even in the shortest mobile plot.
  const add = (v: number) => {
    if (v > min && v < max && ticks.every(t => Math.abs(y(t) - y(v)) >= 21)) ticks.push(v);
  };
  if (signed) add(0);
  const stride = Math.max(1, Math.ceil(width / 4));
  for (let n = Math.ceil(lower / stride) * stride; n < upper; n += stride) {
    if (signed && n === 0) continue;
    const value = signed ? Math.sign(n) * 10 ** (Math.abs(n) + offset)
      : max < 0 ? -(10 ** -n) : 10 ** n;
    add(value);
  }
  if (ticks.length === 2 && !signed) add(Math.sign(max) * 10 ** ((Math.log10(Math.abs(min)) + Math.log10(Math.abs(max))) / 2));
  return { ticks: ticks.sort((a, b) => b - a), y };
}
