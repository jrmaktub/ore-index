import { useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ONCHAIN_FROM, usePriceHistory } from "@/hooks/usePriceHistory";
import { COMMODITY_LABEL, type CommodityName } from "@/constants/mineralFutures";

type TimeFrame = "1H" | "4H" | "1D" | "1W" | "1M" | "ALL";
const RANGE: Record<TimeFrame, number> = { "1H": 3600, "4H": 14400, "1D": 86400, "1W": 604800, "1M": 2592000, ALL: Infinity };

const fmtUsd = (n: number) => `$${Math.round(n).toLocaleString()}`;
const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const fmtTime = (ts: number) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export default function PriceChart({
  commodity,
  refreshKey,
  icon,
}: {
  commodity: CommodityName;
  refreshKey?: unknown;
  icon?: string;
}) {
  const { points: all, loading } = usePriceHistory(commodity, refreshKey);
  const [tf, setTf] = useState<TimeFrame>("ALL");

  const now = Date.now() / 1000;
  const inRange = all.filter((p) => now - p.ts <= RANGE[tf]);
  // Keep the line drawable: carry the last price before the window into it.
  const before = all.filter((p) => now - p.ts > RANGE[tf]).pop();
  const points = before ? [{ ts: now - RANGE[tf], price: before.price }, ...inRange] : inRange;
  if (points.length === 1) points.push({ ts: now, price: points[0].price });

  const last = all.length ? all[all.length - 1].price : 0;
  const first = points.length ? points[0].price : last;
  const change = last - first;
  const pct = first ? (change / first) * 100 : 0;
  const up = change >= 0;
  const color = up ? "hsl(145,80%,50%)" : "hsl(0,80%,60%)";

  const prices = points.map((p) => p.price);
  const min = prices.length ? Math.min(...prices) : 0;
  const max = prices.length ? Math.max(...prices) : 0;
  const pad = (max - min) * 0.15 || last * 0.02;
  const span = points.length ? points[points.length - 1].ts - points[0].ts : 0;
  const tick = span < 2 * 86400 ? fmtTime : fmtDate;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          {icon && <span className="text-lg">{icon}</span>}
          <span className="font-bold uppercase">{COMMODITY_LABEL[commodity]}</span>
          <span className="font-mono font-bold">{last ? fmtUsd(last) : "—"}</span>
          {last > 0 && (
            <span className="font-mono text-xs" style={{ color }}>
              {up ? "+" : ""}
              {Math.round(change).toLocaleString()} ({up ? "+" : ""}
              {pct.toFixed(2)}%)
            </span>
          )}
        </div>
        <div className="flex gap-1">
          {(["ALL", "1M", "1W", "1D", "4H", "1H"] as TimeFrame[]).map((t) => (
            <button
              key={t}
              onClick={() => setTf(t)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                tf === t ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="h-64">
        {loading ? (
          <div className="h-full flex items-center justify-center text-sm text-muted-foreground">Loading prices…</div>
        ) : points.length < 2 ? (
          <div className="h-full flex items-center justify-center text-sm text-muted-foreground">No price updates yet</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.25} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="ts"
                type="number"
                domain={["dataMin", "dataMax"]}
                tickFormatter={tick}
                tick={{ fontSize: 11, fill: "hsl(0,0%,55%)" }}
                axisLine={false}
                tickLine={false}
                minTickGap={40}
              />
              <YAxis
                domain={[min - pad, max + pad]}
                tickFormatter={fmtUsd}
                tick={{ fontSize: 11, fill: "hsl(0,0%,55%)" }}
                axisLine={false}
                tickLine={false}
                width={78}
              />
              <Tooltip
                contentStyle={{ background: "hsl(240,10%,10%)", border: "1px solid hsl(240,5%,20%)", borderRadius: 8, fontSize: 12 }}
                labelFormatter={(ts: number) => (ts < ONCHAIN_FROM ? fmtDate(ts) : new Date(ts * 1000).toLocaleString())}
                formatter={(v: number) => [`${fmtUsd(v)}/ton`, "Price"]}
              />
              <Area type="stepAfter" dataKey="price" stroke={color} strokeWidth={2} fill="url(#priceFill)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground mt-2">Daily spot history from Metals-API, then on-chain updates every 4 hours.</p>
    </div>
  );
}
