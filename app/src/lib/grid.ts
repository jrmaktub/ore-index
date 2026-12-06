// Grid bot maths for the form. The trading rules themselves run in the program.
// The range is split into n grids. Grid i buys at levels[i] and sells at levels[i+1].

export const levels = (lower: number, upper: number, count: number): number[] =>
  Array.from({ length: count + 1 }, (_, i) => lower + Math.floor(((upper - lower) * i) / count));

/** Gross profit per grid as a percent of the price it buys at, lowest and highest grid. */
export function profitPerGrid(lower: number, upper: number, count: number): [number, number] {
  const l = levels(lower, upper, count);
  const pct = (i: number) => ((l[i + 1] - l[i]) / l[i]) * 100;
  return [pct(count - 1), pct(0)];
}
