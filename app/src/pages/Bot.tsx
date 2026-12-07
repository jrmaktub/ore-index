import { useEffect, useState } from "react";
import { Bot as BotIcon, ChevronDown, ChevronUp } from "lucide-react";
import { toast, Toaster } from "sonner";
import { Connection, PublicKey } from "@solana/web3.js";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import PriceChart from "@/components/PriceChart";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useSolanaWallet } from "@/hooks/useSolanaWallet";
import { useMineralFutures } from "@/hooks/useMineralFutures";
import { useGridBots, type OnChainBot } from "@/hooks/useGridBots";
import { COMMODITIES, COMMODITY_ICON, COMMODITY_LABEL, MARKET_PDAS, RPC_URL, type CommodityName } from "@/constants/mineralFutures";
import { signedUsd, useSolUsd } from "@/hooks/useSolUsd";
import { calcPnl } from "@/lib/futuresMath";
import { levels, profitPerGrid } from "@/lib/grid";

const SOL = 1_000_000_000;
const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;
const sol = (lamports: number) => (lamports / SOL).toFixed(4);
const sign = (lamports: number) => (lamports >= 0 ? "+" : "") + sol(lamports);
const GREEN = "hsl(145,80%,50%)";
const RED = "hsl(0,80%,60%)";
const MIN_PER_GRID = 0.01;
const FEE_BUFFER = 0.01; // SOL kept aside for the account deposit (returned on End) and fees
const connection = new Connection(RPC_URL, "confirmed");
const commodityOf = (market: string) => COMMODITIES.find((c) => MARKET_PDAS[c] === market);

export default function Bot() {
  const { connected, publicKey, provider, connect, isPhantomInstalled } = useSolanaWallet();
  const { markets } = useMineralFutures(publicKey);
  const { bots, createBot, closeBot } = useGridBots(publicKey);
  const [userBalance, setUserBalance] = useState(0);
  const solUsd = useSolUsd();

  const [commodity, setCommodity] = useState<CommodityName>("ANTIMONY");
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [count, setCount] = useState(5);
  const [invest, setInvest] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const market = markets[commodity] ?? null;
  const price = market?.markPrice ?? 0;

  const refreshUser = async () => { if (publicKey) setUserBalance((await connection.getBalance(new PublicKey(publicKey))) / SOL); };
  useEffect(() => { refreshUser(); }, [publicKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fill the range around the current price when the market or price first loads.
  useEffect(() => {
    if (price) { setLower(String(Math.round(price * 0.92))); setUpper(String(Math.round(price * 1.08))); }
  }, [commodity, price === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const lo = Math.round(parseFloat(lower)), hi = Math.round(parseFloat(upper)), inv = parseFloat(invest);
  const rangeOk = lo > 0 && hi > lo;
  const perGridSol = inv / count;
  const [pMin, pMax] = rangeOk ? profitPerGrid(lo, hi, count) : [0, 0];
  const problem =
    !rangeOk ? "Upper price must be above lower price" :
    !(inv > 0) ? "Enter an investment" :
    perGridSol < MIN_PER_GRID ? `Each grid needs at least ${MIN_PER_GRID} SOL` :
    inv + FEE_BUFFER > userBalance ? "Not enough SOL" : null;

  const fail = (e: unknown, fallback: string) => toast.error(e instanceof Error ? e.message.slice(0, 120) : fallback);

  async function create() {
    if (problem || !market || !provider) return toast.error(problem ?? "Market not loaded");
    setWorking(true);
    try {
      await createBot(provider, market, lo, hi, count, Math.floor(perGridSol * SOL));
      setInvest("");
      toast.success("Bot running.");
    } catch (e) {
      fail(e, "Could not create bot");
    } finally {
      setWorking(false);
      refreshUser();
    }
  }

  async function end(bot: OnChainBot) {
    if (!provider) return;
    setWorking(true);
    try {
      await closeBot(provider, bot);
      toast.success("Bot ended. SOL returned to your wallet.");
    } catch (e) {
      fail(e, "Could not end bot");
    } finally {
      setWorking(false);
      refreshUser();
    }
  }

  const floatingOf = (bot: OnChainBot) => {
    const name = commodityOf(bot.market);
    const m = name ? markets[name] : null;
    if (!m) return 0;
    return bot.grids.reduce((s, g) => s + (g.collateral ? calcPnl(0, m.markPrice, g.entryPrice, g.collateral, 1) : 0), 0);
  };

  const label = "text-sm font-semibold text-foreground mb-2";
  const pnlColor = (n: number) => ({ color: n >= 0 ? GREEN : RED });

  return (
    <div className="min-h-screen bg-background">
      <Toaster theme="dark" position="top-center" />
      <Navigation />
      <main className="pt-24 pb-12 px-3 sm:px-6 max-w-[1200px] mx-auto">
        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
              <BotIcon className="w-6 h-6 text-primary" /> Grid bot
            </h1>
            <p className="text-sm text-muted-foreground mt-1">Set a price range. The bot buys dips and sells rises inside it, all day.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-8 border-border/50 bg-[hsl(240,10%,8%)]">
            <CardContent className="p-4">
              <div className="flex flex-wrap gap-2 mb-3">
                {COMMODITIES.filter((c) => markets[c]).map((c) => (
                  <button key={c} onClick={() => setCommodity(c)}
                    className={`px-3 py-1.5 rounded-full text-sm font-semibold border ${c === commodity ? "bg-primary text-primary-foreground border-primary" : "border-border/50 text-muted-foreground"}`}>
                    {COMMODITY_ICON[c]} {COMMODITY_LABEL[c]}
                  </button>
                ))}
              </div>
              <PriceChart commodity={commodity} refreshKey={market?.lastPriceUpdate} icon={COMMODITY_ICON[commodity]} />
            </CardContent>
          </Card>

          <Card className="lg:col-span-4 border-border/50 bg-[hsl(240,10%,8%)]">
            <CardHeader className="pb-2"><CardTitle className="text-base">Create grid bot</CardTitle></CardHeader>
            <CardContent className="space-y-5">
              <div>
                <div className="flex justify-between items-center">
                  <div className={label}>1. Price range (USD/t)</div>
                  <button className="text-xs text-primary mb-2" onClick={() => { setLower(String(Math.round(price * 0.92))); setUpper(String(Math.round(price * 1.08))); }}>Auto</button>
                </div>
                <div className="flex gap-2">
                  <Input className="h-10" value={lower} onChange={(e) => setLower(e.target.value)} placeholder="Lower" />
                  <Input className="h-10" value={upper} onChange={(e) => setUpper(e.target.value)} placeholder="Upper" />
                </div>
                <div className="text-xs text-muted-foreground mt-1">Now {price ? usd(price) : "-"}</div>
              </div>

              <div>
                <div className={label}>2. Number of grids: {count}</div>
                <input type="range" min={2} max={10} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-full accent-[hsl(var(--primary))]" />
                <div className="flex justify-between text-xs text-muted-foreground mt-1">
                  <span>Profit per grid</span>
                  <span>{rangeOk ? `${pMin.toFixed(2)}% - ${pMax.toFixed(2)}%` : "-"}</span>
                </div>
              </div>

              <div>
                <div className={label}>3. Investment (SOL)</div>
                <Input className="h-10" value={invest} onChange={(e) => setInvest(e.target.value)} placeholder="0.00" />
                <div className="flex gap-2 mt-2">
                  {[25, 50, 75, 100].map((p) => (
                    <button key={p} className="flex-1 text-xs rounded border border-border/50 py-1 text-muted-foreground hover:text-foreground"
                      onClick={() => setInvest(String(Math.floor(Math.max(0, userBalance - FEE_BUFFER) * p) / 100))}>{p}%</button>
                  ))}
                </div>
                <div className="flex justify-between text-xs text-muted-foreground mt-1">
                  <span>Available</span><span>{userBalance.toFixed(3)} SOL</span>
                </div>
                {inv > 0 && <div className="text-xs text-muted-foreground mt-1">{(perGridSol).toFixed(3)} SOL per grid</div>}
              </div>

              <Button className="w-full h-11" disabled={working || (connected && !market)} onClick={connected ? create : connect}>
                {!connected ? (isPhantomInstalled ? "Connect Phantom" : "Install Phantom") : (working ? "Approve in Phantom..." : problem ?? "Create")}
              </Button>
            </CardContent>
          </Card>
        </div>

        <Card className="border-border/50 bg-[hsl(240,10%,8%)] mt-4">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Running bots {bots.length ? `(${bots.length})` : ""}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground mb-2">
              Bots run on-chain around the clock, even with this page closed. End a bot any time to get your SOL back.
            </p>
            {bots.length === 0 ? (
              <div className="text-sm text-muted-foreground py-6 text-center">{connected ? "No bots yet." : "Connect your wallet to see your bots."}</div>
            ) : (
              <div className="divide-y divide-border/40">
                {bots.map((b) => {
                  const name = commodityOf(b.market);
                  const floating = floatingOf(b);
                  const lv = levels(b.lower, b.upper, b.count);
                  return (
                    <div key={b.address} className="py-3">
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center text-sm">
                        <div className="font-semibold">{name ? `${COMMODITY_ICON[name]} ${COMMODITY_LABEL[name]}` : "Market"}</div>
                        <div className="text-muted-foreground">{usd(b.lower)} - {usd(b.upper)}</div>
                        <div>{sol(b.perGrid * b.count)} SOL</div>
                        <div style={pnlColor(b.realized)}>
                          {sign(b.realized)} SOL <span className="text-muted-foreground text-xs">grid ({b.trades})</span>
                          <div className="text-xs">{signedUsd(b.realized, solUsd)}</div>
                        </div>
                        <div style={pnlColor(floating)}>
                          {sign(floating)} SOL <span className="text-muted-foreground text-xs">floating</span>
                          <div className="text-xs">{signedUsd(floating, solUsd)}</div>
                        </div>
                        <div className="flex gap-2 justify-end">
                          <Button size="sm" variant="ghost" onClick={() => setOpen(open === b.address ? null : b.address)}>
                            Details {open === b.address ? <ChevronUp className="w-3 h-3 ml-1" /> : <ChevronDown className="w-3 h-3 ml-1" />}
                          </Button>
                          <Button size="sm" variant="outline" disabled={working} onClick={() => end(b)}>End</Button>
                        </div>
                      </div>
                      {open === b.address && (
                        <div className="mt-3 text-xs">
                          <div className="grid grid-cols-4 text-muted-foreground mb-1"><span>Grid</span><span>Buy</span><span>Sell</span><span>Status</span></div>
                          {b.grids.map((g, i) => (
                            <div key={i} className="grid grid-cols-4 py-0.5">
                              <span>{i + 1}</span>
                              <span style={{ color: GREEN }}>{usd(lv[i])}</span>
                              <span style={{ color: RED }}>{usd(lv[i + 1])}</span>
                              <span>{g.collateral ? "Holding" : "Waiting to buy"}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
