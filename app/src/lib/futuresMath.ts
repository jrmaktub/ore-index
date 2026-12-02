// Mirrors the Rust program so the screen shows what the chain will do.
// Keep these constants in sync with programs/mineral-futures/src/lib.rs.
export const BPS = 10_000n;
export const MAX_MOVE_BPS = 3_000n;
export const LIQUIDATOR_REWARD_BPS = 200n;
export const RENT_MIN_VAULT = 946_560; // rent-exempt minimum for an 8 byte account: (128 + 8) bytes * 3480 * 2

export function calcPnl(direction: number, current: number, entry: number, collateral: number, leverage: number): number {
  if (entry === 0) return 0;
  const cur = BigInt(Math.round(current));
  const ent = BigInt(Math.round(entry));
  let diff = direction === 0 ? cur - ent : ent - cur;
  const maxGain = (ent * MAX_MOVE_BPS) / BPS;
  if (diff > maxGain) diff = maxGain;
  return Number((diff * BigInt(Math.round(collateral)) * BigInt(leverage)) / ent);
}

export function maxLossAtCap(collateral: number, leverage: number): number {
  let bps = BigInt(leverage) * MAX_MOVE_BPS;
  const cap = BPS - LIQUIDATOR_REWARD_BPS;
  if (bps > cap) bps = cap;
  return Number((BigInt(Math.round(collateral)) * bps) / BPS);
}

export function freeReserve(vaultLamports: number, oiLong: number, oiShort: number): number {
  return Math.max(0, vaultLamports - RENT_MIN_VAULT - oiLong - oiShort);
}
