import { useCallback, useEffect, useState } from "react";
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { MINERAL_FUTURES_PROGRAM_ID, RPC_URL, getVaultPDA } from "@/constants/mineralFutures";
import type { MarketData } from "@/hooks/useMineralFutures";

// Grid bots live on-chain: the bot account holds the SOL and the positions, a server triggers the
// trades, and only the owner can end the bot and take the money back.

const BOT_SIZE = 359;
const connection = new Connection(RPC_URL, "confirmed");

export interface OnChainBot {
  address: string;
  market: string;
  nonce: number;
  lower: number;
  upper: number;
  count: number;
  perGrid: number;
  trades: number;
  /** Lamports gained or lost by completed rounds. */
  realized: number;
  /** One entry per grid. Collateral is 0 when the grid holds nothing. */
  grids: { collateral: number; entryPrice: number }[];
}

function parseBot(address: string, d: Uint8Array): OnChainBot {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const u64 = (o: number) => Number(v.getBigUint64(o, true));
  const count = d[96];
  return {
    address,
    market: new PublicKey(d.subarray(40, 72)).toBase58(),
    nonce: Number(v.getBigInt64(72, true)),
    lower: u64(80),
    upper: u64(88),
    count,
    perGrid: u64(97),
    trades: v.getUint32(107, true),
    realized: Number(v.getBigInt64(111, true)),
    grids: Array.from({ length: count }, (_, i) => ({ collateral: u64(119 + 8 * i), entryPrice: u64(199 + 8 * i) })),
  };
}

const discriminator = async (name: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`global:${name}`))).slice(0, 8);

const meta = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean) => ({ pubkey, isSigner, isWritable });

type Signer = { signTransaction: (tx: unknown) => Promise<unknown> };

async function send(provider: Signer, owner: PublicKey, instructions: TransactionInstruction[]) {
  const tx = new Transaction().add(...instructions);
  tx.feePayer = owner;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  const signed = (await provider.signTransaction(tx)) as Transaction;
  const sig = await connection.sendRawTransaction(signed.serialize());
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}

export function useGridBots(owner: string | null) {
  const [bots, setBots] = useState<OnChainBot[]>([]);

  const refresh = useCallback(async () => {
    if (!owner) return setBots([]);
    try {
      const accounts = await connection.getProgramAccounts(MINERAL_FUTURES_PROGRAM_ID, {
        filters: [{ dataSize: BOT_SIZE }, { memcmp: { offset: 8, bytes: owner } }],
      });
      setBots(accounts.map(({ pubkey, account }) => parseBot(pubkey.toBase58(), account.data)).sort((a, b) => b.nonce - a.nonce));
    } catch {
      // Keep the last list; the next refresh tries again.
    }
  }, [owner]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 20_000);
    return () => clearInterval(id);
  }, [refresh]);

  /** One approval: funds the bot and places its first buys. */
  async function createBot(provider: Signer, market: MarketData, lower: number, upper: number, count: number, perGrid: number) {
    const user = new PublicKey(owner!);
    const marketKey = new PublicKey(market.address);
    const nonce = Date.now();
    const seed = new Uint8Array(8);
    new DataView(seed.buffer).setBigInt64(0, BigInt(nonce), true);
    const bot = PublicKey.findProgramAddressSync([new TextEncoder().encode("bot"), user.toBytes(), seed], MINERAL_FUTURES_PROGRAM_ID)[0];

    const data = new Uint8Array(8 + 8 + 8 + 8 + 1 + 8);
    const v = new DataView(data.buffer);
    data.set(await discriminator("create_bot"), 0);
    v.setBigInt64(8, BigInt(nonce), true);
    v.setBigUint64(16, BigInt(lower), true);
    v.setBigUint64(24, BigInt(upper), true);
    v.setUint8(32, count);
    v.setBigUint64(33, BigInt(perGrid), true);

    await send(provider, user, [
      new TransactionInstruction({
        programId: MINERAL_FUTURES_PROGRAM_ID,
        data: Buffer.from(data),
        keys: [meta(bot, false, true), meta(marketKey, false, false), meta(user, true, true), meta(SystemProgram.programId, false, false)],
      }),
      new TransactionInstruction({
        programId: MINERAL_FUTURES_PROGRAM_ID,
        data: Buffer.from(await discriminator("crank_bot")),
        keys: [meta(bot, false, true), meta(marketKey, false, true), meta(getVaultPDA(marketKey), false, true), meta(new PublicKey(market.authority), false, true)],
      }),
    ]);
    await refresh();
  }

  /** Sells every grid and returns all of the bot's SOL to the owner. */
  async function closeBot(provider: Signer, bot: OnChainBot) {
    const user = new PublicKey(owner!);
    const marketKey = new PublicKey(bot.market);
    await send(provider, user, [
      new TransactionInstruction({
        programId: MINERAL_FUTURES_PROGRAM_ID,
        data: Buffer.from(await discriminator("close_bot")),
        keys: [meta(new PublicKey(bot.address), false, true), meta(marketKey, false, true), meta(getVaultPDA(marketKey), false, true), meta(user, true, true)],
      }),
    ]);
    await refresh();
  }

  return { bots, createBot, closeBot, refresh };
}
