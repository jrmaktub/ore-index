// Daily price job. Computes the OreIndex Customs Reference Price (see price-index.mjs), writes it
// on-chain and records every input in ../prices.json.
//   KEYPAIR_JSON='[...]' SOLANA_RPC=... node daily-update.mjs [--dry-run]
//
// Each run moves a price at most 20% toward its reference (the program accepts 25%), so a large
// change in the source data reaches the chain over a few runs. A price is also re-sent when the
// on-chain one is older than 12 hours, so markets never go stale.
import fs from "node:fs";
import { Keypair } from "@solana/web3.js";
import { readMarket, send, ixUpdatePrice } from "./lib.mjs";
import { MARKETS, WINDOW, ECB_URL, ECB_MIRROR_URL, eurostatUrl, parseEcb, computeIndex, stepToward } from "./price-index.mjs";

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

let fx, fxSource = "ECB";
try { fx = parseEcb(await getJson(ECB_URL)); }
catch { fx = parseEcb(await getJson(ECB_MIRROR_URL)); fxSource = "ECB via frankfurter.app"; }
const index = computeIndex(await getJson(eurostatUrl()), fx);
console.log(`USD/EUR ${fx} (${fxSource})`);

const out = { updated: new Date().toISOString() };
const sources = {};
let failed = 0;

for (const [name, m] of Object.entries(MARKETS)) {
  const ref = index[name];
  const market = await readMarket(name);
  if (!market) { console.log(name, "skipped: no market"); continue; }
  const stale = now - market.lastPriceUpdate > 12 * 3600;
  const next = ref ? stepToward(market.markPrice, ref.usdPerTonne) : market.markPrice;
  out[name] = next;
  sources[name] = ref
    ? { reference: ref.usdPerTonne, eurPerTonne: ref.eurPerTonne, tonnes: ref.tonnes, months: `${ref.from}..${ref.to}`, cn8: m.cn8, product: m.product }
    : { reference: null, note: "no fresh trade data; previous price kept", cn8: m.cn8 };
  const line = `${name} ${market.markPrice} -> ${next}` + (ref ? ` (reference ${ref.usdPerTonne}, ${ref.tonnes} t, ${ref.from}..${ref.to})` : " (no reference data)");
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

out.method = `OreIndex Customs Reference Price: ${WINDOW}-month volume-weighted unit value of EU imports from all non-EU countries, USD per tonne, moved at most 20% per update.`;
out.fx = { usdPerEur: fx, source: fxSource };
out.sources = sources;
out.attribution = "Trade data: Eurostat Comext DS-045409 (CC BY 4.0). FX: European Central Bank.";
if (!dryRun) fs.writeFileSync(pricesFile, JSON.stringify(out, null, 2) + "\n");
else console.log(JSON.stringify(out, null, 2));
process.exit(failed ? 1 : 0);
