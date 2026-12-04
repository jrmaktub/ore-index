import { useEffect, useMemo, useRef, useState } from "react";
import { Bot as BotIcon, Play, Square, Wallet } from "lucide-react";
import { toast, Toaster } from "sonner";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useSolanaWallet } from "@/hooks/useSolanaWallet";
import { useMineralFutures } from "@/hooks/useMineralFutures";
import { usePriceHistory } from "@/hooks/usePriceHistory";
import { COMMODITIES, COMMODITY_LABEL, LEVERAGE_OPTIONS, MARKET_PDAS, type CommodityName } from "@/constants/mineralFutures";
import { calcPnl } from "@/lib/futuresMath";

const LAMPORTS = 1_000_000_000;
const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;

type Log = { t: string; msg: string };

/** Mean reversion: price below its recent average -> long (0), above -> short (1). */
export function signal(prices: number[], thresholdPct: number): { direction: 0 | 1; off: number } | null {
  if (prices.length < 3) return null;
  const last = prices[prices.length - 1];
  const rest = prices.slice(0, -1);
  const avg = rest.reduce((s, x) => s + x, 0) / rest.length;
  const off = ((last - avg) / avg) * 100;
  if (off >= thresholdPct) return { direction: 1, off };
  if (off <= -thresholdPct) return { direction: 0, off };
  return null;
}

export default function Bot() {
  const wallet = useSolanaWallet();
  const { connected, publicKey, provider, connect, isPhantomInstalled } = wallet;
  const { markets, positions, solBalance, refresh, openPosition, closePosition } = useMineralFutures(publicKey);

  const [commodity, setCommodity] = useState<CommodityName>("ANTIMONY");
  const [sizeSol, setSizeSol] = useState("0.05");
  const [leverage, setLeverage] = useState(2);
  const [threshold, setThreshold] = useState("1");
  const [takeProfit, setTakeProfit] = useState("20");
  const [stopLoss, setStopLoss] = useState("15");
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<Log[]>([]);
  const busy = useRef(false);

  const { points } = usePriceHistory(commodity, markets[commodity]?.lastPriceUpdate);
  const market = markets[commodity] ?? null;
  const mine = useMemo(() => positions.filter((p) => p.market === MARKET_PDAS[commodity]), [positions, commodity]);

  const say = (msg: string) => setLog((l) => [{ t: new Date().toLocaleTimeString(), msg }, ...l].slice(0, 40));

  // Latest values for the timer without restarting it.
  const live = useRef({ market, mine, points, solBalance });
  live.current = { market, mine, points, solBalance };

  useEffect(() => {
    if (!running || !provider) return;
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const { market: m, mine: open, points: pts, solBalance: bal } = live.current;
        if (!m) return;
        for (const pos of open) {
          const pnl = calcPnl(pos.direction, m.markPrice, pos.entryPrice, pos.collateral, pos.leverage);
          const pct = pos.collateral ? (pnl / pos.collateral) * 100 : 0;
          if (pct >= parseFloat(takeProfit) || pct <= -parseFloat(stopLoss)) {
            const tx = await closePosition(provider, pos);
            say(`Closed ${pos.direction === 0 ? "long" : "short"} at ${usd(m.markPrice)} (${pct.toFixed(1)}%) ${tx.slice(0, 8)}`);
          }
        }
        if (open.length === 0) {
          const s = signal(pts.map((p) => p.price), parseFloat(threshold));
          const lamports = Math.round(parseFloat(sizeSol) * LAMPORTS);
          if (s && lamports / LAMPORTS <= bal) {
            const tx = await openPosition(provider, m, s.direction, lamports, leverage);
            say(`Opened ${s.direction === 0 ? "long" : "short"} at ${usd(m.markPrice)}, price ${s.off.toFixed(1)}% from average ${tx.slice(0, 8)}`);
          }
        }
        await refresh();
      } catch (e) {
        say(`Error: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`);
        setRunning(false);
      } finally {
        busy.current = false;
      }
    };
    tick();
    const id = setInterval(tick, 20_000);
    return () => clearInterval(id);
  }, [running, provider, takeProfit, stopLoss, threshold, sizeSol, leverage, openPosition, closePosition, refresh]);

  const field = "bg-secondary/40 border border-border/50 rounded-md h-9 px-2 text-sm text-foreground";

  return (
    <div className="min-h-screen bg-background">
      <Toaster theme="dark" position="top-center" />
      <Navigation />
      <main className="pt-24 pb-12 px-3 sm:px-6 max-w-5xl mx-auto">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
              <BotIcon className="w-6 h-6 text-primary" /> Trading bot
            </h1>
            <p className="text-sm text-muted-foreground mt-1">Mean reversion on the on-chain price history, with take-profit and stop-loss. Runs in this tab.</p>
          </div>
          {!connected && (
            <Button onClick={connect}>
              <Wallet className="w-4 h-4 mr-2" />
              {isPhantomInstalled ? "Connect Phantom" : "Install Phantom"}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="border-border/50 bg-[hsl(240,10%,8%)]">
            <CardHeader><CardTitle className="text-sm uppercase tracking-wider text-muted-foreground">Strategy</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <label className="flex items-center justify-between gap-3">Market
                <select className={field} value={commodity} disabled={running} onChange={(e) => setCommodity(e.target.value as CommodityName)}>
                  {COMMODITIES.filter((c) => markets[c]).map((c) => <option key={c} value={c}>{COMMODITY_LABEL[c]}</option>)}
                </select>
              </label>
              <label className="flex items-center justify-between gap-3">Size per trade (SOL)
                <Input className="w-28 h-9" value={sizeSol} disabled={running} onChange={(e) => setSizeSol(e.target.value)} />
              </label>
              <label className="flex items-center justify-between gap-3">Leverage
                <select className={field} value={leverage} disabled={running} onChange={(e) => setLeverage(Number(e.target.value))}>
                  {LEVERAGE_OPTIONS.filter((l) => l <= 5).map((l) => <option key={l} value={l}>{l}x</option>)}
                </select>
              </label>
              <label className="flex items-center justify-between gap-3">Enter when price is off average by (%)
                <Input className="w-28 h-9" value={threshold} disabled={running} onChange={(e) => setThreshold(e.target.value)} />
              </label>
              <label className="flex items-center justify-between gap-3">Take profit (% of collateral)
                <Input className="w-28 h-9" value={takeProfit} disabled={running} onChange={(e) => setTakeProfit(e.target.value)} />
              </label>
              <label className="flex items-center justify-between gap-3">Stop loss (% of collateral)
                <Input className="w-28 h-9" value={stopLoss} disabled={running} onChange={(e) => setStopLoss(e.target.value)} />
              </label>
              <Button
                className="w-full" variant={running ? "outline" : "default"} disabled={!connected || !market}
                onClick={() => { setRunning(!running); say(running ? "Stopped" : "Started"); if (!running) toast.message("Bot running. Approve each trade in your wallet."); }}
              >
                {running ? <><Square className="w-4 h-4 mr-2" />Stop</> : <><Play className="w-4 h-4 mr-2" />Start bot</>}
              </Button>
            </CardContent>
          </Card>

          <Card className="border-border/50 bg-[hsl(240,10%,8%)]">
            <CardHeader><CardTitle className="text-sm uppercase tracking-wider text-muted-foreground">Status</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between"><span>Price</span><span>{market ? usd(market.markPrice) + "/t" : "-"}</span></div>
              <div className="flex justify-between"><span>Price points</span><span>{points.length}</span></div>
              <div className="flex justify-between"><span>Open positions</span><span>{mine.length}</span></div>
              <div className="flex justify-between"><span>Balance</span><span>{solBalance.toFixed(3)} SOL</span></div>
              <div className="pt-2 border-t border-border/40 max-h-64 overflow-auto space-y-1 font-mono text-xs text-muted-foreground">
                {log.length === 0 ? "No activity yet." : log.map((l, i) => <div key={i}>{l.t} {l.msg}</div>)}
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
