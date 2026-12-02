import test from "node:test";
import assert from "node:assert/strict";
import { shouldTry, lossShare } from "./liquidator.mjs";
import { signal, exitReason, returnPct, validate } from "./trader-agent.mjs";

const long10 = { direction: 0, entryPrice: 1000, leverage: 10 };
test("a 10x long is liquidatable after a 9% drop", () => {
  assert.equal(shouldTry(long10, 910), true);
  assert.equal(shouldTry(long10, 950), false);
});
test("a short loses when the price rises", () => {
  assert.ok(lossShare({ direction: 1, entryPrice: 1000, leverage: 5 }, 1200) > 0.9);
  assert.ok(lossShare({ direction: 1, entryPrice: 1000, leverage: 5 }, 900) < 0);
});
test("entry signal: long below the average, short above it", () => {
  assert.equal(signal([100, 100, 100, 90], 3).direction, 0);
  assert.equal(signal([100, 100, 100, 110], 3).direction, 1);
  assert.equal(signal([100, 100, 100, 101], 3), null);
});
const cfg = { takeProfitPct: 8, stopLossPct: 4 };
test("take-profit and stop-loss, long and short", () => {
  const long2 = { direction: 0, entryPrice: 1000, leverage: 2 };
  assert.equal(returnPct(long2, 1020), 4);
  assert.equal(exitReason(long2, 1040, cfg), "tp");
  assert.equal(exitReason(long2, 980, cfg), "sl");
  assert.equal(exitReason(long2, 1010, cfg), null);
  assert.equal(exitReason({ direction: 1, entryPrice: 1000, leverage: 2 }, 960, cfg), "tp");
});
test("config limits are enforced", () => {
  assert.throws(() => validate({ leverage: 10, sizeSol: 0.01, takeProfitPct: 1, stopLossPct: 1 }));
  assert.throws(() => validate({ leverage: 2, sizeSol: 0.001, takeProfitPct: 1, stopLossPct: 1 }));
  assert.ok(validate({ leverage: 2, sizeSol: 0.01, takeProfitPct: 1, stopLossPct: 1 }));
});
