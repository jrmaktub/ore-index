import { Keypair } from "@solana/web3.js";

// The bot wallet is derived from a signature by the owner's wallet. Ed25519 signatures are
// deterministic, so signing the same message on any device gives the same bot wallet back.
export const botWalletMessage = (owner: string) =>
  `OreIndex bot wallet\n\nSign only on oreindex.net. This unlocks the trading wallet for your grid bots.\nOwner: ${owner}`;

export async function botWalletFromSignature(signature: Uint8Array): Promise<Keypair> {
  const seed = await crypto.subtle.digest("SHA-256", new Uint8Array(signature));
  return Keypair.fromSeed(new Uint8Array(seed));
}
