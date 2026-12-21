// Work in the displayed unit. Use whole steps unless they would hide
// a sub-unit range, e.g. a small change in CPU usage.
export function linearTicks(min: number, max: number) {
  const span = max - min;
  const target = span ? span / 4 : Math.abs(max) / 20 || 1;
  const unit = 10 ** Math.floor(Math.log10(target));
  let step = unit * ([1, 2, 5, 10].find(n => n * unit >= target) ?? 10);
  if (span >= 1 || (!span && Math.abs(max) >= 1)) step = Math.max(1, step);
  const low = Math.floor(min / step) - Number(!span);
  const high = Math.ceil(max / step) + Number(!span);
  if (!(high > low && high - low <= 6)) return [max, min];
  return Array.from({ length: high - low + 1 }, (_, i) => (high - i) * step);
}

// For a wide log range, a common linear step could round a positive
// lower bound to zero. Round each end at its own order of magnitude.
function outward(v: number, up: boolean) {
  if (!v) return 0;
  const step = 10 ** Math.floor(Math.log10(Math.abs(v)));
  const rounded = (up ? Math.ceil(v / step) : Math.floor(v / step)) * step;
  return Number.isFinite(rounded) && rounded ? rounded : v;
}

// Positive series use a true log axis. When zero or negatives are present,
// mirror the logarithm on each side of a linear interval around zero.
// Tie that interval to the smallest nonzero magnitude, independent of units.
export function logAxis(values: number[]) {
  const low = Math.min(...values), high = Math.max(...values);
  const linear = linearTicks(low, high);
  if (low === high) return { ticks: linear, y: (v: number) => 100 * (linear[0] - v) / (linear[0] - linear[linear.length - 1]) };
  const signed = low <= 0 && high >= 0;
  const wide = signed || Math.max(low / high, high / low) >= 10;
  const min = wide || (low > 0 && linear[linear.length - 1] <= 0) ? outward(low, false) : linear[linear.length - 1];
  const max = wide || (high < 0 && linear[0] >= 0) ? outward(high, true) : linear[0];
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
  if (!wide) linear.forEach(add);
  if (ticks.length === 2 && !signed) {
    const mid = Math.sign(max) * 10 ** ((Math.log10(Math.abs(min)) + Math.log10(Math.abs(max))) / 2);
    add(outward(mid, true));
    add(outward(mid, false));
  }
  return { ticks: ticks.sort((a, b) => b - a), y };
}
