// Liquidation keeper. Finds open positions that have lost 90% of their collateral and liquidates
// them. The liquidator earns 2% of the position's collateral from the market reserve.
//
//   KEYPAIR=/path/to/wallet.json node liquidator.mjs [--dry-run] [--once]
import { loadKeypair, readMarket, readOpenPositions, send, ixLiquidateAt, marketPda, COMMODITIES } from "./lib.mjs";

const DRY = process.argv.includes("--dry-run");
const ONCE = process.argv.includes("--once");
const EVERY_MS = Number(process.env.INTERVAL_SECONDS ?? 60) * 1000;

/** Loss as a share of collateral, ignoring funding. The program makes the final call. */
export function lossShare(p, price) {
  if (!p.entryPrice) return 0;
  const diff = p.direction === 0 ? price - p.entryPrice : p.entryPrice - price;
  return -(diff / p.entryPrice) * p.leverage;
}
export const shouldTry = (p, price) => lossShare(p, price) >= 0.9 - 1e-9;

async function sweep(kp) {
  const prices = new Map();
  for (const c of COMMODITIES) {
    const m = await readMarket(c).catch(() => null);
    if (m) prices.set(marketPda(c).toBase58(), { name: c, price: m.markPrice });
  }
  const positions = await readOpenPositions();
  let done = 0;
  for (const p of positions) {
    const mk = prices.get(p.market);
    if (!mk || !shouldTry(p, mk.price)) continue;
    const line = `${mk.name} ${p.direction === 0 ? "long" : "short"} ${p.leverage}x entry ${p.entryPrice} now ${mk.price}`;
    if (DRY) { console.log("would liquidate:", line); continue; }
    try { await send(ixLiquidateAt(kp.publicKey, mk.name, p.key), [kp]); console.log("liquidated:", line); done++; }
    catch (e) { console.log("skipped:", line, String(e.message).slice(0, 80)); }
  }
  console.log(`sweep: ${positions.length} open, ${done} liquidated`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const kp = loadKeypair(process.env.KEYPAIR);
  do { await sweep(kp); if (!ONCE) await new Promise((r) => setTimeout(r, EVERY_MS)); } while (!ONCE);
}
