// Price job. Reads Metals-API spot prices (see price-index.mjs), writes them on-chain and records
// every input in ../prices.json.
//   METALS_API_KEY=... KEYPAIR_JSON='[...]' SOLANA_RPC=... node daily-update.mjs [--dry-run]
//   METALS_API_KEY=... node daily-update.mjs --record   (no transactions: writes prices.json from the on-chain prices)
//
// Each run moves a price at most 20% toward spot (the program accepts 25%), so a large
// change in the source data reaches the chain over a few runs. A price is also re-sent when the
// on-chain one is older than 12 hours, so markets never go stale.
import fs from "node:fs";
import { Keypair } from "@solana/web3.js";
import { readMarket, send, ixUpdatePrice } from "./lib.mjs";
import { METALS, stepToward, metalsUrl, parseMetals } from "./price-index.mjs";

const dryRun = process.argv.includes("--dry-run");
const record = process.argv.includes("--record");
const kp = dryRun || record ? null : Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.KEYPAIR_JSON)));
const pricesFile = new URL("../prices.json", import.meta.url);
const now = Math.floor(Date.now() / 1000);

async function getJson(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw new Error(`${url.split("?")[0]}: ${e.message}`);
      await new Promise((res) => setTimeout(res, 2000 * i));
    }
  }
}

const spot = parseMetals(await getJson(metalsUrl(process.env.METALS_API_KEY)));

const out = { updated: new Date().toISOString() };
const sources = {};
let failed = 0;

for (const name of Object.keys(METALS)) {
  const target = spot[name];
  const market = await readMarket(name);
  if (!market) { console.log(name, "skipped: no market"); continue; }
  const stale = now - market.lastPriceUpdate > 12 * 3600;
  const next = record ? market.markPrice : stepToward(market.markPrice, target);
  out[name] = next;
  sources[name] = { spot: target };
  const line = `${name} ${market.markPrice} -> ${next} (spot ${target})`;
  if (record) { console.log(line, "[recorded]"); continue; }
  if (next === market.markPrice && !stale) { console.log(line, "unchanged"); continue; }
  if (dryRun) { console.log(line, "[dry run]"); continue; }
  try {
    await send(ixUpdatePrice(kp.publicKey, name, next), [kp]);
    console.log(line);
  } catch (e) {
    // The program may reject an identical price; nudge by $1 to refresh the timestamp.
    try { await send(ixUpdatePrice(kp.publicKey, name, next + 1), [kp]); out[name] = next + 1; console.log(line, "(+1)"); }
    catch (e2) { failed++; console.log(name, "FAILED", e2.message.slice(0, 120)); }
  }
}

out.method = "Spot quotes from Metals-API in USD per tonne, delivered by a Chainlink CRE workflow and a second job every 4 hours, moved at most 20% per update.";
out.sources = sources;
out.attribution = "Spot prices: Metals-API.";
if (!dryRun) fs.writeFileSync(pricesFile, JSON.stringify(out, null, 2) + "\n");
else console.log(JSON.stringify(out, null, 2));
process.exit(failed ? 1 : 0);
