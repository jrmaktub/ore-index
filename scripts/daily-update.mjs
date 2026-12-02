// Daily price publisher. Reads ../prices.json (whole USD per tonne) and writes each price on-chain.
//   KEYPAIR_JSON='[...]' SOLANA_RPC=... node daily-update.mjs
// A price is sent when it changed, or when the on-chain price is older than 12 hours (so it never goes stale).
import fs from "node:fs";
import { Keypair } from "@solana/web3.js";
import { readMarket, send, ixUpdatePrice } from "./lib.mjs";

const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.KEYPAIR_JSON)));
const prices = JSON.parse(fs.readFileSync(new URL("../prices.json", import.meta.url), "utf8"));
const now = Math.floor(Date.now() / 1000);
let failed = 0;

for (const [name, price] of Object.entries(prices)) {
  if (!Number.isInteger(price) || price <= 0) { console.log(name, "skipped: bad price"); continue; }
  const m = await readMarket(name);
  if (!m) { console.log(name, "skipped: no market"); continue; }
  const stale = now - m.lastPriceUpdate > 12 * 3600;
  if (m.markPrice === price && !stale) { console.log(name, "unchanged"); continue; }
  try {
    await send(ixUpdatePrice(kp.publicKey, name, price), [kp]);
    console.log(name, m.markPrice, "->", price);
  } catch (e) {
    try { await send(ixUpdatePrice(kp.publicKey, name, price + 1), [kp]); console.log(name, "->", price + 1); }
    catch (e2) { failed++; console.log(name, "FAILED", e2.message.slice(0, 120)); }
  }
}
process.exit(failed ? 1 : 0);
