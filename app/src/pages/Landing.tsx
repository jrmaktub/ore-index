import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { useMineralFutures } from "@/hooks/useMineralFutures";
import { COMMODITIES, COMMODITY_ICON, COMMODITY_LABEL, MINERAL_FUTURES_PROGRAM_ID } from "@/constants/mineralFutures";

const EXPLORER = `https://explorer.solana.com/address/${MINERAL_FUTURES_PROGRAM_ID.toBase58()}?cluster=devnet`;
const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;

export default function Landing() {
  const { markets } = useMineralFutures(null);
  const live = COMMODITIES.filter((c) => markets[c]);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navigation />

      <main className="flex-1 pt-36 pb-16 px-6">
        <div className="max-w-3xl mx-auto text-center">
          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight leading-tight">
            The first exchange for <span className="text-primary">antimony and rare earths</span>
          </h1>
          <p className="mt-6 text-lg text-muted-foreground">
            Perpetual futures on Solana for the metals nobody lists: antimony, tungsten and NdPr. Daily prices, live on-chain.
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
          </div>
        </div>

        {live.length > 0 && (
          <div className="max-w-5xl mx-auto mt-20 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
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
              </Link>
            ))}
          </div>
        )}

        <div className="max-w-5xl mx-auto mt-16 grid sm:grid-cols-3 gap-3">
          {[
            ["1", "Priced on-chain", "Every market has a public price and history on Solana."],
            ["2", "Go long or short", "Trade with SOL, up to 10x, settled in SOL."],
            ["3", "Paid from a shared reserve", "Winners are paid from an on-chain reserve anyone can inspect."],
          ].map(([n, t, d]) => (
            <div key={n} className="rounded-xl border border-border/50 p-5 text-left">
              <div className="text-primary font-mono text-sm">{n}</div>
              <div className="mt-1 font-semibold">{t}</div>
              <div className="mt-1 text-sm text-muted-foreground">{d}</div>
            </div>
          ))}
        </div>

        <div className="max-w-5xl mx-auto mt-16 text-left">
          <h2 className="text-2xl font-bold text-center">Built like a real venue</h2>
          <div className="mt-6 grid sm:grid-cols-2 gap-3">
            {[
              ["Margin and risk engine", "Up to 10x leverage. A trade is only accepted if the reserve can pay it, and the check runs on-chain."],
              ["Liquidations and keepers", "Open-source liquidator and price keeper bots run against the program. Anyone can run one and earn the liquidation reward."],
              ["Oracle and price feed", "Metals-API spot prices, delivered on-chain every 4 hours by a Chainlink CRE workflow, with a 64-point history. The chart reads it directly."],
              ["Agent-ready", "Every market is plain on-chain state with a small TypeScript SDK, so trading agents can read it and trade it."],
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
