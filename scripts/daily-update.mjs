// Price job. Reads Metals-API spot prices (see price-index.mjs), writes them on-chain and records
// every input in ../prices.json.
//   METALS_API_KEY=... KEYPAIR_JSON='[...]' SOLANA_RPC=... node daily-update.mjs [--dry-run]
//
// Each run moves a price at most 20% toward its reference (the program accepts 25%), so a large
// change in the source data reaches the chain over a few runs. A price is also re-sent when the
// on-chain one is older than 12 hours, so markets never go stale.
import fs from "node:fs";
import { Keypair } from "@solana/web3.js";
import { readMarket, send, ixUpdatePrice } from "./lib.mjs";
import { MARKETS, ECB_URL, ECB_MIRROR_URL, eurostatUrl, parseEcb, computeIndex, stepToward, metalsUrl, parseMetals } from "./price-index.mjs";

const dryRun = process.argv.includes("--dry-run");
const kp = dryRun ? null : Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.KEYPAIR_JSON)));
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
// Customs reference: a slow cross-check, never blocks an update.
let index = {}, fx = null, fxSource = null;
try {
  try { fx = parseEcb(await getJson(ECB_URL)); fxSource = "ECB"; }
  catch { fx = parseEcb(await getJson(ECB_MIRROR_URL)); fxSource = "ECB via frankfurter.app"; }
  index = computeIndex(await getJson(eurostatUrl()), fx);
} catch (e) { console.log("customs cross-check unavailable:", e.message); }

const out = { updated: new Date().toISOString() };
const sources = {};
let failed = 0;

for (const [name, m] of Object.entries(MARKETS)) {
  const target = spot[name], ref = index[name];
  const market = await readMarket(name);
  if (!market) { console.log(name, "skipped: no market"); continue; }
  const stale = now - market.lastPriceUpdate > 12 * 3600;
  const next = stepToward(market.markPrice, target);
  out[name] = next;
  sources[name] = { spot: target, customsReference: ref?.usdPerTonne ?? null, customsMonths: ref ? `${ref.from}..${ref.to}` : null, cn8: m.cn8 };
  const line = `${name} ${market.markPrice} -> ${next} (spot ${target}` + (ref ? `, customs ${ref.usdPerTonne}` : "") + ")";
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

out.method = "Daily spot quotes from Metals-API in USD per tonne, delivered by a Chainlink CRE workflow and a second job, moved at most 20% per update. EU customs unit values are published alongside as a cross-check.";
if (fx) out.fx = { usdPerEur: fx, source: fxSource };
out.sources = sources;
out.attribution = "Spot prices: Metals-API. Cross-check: Eurostat Comext DS-045409 (CC BY 4.0), FX European Central Bank.";
if (!dryRun) fs.writeFileSync(pricesFile, JSON.stringify(out, null, 2) + "\n");
else console.log(JSON.stringify(out, null, 2));
process.exit(failed ? 1 : 0);
