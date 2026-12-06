// Grid bot keeper. Finds every on-chain bot with a buy or sell due at the current price and
// triggers it. It only pays the transaction fee: the program decides what trades.
//   KEYPAIR=wallet.json SOLANA_RPC=... node bot-crank.mjs [--once]
import { connection, loadKeypair, readBots, send, ixCrankBot } from "./lib.mjs";

/** True when the program would buy or sell something for this bot at this price. */
export function isDue(bot, price) {
  const level = (i) => bot.lower + Math.floor(((bot.upper - bot.lower) * i) / bot.count);
  return bot.collateral.some((held, i) =>
    held > 0 ? price >= level(i + 1) : price <= level(i) || (!bot.started && price < level(i + 1)));
}

async function pass(kp) {
  const bots = await readBots();
  for (const bot of bots) {
    const info = await connection.getAccountInfo(bot.market);
    if (!info) continue;
    const price = Number(info.data.readBigUInt64LE(24));
    if (!isDue(bot, price)) continue;
    const authority = new bot.market.constructor(info.data.subarray(64, 96));
    try {
      await send(ixCrankBot(bot.key, bot.market, authority), [kp]);
      console.log(new Date().toISOString(), "traded", bot.key.toBase58(), "at", price);
    } catch (e) {
      console.log(new Date().toISOString(), "failed", bot.key.toBase58(), e.message.slice(0, 160));
    }
  }
}

if (process.argv[1]?.endsWith("bot-crank.mjs")) {
  const kp = loadKeypair(process.env.KEYPAIR);
  do {
    await pass(kp).catch((e) => console.log(new Date().toISOString(), e.message.slice(0, 160)));
    if (process.argv.includes("--once")) break;
    await new Promise((r) => setTimeout(r, 30_000));
  } while (true);
}
