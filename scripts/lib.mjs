// Shared helpers for the init, keeper and test scripts. Instructions are built by hand
// so the scripts need nothing but @solana/web3.js.
import { createHash } from "node:crypto";
import fs from "node:fs";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey(process.env.PROGRAM_ID ?? "38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5");
export const RPC_URL = process.env.SOLANA_RPC || "https://api.devnet.solana.com";
export const connection = new Connection(RPC_URL, "confirmed");

export const COMMODITIES = ["ANTIMONY", "TUNGSTEN_APT", "NDPR_OXIDE", "GALLIUM", "GERMANIUM"];

export function loadKeypair(path) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path, "utf8"))));
}

const enc = new TextEncoder();
const disc = (name) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const i64 = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };

export const marketPda = (c) => PublicKey.findProgramAddressSync([enc.encode("market"), enc.encode(c)], PROGRAM_ID)[0];
export const vaultPda = (m) => PublicKey.findProgramAddressSync([enc.encode("vault"), m.toBytes()], PROGRAM_ID)[0];
export const historyPda = (m) => PublicKey.findProgramAddressSync([enc.encode("history"), m.toBytes()], PROGRAM_ID)[0];
export const positionPda = (t, m, nonce) =>
  PublicKey.findProgramAddressSync([enc.encode("position"), t.toBytes(), m.toBytes(), i64(nonce)], PROGRAM_ID)[0];

const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const ix = (name, args, keys) =>
  new TransactionInstruction({ programId: PROGRAM_ID, data: Buffer.concat([disc(name), ...args]), keys });

export const ixInitializeMarket = (authority, commodity, price) => {
  const m = marketPda(commodity);
  const name = Buffer.from(commodity);
  const len = Buffer.alloc(4); len.writeUInt32LE(name.length);
  return ix("initialize_market", [len, name, u64(price)], [
    meta(m, false, true), meta(vaultPda(m), false, true), meta(historyPda(m), false, true),
    meta(authority, true, true), meta(SystemProgram.programId, false, false),
  ]);
};
export const ixUpdatePrice = (oracle, commodity, price) => {
  const m = marketPda(commodity);
  return ix("update_price", [u64(price)], [meta(m, false, true), meta(historyPda(m), false, true), meta(oracle, true, false)]);
};
export const ixSetOracle = (authority, commodity, newOracle) =>
  ix("set_oracle", [], [meta(marketPda(commodity), false, true), meta(authority, true, false), meta(newOracle, false, false)]);
export const ixTransferAuthority = (authority, commodity, newAuthority) =>
  ix("transfer_authority", [], [meta(marketPda(commodity), false, true), meta(authority, true, false), meta(newAuthority, false, false)]);
export const ixFundReserve = (funder, commodity, lamports) => {
  const m = marketPda(commodity);
  return ix("fund_reserve", [u64(lamports)], [meta(m, false, false), meta(vaultPda(m), false, true), meta(funder, true, true), meta(SystemProgram.programId, false, false)]);
};
export const ixWithdrawReserve = (authority, commodity, lamports) => {
  const m = marketPda(commodity);
  return ix("withdraw_reserve", [u64(lamports)], [meta(m, false, false), meta(vaultPda(m), false, true), meta(authority, true, true), meta(SystemProgram.programId, false, false)]);
};
export const ixOpen = (trader, feeCollector, commodity, direction, nonce, lamports, leverage) => {
  const m = marketPda(commodity);
  return ix("open_position", [Buffer.from([direction]), i64(nonce), u64(lamports), Buffer.from([leverage])], [
    meta(m, false, true), meta(positionPda(trader, m, nonce), false, true), meta(vaultPda(m), false, true),
    meta(feeCollector, false, true), meta(trader, true, true), meta(SystemProgram.programId, false, false),
  ]);
};
export const ixClose = (trader, commodity, nonce) => {
  const m = marketPda(commodity);
  return ix("close_position", [], [
    meta(m, false, true), meta(positionPda(trader, m, nonce), false, true), meta(vaultPda(m), false, true),
    meta(trader, true, true), meta(SystemProgram.programId, false, false),
  ]);
};
export const ixLiquidate = (liquidator, owner, commodity, nonce) => {
  const m = marketPda(commodity);
  return ix("liquidate", [], [
    meta(m, false, true), meta(positionPda(owner, m, nonce), false, true), meta(vaultPda(m), false, true),
    meta(liquidator, true, true), meta(SystemProgram.programId, false, false),
  ]);
};

// Sends and confirms by polling, so it does not depend on a websocket connection.
export async function send(instruction, signers) {
  const tx = new Transaction().add(instruction);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  const sig = await connection.sendRawTransaction(tx.serialize());
  for (;;) {
    const { value } = await connection.getSignatureStatuses([sig]);
    const st = value[0];
    if (st?.err) throw new Error(`transaction failed: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
    if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) throw new Error("transaction expired");
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export async function readMarket(commodity) {
  const m = marketPda(commodity);
  const info = await connection.getAccountInfo(m);
  if (!info) return null;
  const d = info.data;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  return {
    markPrice: Number(v.getBigUint64(24, true)),
    lastPriceUpdate: Number(v.getBigInt64(32, true)),
    oiLong: Number(v.getBigUint64(40, true)),
    oiShort: Number(v.getBigUint64(48, true)),
    authority: new PublicKey(d.subarray(64, 96)).toBase58(),
    oracle: new PublicKey(d.subarray(115, 147)).toBase58(),
    notionalLong: Number(v.getBigUint64(147, true)),
    notionalShort: Number(v.getBigUint64(155, true)),
    maxLossLong: Number(v.getBigUint64(163, true)),
    maxLossShort: Number(v.getBigUint64(171, true)),
    size: d.length,
  };
}

/** Liquidate a position by its account address (the nonce is not needed). */
export const ixLiquidateAt = (liquidator, commodity, positionKey) => {
  const m = marketPda(commodity);
  return ix("liquidate", [], [
    meta(m, false, true), meta(positionKey, false, true), meta(vaultPda(m), false, true),
    meta(liquidator, true, true), meta(SystemProgram.programId, false, false),
  ]);
};

/** Every open position in the program, decoded. */
export async function readOpenPositions() {
  const accts = await connection.getProgramAccounts(PROGRAM_ID, { filters: [{ dataSize: 116 }] });
  return accts.map(({ pubkey, account: { data: d } }) => {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    return {
      key: pubkey,
      owner: new PublicKey(d.subarray(8, 40)).toBase58(),
      market: new PublicKey(d.subarray(40, 72)).toBase58(),
      direction: d[72],
      collateral: Number(v.getBigUint64(73, true)),
      entryPrice: Number(v.getBigUint64(81, true)),
      leverage: d[105],
      isOpen: d[106] === 1,
    };
  }).filter((p) => p.isOpen);
}

/** Close a position by its account address. */
export const ixCloseAt = (trader, commodity, positionKey) => {
  const m = marketPda(commodity);
  return ix("close_position", [], [
    meta(m, false, true), meta(positionKey, false, true), meta(vaultPda(m), false, true),
    meta(trader, true, true), meta(SystemProgram.programId, false, false),
  ]);
};

const reportConfigPda = () => PublicKey.findProgramAddressSync([enc.encode("report_config")], PROGRAM_ID)[0];
export const ixInitReportConfig = (admin, forwarderProgram) =>
  ix("init_report_config", [forwarderProgram.toBuffer()], [
    meta(reportConfigPda(), false, true), meta(admin, true, true), meta(SystemProgram.programId, false, false),
  ]);
export const ixSetForwarder = (admin, forwarderProgram) =>
  ix("set_forwarder", [forwarderProgram.toBuffer()], [meta(reportConfigPda(), false, true), meta(admin, true, false)]);

// ─── Grid bot (the bot's money and positions live in a program account) ──────
export const BOT_SIZE = 359;
export const botPda = (owner, nonce) => PublicKey.findProgramAddressSync([enc.encode("bot"), owner.toBytes(), i64(nonce)], PROGRAM_ID)[0];
export const ixCreateBot = (owner, commodity, nonce, lower, upper, count, perGrid) =>
  ix("create_bot", [i64(nonce), u64(lower), u64(upper), Buffer.from([count]), u64(perGrid)], [
    meta(botPda(owner, nonce), false, true), meta(marketPda(commodity), false, false),
    meta(owner, true, true), meta(SystemProgram.programId, false, false),
  ]);
export const ixCrankBot = (bot, market, authority) =>
  ix("crank_bot", [], [meta(bot, false, true), meta(market, false, true), meta(vaultPda(market), false, true), meta(authority, false, true)]);
export const ixCloseBot = (bot, market, owner) =>
  ix("close_bot", [], [meta(bot, false, true), meta(market, false, true), meta(vaultPda(market), false, true), meta(owner, true, true)]);

export function parseBot(key, d) {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const count = d[96];
  const list = (at) => Array.from({ length: count }, (_, i) => Number(v.getBigUint64(at + 8 * i, true)));
  return {
    key, owner: new PublicKey(d.subarray(8, 40)), market: new PublicKey(d.subarray(40, 72)),
    lower: Number(v.getBigUint64(80, true)), upper: Number(v.getBigUint64(88, true)), count,
    perGrid: Number(v.getBigUint64(97, true)), started: d[105] === 1, trades: v.getUint32(107, true),
    realized: Number(v.getBigInt64(111, true)), collateral: list(119), entryPrice: list(199),
  };
}
export async function readBots() {
  const accts = await connection.getProgramAccounts(PROGRAM_ID, { filters: [{ dataSize: BOT_SIZE }] });
  return accts.map(({ pubkey, account }) => parseBot(pubkey, account.data));
}
