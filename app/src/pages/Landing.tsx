import { Link } from "react-router-dom";
import { ArrowRight, Hexagon } from "lucide-react";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { useMineralFutures } from "@/hooks/useMineralFutures";
import { COMMODITIES, COMMODITY_ICON, COMMODITY_LABEL, MINERAL_FUTURES_PROGRAM_ID } from "@/constants/mineralFutures";

const EXPLORER = `https://explorer.solana.com/address/${MINERAL_FUTURES_PROGRAM_ID.toBase58()}?cluster=devnet`;
const VIDEO = "https://www.youtube.com/watch?v=i559y7N3rVc";
const GITHUB = "https://github.com/jrmaktub/ore-index";
const tx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const PROOF = [
  ["Position opened", "4J7X8xh2ay39HXb4bYMp3gFckpgGyudT1we6Rj1o9kEZHDWrsmUVTe1GvbBtjHhk4YAGPgYaNipfybjdyD4fdCaX"],
  ["Closed and paid out", "58f4rcLBMApn7Hhu66gyVZoBaNcE6farehsw5X1MRiZju6dnJp9yg3KEnrK86e5eXj4tZRKrwdFnBsgjxjHJ11E7"],
  ["Liquidation", "j8XkBcRa9eEFd3Qb9J1EEvPAUxp5hGXTDJ9RpdAYzYfGNFaeTBxcUkxY95gLACUCmbjp2MKcmwbQT47VsGsC2mm"],
  ["Bot traded by keeper", "42cNvHzyiuH7SVHJeYsAZTciuQEpZRwfTryuztEd8NQw4hL7V1rmvbT7PLj94jfTt2EQRBmC1nhj28NtLLGJ6CcG"],
  ["Bot ended", "a3hHLZU5RBLPjmB5aNa74Nq1fAceFEQuzZoLXKYYVKgCvj98Jq6CwVJA5BDKcDh2Gb5fqDMdmKkDFwCf6H45Bok"],
  ["Chainlink price report", "2zUgbaq9R1tBVHDuFg8AxRMr2wcoqqzqxk4DnNsfZq45FpEjC2b4Ybx3o88dBPgiEFFjaYFBdo5zJdTqkXUQi5Wh"],
];
const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;
const ago = (ts: number) => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - ts) / 60));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
};

// Estimated yearly market value of each metal.
const MARKET_VALUE: Record<string, string> = { ANTIMONY: "~$1.5B", TUNGSTEN_APT: "~$5B", NDPR_OXIDE: "~$5B" };

export default function Landing() {
  const { markets } = useMineralFutures(null);
  const live = COMMODITIES.filter((c) => markets[c]);
  const updated = Math.max(0, ...live.map((c) => markets[c]!.lastPriceUpdate));

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navigation />

      <main className="flex-1 pt-36 pb-16 px-6">
        <div className="max-w-3xl mx-auto text-center">
          <a
            href="https://chain.link/cre"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-secondary/40 px-4 py-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6"
          >
            <Hexagon className="w-4 h-4 text-primary" /> Prices delivered by Chainlink CRE · Built on Solana
          </a>
          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight leading-tight">
            The first exchange for <span className="text-primary">antimony and rare earths</span>
          </h1>
          <p className="mt-6 text-lg text-muted-foreground">
            Go long or short on the metals behind defence, chips and clean energy, with SOL, up to 10x. Every price is public and on-chain.
          </p>
          <div className="mt-10 flex flex-col sm:flex-row gap-3 justify-center">
            <Button asChild size="lg" className="h-12 px-8 text-base">
              <Link to="/trade">
                Start trading <ArrowRight className="w-4 h-4 ml-2" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-12 px-8 text-base">
              <a href={EXPLORER} target="_blank" rel="noreferrer">
                View on Solana
              </a>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-12 px-8 text-base">
              <a href={VIDEO} target="_blank" rel="noreferrer">
                Watch the demo
              </a>
            </Button>
          </div>
        </div>

        {live.length > 0 && (
          <div className="max-w-5xl mx-auto mt-20 flex items-center gap-2 text-sm text-muted-foreground">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            Live on-chain prices · updated {ago(updated)}
          </div>
        )}
        {live.length > 0 && (
          <div className="max-w-5xl mx-auto mt-3 grid sm:grid-cols-3 gap-3">
            {live.map((c) => (
              <Link
                key={c}
                to="/trade"
                className="rounded-xl border border-border/50 bg-[hsl(240,10%,8%)] p-4 hover:border-primary/40 transition-all"
              >
                <div className="flex items-center gap-2 text-sm text-muted-foreground uppercase font-semibold">
                  <span>{COMMODITY_ICON[c]}</span>
                  {COMMODITY_LABEL[c]}
                </div>
                <div className="mt-2 text-xl font-mono font-bold">{usd(markets[c]!.markPrice)}</div>
                <div className="text-xs text-muted-foreground">per ton</div>
                {MARKET_VALUE[c] && (
                  <div className="mt-3 text-xs text-muted-foreground">Market value: {MARKET_VALUE[c]} a year</div>
                )}
              </Link>
            ))}
          </div>
        )}

        <div className="max-w-5xl mx-auto mt-16 rounded-xl border border-primary/30 p-5 text-left">
          <h2 className="font-semibold text-center">Try it in 3 steps</h2>
          <ol className="mt-3 grid sm:grid-cols-3 gap-3 text-sm text-muted-foreground">
            <li><span className="text-primary font-mono mr-2">1</span>Switch Phantom to devnet.</li>
            <li>
              <span className="text-primary font-mono mr-2">2</span>Get free SOL at{" "}
              <a href="https://faucet.solana.com" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                faucet.solana.com
              </a>
              .
            </li>
            <li>
              <span className="text-primary font-mono mr-2">3</span>
              <Link to="/trade" className="text-primary hover:underline">Trade</Link> or{" "}
              <Link to="/bot" className="text-primary hover:underline">create a grid bot</Link>.
            </li>
          </ol>
        </div>

        <div className="max-w-5xl mx-auto mt-16 grid sm:grid-cols-3 gap-3 text-left">
          {[
            ["For producers and buyers", "Hedge antimony, tungsten or NdPr prices."],
            ["For traders", "Get exposure to critical minerals without handling a tonne."],
            ["Why Solana", "Low fees and fast confirmation make it practical to check grid bots and liquidations every minute, even for small positions."],
          ].map(([t, d]) => (
            <div key={t} className="rounded-xl border border-border/50 bg-[hsl(240,10%,8%)] p-5">
              <div className="font-semibold text-primary">{t}</div>
              <div className="mt-1 text-sm text-muted-foreground">{d}</div>
            </div>
          ))}
        </div>

        <div className="max-w-5xl mx-auto mt-16 text-center">
          <h2 className="text-2xl font-bold">Proof on-chain</h2>
          <p className="mt-2 text-sm text-muted-foreground">Real transactions from our program. Click to check them on Solana Explorer.</p>
          <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-3">
            {PROOF.map(([label, sig]) => (
              <a key={sig} href={tx(sig)} target="_blank" rel="noreferrer"
                className="rounded-xl border border-border/50 p-4 text-sm font-semibold hover:border-primary/40 transition-all">
                {label} <span className="text-primary">↗</span>
              </a>
            ))}
          </div>
          <a href={GITHUB} target="_blank" rel="noreferrer" className="mt-4 inline-block text-sm text-primary hover:underline">
            Read the code on GitHub
          </a>
        </div>

        <div className="max-w-5xl mx-auto mt-16 text-left">
          <h2 className="text-2xl font-bold text-center">How it works</h2>
          <div className="mt-6 grid sm:grid-cols-3 gap-3">
            {[
              ["1", "A real price, on-chain", "Metals-API spot prices are fetched by a Chainlink CRE workflow and written to Solana every 4 hours."],
              ["2", "Trade or automate", "Open a long or short with SOL, or let the grid bot buy dips and sell rises inside a range you set."],
              ["3", "Paid from an open pot", "Winners are paid from an on-chain pot that anyone can inspect. Your collateral is never lent out."],
            ].map(([n, t, d]) => (
              <div key={n} className="rounded-xl border border-border/50 p-5 text-left">
                <div className="text-primary font-mono text-sm">{n}</div>
                <div className="mt-1 font-semibold">{t}</div>
                <div className="mt-1 text-sm text-muted-foreground">{d}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="max-w-5xl mx-auto mt-16 text-left">
          <h2 className="text-2xl font-bold text-center">Built like a real venue</h2>
          <div className="mt-6 grid sm:grid-cols-2 gap-3">
            {[
              ["Margin and risk engine", "Up to 10x leverage. Profit counts up to a 30% price move and is paid from the market's free pot, never from other traders' collateral."],
              ["Liquidations and keepers", "Keepers run grid bots and liquidations around the clock. The liquidator is open source, and anyone can run one and earn the reward."],
              ["Oracle and price feed", "We use Chainlink and Metals-API for our price feed."],
              ["Agent-ready", "Every market is plain on-chain state with a small JavaScript client, so trading agents can read it and trade it."],
            ].map(([t, d]) => (
              <div key={t} className="rounded-xl border border-border/50 p-5">
                <div className="font-semibold">{t}</div>
                <div className="mt-1 text-sm text-muted-foreground">{d}</div>
              </div>
            ))}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
