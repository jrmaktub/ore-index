import test from "node:test";
import assert from "node:assert/strict";
import { monthlyTotals, computeIndex, stepToward, parseEcb, parseMetals } from "./price-index.mjs";

// Minimal Eurostat JSON-stat: one product, partners CN + an aggregate, three months, two indicators.
function sample(rows) {
  const time = ["2026-07", "2026-08", "2026-09"], partner = ["CN", "EXT_EU27_2020"], ind = ["VALUE_IN_EUROS", "QUANTITY_IN_100KG"];
  const dims = ["partner", "product", "indicators", "time"], size = [2, 1, 2, 3];
  const index = (a) => Object.fromEntries(a.map((c, i) => [c, i]));
  const value = {};
  for (const [p, i, t, v] of rows) value[(partner.indexOf(p) * 2 + ind.indexOf(i)) * 3 + time.indexOf(t)] = v;
  return {
    id: dims, size, value,
    dimension: {
      partner: { category: { index: index(partner) } }, product: { category: { index: { "81101000": 0 } } },
      indicators: { category: { index: index(ind) } }, time: { category: { index: index(time) } },
    },
  };
}

test("aggregate partners are not double counted", () => {
  const j = sample([["CN", "VALUE_IN_EUROS", "2026-07", 1000], ["CN", "QUANTITY_IN_100KG", "2026-07", 1],
    ["EXT_EU27_2020", "VALUE_IN_EUROS", "2026-07", 1000], ["EXT_EU27_2020", "QUANTITY_IN_100KG", "2026-07", 1]]);
  assert.deepEqual(monthlyTotals(j)["81101000"], [{ period: "2026-07", eur: 1000, kg: 100 }]);
});

test("reference price is volume weighted over the window, in USD per tonne", () => {
  // 1,000 t at EUR 20/kg and 3,000 t at EUR 10/kg -> EUR 12,500/t; 1,000 t at EUR 30/kg in month 3.
  const j = sample([
    ["CN", "VALUE_IN_EUROS", "2026-07", 20_000_000], ["CN", "QUANTITY_IN_100KG", "2026-07", 10_000],
    ["CN", "VALUE_IN_EUROS", "2026-08", 30_000_000], ["CN", "QUANTITY_IN_100KG", "2026-08", 30_000],
    ["CN", "VALUE_IN_EUROS", "2026-09", 30_000_000], ["CN", "QUANTITY_IN_100KG", "2026-09", 10_000],
  ]);
  const r = computeIndex(j, 1.1).ANTIMONY;
  assert.equal(r.eurPerTonne, 16000); // 80M EUR / 5,000 t
  assert.equal(r.usdPerTonne, 17600);
  assert.equal(r.tonnes, 5000);
  assert.equal(r.from, "2026-07");
});

test("too little volume gives no price", () => {
  const j = sample([
    ["CN", "VALUE_IN_EUROS", "2026-07", 1000], ["CN", "QUANTITY_IN_100KG", "2026-07", 1],
    ["CN", "VALUE_IN_EUROS", "2026-08", 1000], ["CN", "QUANTITY_IN_100KG", "2026-08", 1],
    ["CN", "VALUE_IN_EUROS", "2026-09", 1000], ["CN", "QUANTITY_IN_100KG", "2026-09", 1],
  ]);
  assert.equal(computeIndex(j, 1.1).ANTIMONY, undefined);
});

test("each update moves at most 20%, inside the program's 25% limit", () => {
  assert.equal(stepToward(100_000, 200_000), 120_000);
  assert.equal(stepToward(100_000, 10_000), 80_000);
  assert.equal(stepToward(100_000, 105_000), 105_000);
  assert.equal(stepToward(0, 105_000), 105_000);
});

test("FX parses from the ECB and its mirror, and rejects nonsense", () => {
  assert.equal(parseEcb({ rates: { USD: 1.08 } }), 1.08);
  assert.equal(parseEcb({ dataSets: [{ series: { "0:0:0:0:0": { observations: { 0: [1.09] } } } }] }), 1.09);
  assert.throws(() => parseEcb({ rates: { USD: 108 } }));
});

test("Metals-API quotes become USD per tonne", () => {
  const r = parseMetals({ success: true, rates: { ANTIMONY: 1 / 13754, NDPR: 1 / 98204, USDTUNGSTEN: 4.53 } });
  assert.deepEqual(r, { ANTIMONY: 13754, NDPR_OXIDE: 98204, TUNGSTEN_APT: 145643 });
  assert.throws(() => parseMetals({ success: false, error: { info: "quota" } }), /quota/);
  assert.throws(() => parseMetals({ success: true, rates: { ANTIMONY: 1, NDPR: 1 / 98204, USDTUNGSTEN: 4.53 } }), /implausible/);
});
