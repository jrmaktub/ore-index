import test from "node:test";
import assert from "node:assert/strict";
import { stepToward, parseMetals } from "./price-index.mjs";

test("each update moves at most 20%, inside the program's 25% limit", () => {
  assert.equal(stepToward(100_000, 200_000), 120_000);
  assert.equal(stepToward(100_000, 10_000), 80_000);
  assert.equal(stepToward(100_000, 105_000), 105_000);
  assert.equal(stepToward(0, 105_000), 105_000);
});

test("Metals-API quotes become USD per tonne", () => {
  const r = parseMetals({ success: true, rates: { ANTIMONY: 1 / 13754, NDPR: 1 / 98204, USDTUNGSTEN: 4.53 } });
  assert.deepEqual(r, { ANTIMONY: 13754, NDPR_OXIDE: 98204, TUNGSTEN_APT: 145643 });
  assert.throws(() => parseMetals({ success: false, error: { info: "quota" } }), /quota/);
  assert.throws(() => parseMetals({ success: true, rates: { ANTIMONY: 1, NDPR: 1 / 98204, USDTUNGSTEN: 4.53 } }), /implausible/);
});
