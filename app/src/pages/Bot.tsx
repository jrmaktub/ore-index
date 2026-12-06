import { useEffect, useMemo, useRef, useState } from "react";
import { Bot as BotIcon, ChevronDown, ChevronUp } from "lucide-react";
import { toast, Toaster } from "sonner";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import PriceChart from "@/components/PriceChart";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useSolanaWallet } from "@/hooks/useSolanaWallet";
import { useMineralFutures, type PositionData } from "@/hooks/useMineralFutures";
import { COMMODITIES, COMMODITY_ICON, COMMODITY_LABEL, RPC_URL, getPositionPDA, type CommodityName } from "@/constants/mineralFutures";
import { calcPnl } from "@/lib/futuresMath";
import { botWalletFromSignature, botWalletMessage } from "@/lib/botWallet";
import { decide, levels, profitPerGrid, type GridBot } from "@/lib/grid";

const SOL = 1_000_000_000;
const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;
const sol = (lamports: number) => (lamports / SOL).toFixed(4);
const sign = (lamports: number) => (lamports >= 0 ? "+" : "") + sol(lamports);
const GREEN = "hsl(145,80%,50%)";
const RED = "hsl(0,80%,60%)";
const MIN_PER_GRID = 0.01;

const storeKey = (owner: string) => `oreindex-grid-bots:${owner}`;
const walletKey = (owner: string) => `oreindex-bot-wallet:${owner}`;
const loadWallet = (owner: string): Keypair | null => {
  try { const raw = localStorage.getItem(walletKey(owner)); return raw ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))) : null; } catch { return null; }
};
const connection = new Connection(RPC_URL, "confirmed");
const FEE_BUFFER = 0.03; // SOL kept in the bot wallet for fees
const load = (owner: string): GridBot[] => {
  try { return JSON.parse(localStorage.getItem(storeKey(owner)) ?? "[]"); } catch { return []; }
};

export default function Bot() {
  const { connected, publicKey, provider, connect, isPhantomInstalled } = useSolanaWallet();
  // The bot trades from its own small wallet, so it never needs a wallet popup.
  const [botKp, setBotKp] = useState<Keypair | null>(null);
  const botKey = botKp ? botKp.publicKey.toBase58() : null;
  const { markets, positions, solBalance: botBalance, refresh, openPosition, closePosition } = useMineralFutures(botKey);
  const solBalance = botBalance;
  const [userBalance, setUserBalance] = useState(0);
  const botSigner = useMemo(
    () => (botKp ? { signTransaction: async (tx: Transaction) => { tx.partialSign(botKp); return tx; } } : null),
    [botKp]
  );

  const [commodity, setCommodity] = useState<CommodityName>("ANTIMONY");
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [count, setCount] = useState(5);
  const [invest, setInvest] = useState("");
  const [bots, setBots] = useState<GridBot[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const market = markets[commodity] ?? null;
  const price = market?.markPrice ?? 0;

  useEffect(() => { if (publicKey) { setBots(load(publicKey)); setBotKp(loadWallet(publicKey)); } }, [publicKey]);
  const refreshUser = async () => { if (publicKey) setUserBalance((await connection.getBalance(new PublicKey(publicKey))) / SOL); };
  useEffect(() => { refreshUser(); }, [publicKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const botsRef = useRef(bots);
  const save = (next: GridBot[]) => {
    botsRef.current = next;
    setBots(next);
    if (publicKey) localStorage.setItem(storeKey(publicKey), JSON.stringify(next));
  };

  // Fill the range around the current price when the market or price first loads.
  useEffect(() => {
    if (price) { setLower(String(Math.round(price * 0.92))); setUpper(String(Math.round(price * 1.08))); }
  }, [commodity, price === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const lo = parseFloat(lower), hi = parseFloat(upper), inv = parseFloat(invest);
  const rangeOk = lo > 0 && hi > lo;
  const perGridSol = inv / count;
  const [pMin, pMax] = rangeOk ? profitPerGrid(lo, hi, count) : [0, 0];
  const problem =
    !connected ? "Connect your wallet" :
    !rangeOk ? "Upper price must be above lower price" :
    !(inv > 0) ? "Enter an investment" :
    perGridSol < MIN_PER_GRID ? `Each grid needs at least ${MIN_PER_GRID} SOL` :
    inv + FEE_BUFFER > userBalance + botBalance ? "Not enough SOL" : null;

  const live = useRef({ markets, positions, solBalance });
  live.current = { markets, positions, solBalance };
  const busy = useRef(false);

  const posOf = (key?: string) => (key ? live.current.positions.find((p) => p.publicKey === key) : undefined);

  async function openGrid(bot: GridBot, i: number) {
    const m = live.current.markets[bot.commodity as CommodityName];
    if (!m || !botSigner || !botKey) return;
    const nonce = Math.floor(Date.now() / 1000) + i;
    await openPosition(botSigner, m, 0, bot.perGrid, 1, nonce);
    bot.grids[i].posKey = getPositionPDA(new PublicKey(botKey), new PublicKey(m.address), nonce).toBase58();
  }

  async function closeGrid(bot: GridBot, i: number, pos: PositionData) {
    const m = live.current.markets[bot.commodity as CommodityName];
    if (!botSigner || !m) return;
    const pnl = calcPnl(pos.direction, m.markPrice, pos.entryPrice, pos.collateral, pos.leverage);
    await closePosition(botSigner, pos);
    bot.grids[i].realized += pnl;
    bot.grids[i].trades += 1;
    bot.grids[i].posKey = undefined;
  }

  // Every 15 seconds: apply the grid rules to each bot.
  useEffect(() => {
    if (!botSigner || !botKey) return;
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        for (const bot of botsRef.current) {
          const m = live.current.markets[bot.commodity as CommodityName];
          if (!m) continue;
          bot.grids.forEach((g) => { if (g.posKey && !posOf(g.posKey)) g.posKey = undefined; });
          const actions = decide(bot.lower, bot.upper, bot.count, m.markPrice, bot.grids.map((g) => !!g.posKey), bot.started);
          for (const a of actions) {
            if (a.kind === "close") await closeGrid(bot, a.grid, posOf(bot.grids[a.grid].posKey)!);
            else if (live.current.solBalance * SOL > bot.perGrid) await openGrid(bot, a.grid);
          }
          bot.started = true;
          save([...botsRef.current]);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message.slice(0, 120) : "Trade failed");
        save([...botsRef.current]);
      } finally {
        busy.current = false;
      }
    };
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, [botSigner, botKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function transfer(from: "user" | "bot", kp: Keypair, lamports: number) {
    const user = new PublicKey(publicKey!);
    const payer = from === "user" ? user : kp.publicKey;
    const tx = new Transaction().add(SystemProgram.transfer({
      fromPubkey: payer, toPubkey: from === "user" ? kp.publicKey : user, lamports,
    }));
    tx.feePayer = payer;
    tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
    if (from === "bot") tx.partialSign(kp);
    const signed: Transaction = from === "user" ? (await provider.signTransaction(tx)) as Transaction : tx;
    const sig = await connection.sendRawTransaction(signed.serialize());
    await connection.confirmTransaction(sig, "confirmed");
    await Promise.all([refresh(), refreshUser()]);
  }

  /** Signs once with your wallet to get your bot wallet back (or make it). */
  async function unlockBotWallet(): Promise<Keypair> {
    const { signature } = await provider!.signMessage(new TextEncoder().encode(botWalletMessage(publicKey!)), "utf8");
    const kp = await botWalletFromSignature(signature);
    const old = localStorage.getItem(walletKey(publicKey!));
    if (old) localStorage.setItem(`${walletKey(publicKey!)}:previous`, old);
    localStorage.setItem(walletKey(publicKey!), JSON.stringify(Array.from(kp.secretKey)));
    setBotKp(kp);
    return kp;
  }

  async function restore() {
    setWorking(true);
    try {
      await unlockBotWallet();
      toast.success("Bot wallet restored");
    } catch (e) {
      toast.error(e instanceof Error ? e.message.slice(0, 120) : "Could not restore");
    } finally {
      setWorking(false);
    }
  }

  /** Closes every position the bot wallet holds and sends all of its SOL to your wallet. */
  async function withdrawAll() {
    if (!botSigner || !botKp) return;
    busy.current = true;
    setWorking(true);
    try {
      for (const pos of live.current.positions) await closePosition(botSigner, pos);
      save([]);
      const lamports = await connection.getBalance(botKp.publicKey);
      if (lamports > 5_000) await transfer("bot", botKp, lamports - 5_000);
      toast.success("All positions closed, SOL returned.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message.slice(0, 120) : "Could not withdraw");
    } finally {
      busy.current = false;
      setWorking(false);
      refresh();
    }
  }

  async function create() {
    if (problem || !market) return toast.error(problem ?? "Market not loaded");
    setWorking(true);
    try {
      // First bot: sign to unlock the bot wallet, then top it up from your wallet.
      // An empty wallet is replaced too, so every funded one can be restored by signing.
      const reuse = botKp && (bots.length > 0 || positions.length > 0 || botBalance > 0.001);
      const kp = reuse ? botKp : await unlockBotWallet();
      const have = (await connection.getBalance(kp.publicKey)) / SOL;
      const need = inv + FEE_BUFFER - have;
      if (need > 0) await transfer("user", kp, Math.ceil(need * SOL));
      const bot: GridBot = {
        id: String(Date.now()), commodity, lower: lo, upper: hi, count,
        perGrid: Math.round((inv / count) * SOL), createdAt: Date.now(), started: false,
        grids: Array.from({ length: count }, () => ({ realized: 0, trades: 0 })),
      };
      save([bot, ...botsRef.current]);
      setInvest("");
      toast.success("Bot running.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message.slice(0, 120) : "Could not create bot");
    } finally {
      setWorking(false);
    }
  }

  async function end(bot: GridBot) {
    if (!botSigner || !botKp) return;
    busy.current = true;
    setWorking(true);
    try {
      for (let i = 0; i < bot.grids.length; i++) {
        const pos = posOf(bot.grids[i].posKey);
        if (pos) await closeGrid(bot, i, pos);
      }
      save(botsRef.current.filter((b) => b.id !== bot.id));
      // With no bots left, send the SOL back to your wallet.
      if (botsRef.current.length === 0) {
        const lamports = await connection.getBalance(botKp.publicKey);
        if (lamports > 10_000) await transfer("bot", botKp, lamports - 5_000);
      }
      toast.success("Bot ended. Positions closed, SOL returned.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message.slice(0, 120) : "Could not close");
      save([...botsRef.current]);
    } finally {
      busy.current = false;
      setWorking(false);
      refresh();
    }
  }

  const stats = (bot: GridBot) => {
    const m = markets[bot.commodity as CommodityName];
    const realized = bot.grids.reduce((s, g) => s + g.realized, 0);
    const floating = bot.grids.reduce((s, g) => {
      const p = positions.find((x) => x.publicKey === g.posKey);
      return s + (p && m ? calcPnl(p.direction, m.markPrice, p.entryPrice, p.collateral, p.leverage) : 0);
    }, 0);
    return { realized, floating, trades: bot.grids.reduce((s, g) => s + g.trades, 0), m };
  };

  const field = "bg-secondary/40 border border-border/50 rounded-md h-10 px-3 text-sm text-foreground w-full";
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
                      onClick={() => setInvest(String(Math.floor(Math.max(0, userBalance + botBalance - FEE_BUFFER - 0.01) * p) / 100))}>{p}%</button>
                  ))}
                </div>
                <div className="flex justify-between text-xs text-muted-foreground mt-1">
                  <span>Available</span><span>{userBalance.toFixed(3)} SOL</span>
                </div>
                {inv > 0 && <div className="text-xs text-muted-foreground mt-1">{(perGridSol).toFixed(3)} SOL per grid</div>}
              </div>

              <Button className="w-full h-11" disabled={working || (connected && !market)} onClick={connected ? create : connect}>
                {!connected ? (isPhantomInstalled ? "Connect Phantom" : "Install Phantom") : (problem ?? "Create")}
              </Button>
            </CardContent>
          </Card>
        </div>

        <Card className="border-border/50 bg-[hsl(240,10%,8%)] mt-4">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Running bots {bots.length ? `(${bots.length})` : ""}</CardTitle>
              {botKp && (
                <div className="text-xs text-muted-foreground flex items-center gap-3">
                  <span>Bot wallet {botKey!.slice(0, 4)}...{botKey!.slice(-4)} · {botBalance.toFixed(3)} SOL</span>
                  <button className="text-primary" onClick={() => { navigator.clipboard.writeText(JSON.stringify(Array.from(botKp.secretKey))); toast.success("Bot wallet key copied"); }}>Copy key</button>
                  {(positions.length > 0 || botBalance > 0.001) && (
                    <button className="text-primary" disabled={working} onClick={withdrawAll}>Withdraw all</button>
                  )}
                </div>
              )}
              {connected && !botKp && (
                <button className="text-xs text-primary" disabled={working} onClick={restore}>Restore my bot wallet</button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground mb-2">
              Bots trade while this page is open. Your funds stay in your bot wallet, and you can withdraw them any time from any device.
            </p>
            {bots.length === 0 ? (
              <div className="text-sm text-muted-foreground py-6 text-center">No bots yet.</div>
            ) : (
              <div className="divide-y divide-border/40">
                {bots.map((b) => {
                  const s = stats(b);
                  const lv = levels(b.lower, b.upper, b.count);
                  return (
                    <div key={b.id} className="py-3">
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center text-sm">
                        <div className="font-semibold">{COMMODITY_ICON[b.commodity as CommodityName]} {COMMODITY_LABEL[b.commodity as CommodityName]}</div>
                        <div className="text-muted-foreground">{usd(b.lower)} - {usd(b.upper)}</div>
                        <div>{sol(b.perGrid * b.count)} SOL</div>
                        <div style={pnlColor(s.realized)}>{sign(s.realized)} <span className="text-muted-foreground text-xs">grid ({s.trades})</span></div>
                        <div style={pnlColor(s.floating)}>{sign(s.floating)} <span className="text-muted-foreground text-xs">floating</span></div>
                        <div className="flex gap-2 justify-end">
                          <Button size="sm" variant="ghost" onClick={() => setOpen(open === b.id ? null : b.id)}>
                            Details {open === b.id ? <ChevronUp className="w-3 h-3 ml-1" /> : <ChevronDown className="w-3 h-3 ml-1" />}
                          </Button>
                          <Button size="sm" variant="outline" disabled={working} onClick={() => end(b)}>End</Button>
                        </div>
                      </div>
                      {open === b.id && (
                        <div className="mt-3 text-xs">
                          <div className="grid grid-cols-4 text-muted-foreground mb-1"><span>Grid</span><span>Buy</span><span>Sell</span><span>Status</span></div>
                          {b.grids.map((g, i) => (
                            <div key={i} className="grid grid-cols-4 py-0.5">
                              <span>{i + 1}</span>
                              <span style={{ color: GREEN }}>{usd(lv[i])}</span>
                              <span style={{ color: RED }}>{usd(lv[i + 1])}</span>
                              <span>{g.posKey ? "Holding" : "Waiting to buy"}</span>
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
