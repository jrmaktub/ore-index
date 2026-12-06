// Grid bot rules. A long grid on one market at 1x leverage.
// The range is split into n grids. Grid i buys when the price falls to levels[i] and sells when it
// rises to levels[i+1], keeping the difference. At creation, every grid whose sell level is above
// the price opens straight away.

export interface Grid {
  /** Address of the open position held by this grid, if any. */
  posKey?: string;
  /** Profit banked by closed trades, in lamports. */
  realized: number;
  trades: number;
}

export interface GridBot {
  id: string;
  commodity: string;
  lower: number;
  upper: number;
  count: number;
  /** Collateral per grid, in lamports. */
  perGrid: number;
  createdAt: number;
  started: boolean;
  grids: Grid[];
}

export const levels = (lower: number, upper: number, count: number): number[] =>
  Array.from({ length: count + 1 }, (_, i) => lower + ((upper - lower) * i) / count);

/** Gross profit per grid as a percent of the price it buys at, lowest and highest grid. */
export function profitPerGrid(lower: number, upper: number, count: number): [number, number] {
  const l = levels(lower, upper, count);
  const pct = (i: number) => ((l[i + 1] - l[i]) / l[i]) * 100;
  return [pct(count - 1), pct(0)];
}

export type Action = { grid: number; kind: "open" | "close" };

/** What to do at this price, given which grids hold a position. */
export function decide(lower: number, upper: number, count: number, price: number, open: boolean[], started: boolean): Action[] {
  const l = levels(lower, upper, count);
  const out: Action[] = [];
  for (let i = 0; i < count; i++) {
    if (open[i] && price >= l[i + 1]) out.push({ grid: i, kind: "close" });
    else if (!open[i] && (price <= l[i] || (!started && price < l[i + 1]))) out.push({ grid: i, kind: "open" });
  }
  return out;
}
