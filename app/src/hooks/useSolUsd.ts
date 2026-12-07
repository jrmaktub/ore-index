import { useEffect, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import { RPC_URL } from "@/constants/mineralFutures";

// Chainlink SOL/USD data feed on Solana devnet.
const FEED = new PublicKey("99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR");
const DECIMALS_AT = 138;
const ANSWER_AT = 216;
const connection = new Connection(RPC_URL, "confirmed");

/** Dollar price of one SOL, or 0 until the feed has been read. */
export function useSolUsd() {
  const [price, setPrice] = useState(0);
  useEffect(() => {
    const read = async () => {
      try {
        const info = await connection.getAccountInfo(FEED);
        if (!info) return;
        const view = new DataView(info.data.buffer, info.data.byteOffset, info.data.byteLength);
        setPrice(Number(view.getBigInt64(ANSWER_AT, true)) / 10 ** info.data[DECIMALS_AT]);
      } catch {
        // Keep the last price; amounts still show in SOL.
      }
    };
    read();
    const id = setInterval(read, 60_000);
    return () => clearInterval(id);
  }, []);
  return price;
}

/** "+$0.49" for a lamport amount, or "" while the price is unknown. */
export function signedUsd(lamports: number, solUsd: number) {
  if (!solUsd) return "";
  const value = (lamports / 1e9) * solUsd;
  return `${value >= 0 ? "+" : "-"}$${Math.abs(value).toFixed(2)}`;
}
