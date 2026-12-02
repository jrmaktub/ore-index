// Trading agent. Trades one OreIndex market with take-profit, stop-loss, a cooldown and a kill switch.
//
//   KEYPAIR=wallet.json node trader-agent.mjs agent.config.example.json [--once]
//
// Each tick it (1) reads open positions from the chain, (2) closes any that hit take-profit or
// stop-loss, (3) opens a new one if the entry signal fires and limits allow. Create the file named by
// "killFile" to close everything and stop. "dryRun": true prints decisions and sends nothing.
import fs from "node:fs";
import { PublicKey } from "@solana/web3.js";
import {
  loadKeypair, connection, marketPda, historyPda, readMarket, readOpenPositions, send, ixOpen, ixCloseAt,
} from "./lib.mjs";

export async function readHistory(c) {
  const info = await connection.getAccountInfo(historyPda(marketPda(c)));
  if (!info) return [];
  const d = info.data, v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const out = [];
  for (let i = 0; i < d[41]; i++) out.push({ ts: Number(v.getBigInt64(42 + i * 16, true)), price: Number(v.getBigUint64(50 + i * 16, true)) });
  return out.sort((a, b) => a.ts - b.ts);
}

/** Entry signal, mean reversion: price below its recent average -> long, above -> short. */
export function signal(prices, thresholdPct) {
  if (prices.length < 3) return null;
  const last = prices[prices.length - 1];
  const avg = prices.slice(0, -1).reduce((s, x) => s + x, 0) / (prices.length - 1);
  const off = ((last - avg) / avg) * 100;
  if (off >= thresholdPct) return { direction: 1, off };
  if (off <= -thresholdPct) return { direction: 0, off };
  return null;
}

/** Return on collateral, in percent, ignoring fees and funding. */
export function returnPct(p, price) {
  const move = ((price - p.entryPrice) / p.entryPrice) * (p.direction === 0 ? 1 : -1);
  return move * p.leverage * 100;
}

/** "tp", "sl" or null. */
export function exitReason(p, price, cfg) {
  const r = returnPct(p, price);
  if (r >= cfg.takeProfitPct) return "tp";
  if (r <= -cfg.stopLossPct) return "sl";
  return null;
}

export function validate(cfg) {
  if (cfg.leverage < 1 || cfg.leverage > 5) throw new Error("leverage must be 1 to 5");
  if (cfg.sizeSol < 0.01) throw new Error("sizeSol must be at least 0.01");
  if (!(cfg.takeProfitPct > 0 && cfg.stopLossPct > 0)) throw new Error("take-profit and stop-loss must be positive");
  return cfg;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = validate(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
  const kp = loadKeypair(process.env.KEYPAIR);
  const log = (...a) => console.log(new Date().toISOString(), cfg.dryRun ? "[dry]" : "[live]", ...a);
  const mkt = marketPda(cfg.market).toBase58();
  let lastExit = 0;

  const mine = async () =>
    (await readOpenPositions()).filter((p) => p.market === mkt && p.owner === kp.publicKey.toBase58());

  async function tick() {
    const m = await readMarket(cfg.market);
    const open = await mine();

    if (fs.existsSync(cfg.killFile)) {
      for (const p of open) {
        if (!cfg.dryRun) await send(ixCloseAt(kp.publicKey, cfg.market, p.key), [kp]);
        log("kill switch: closed", p.key.toBase58());
      }
      return "stop";
    }

    let remaining = open.length;
    for (const p of open) {
      const why = exitReason(p, m.markPrice, cfg);
      if (!why) continue;
      log(why === "tp" ? "take-profit" : "stop-loss", `${returnPct(p, m.markPrice).toFixed(1)}%`, p.key.toBase58());
      if (!cfg.dryRun) await send(ixCloseAt(kp.publicKey, cfg.market, p.key), [kp]);
      lastExit = Date.now();
      remaining--;
    }

    if (remaining >= cfg.maxOpen || Date.now() - lastExit < cfg.cooldownSec * 1000) return;
    const s = signal((await readHistory(cfg.market)).map((h) => h.price), cfg.entryThresholdPct);
    if (!s) return log("no signal at", m.markPrice);
    log("open", s.direction === 0 ? "long" : "short", `${cfg.leverage}x`, `${cfg.sizeSol} SOL at`, m.markPrice);
    if (!cfg.dryRun) {
      await send(ixOpen(kp.publicKey, new PublicKey(m.authority), cfg.market, s.direction,
        Math.floor(Date.now() / 1000), Math.round(cfg.sizeSol * 1e9), cfg.leverage), [kp]);
    }
  }

  let errors = 0;
  const once = process.argv.includes("--once");
  for (;;) {
    try { if ((await tick()) === "stop") break; errors = 0; }
    catch (e) { log("error:", String(e.message).slice(0, 120)); if (++errors >= 5) { log("too many errors, stopping"); break; } }
    if (once) break;
    await new Promise((r) => setTimeout(r, cfg.pollSec * 1000));
  }
}
