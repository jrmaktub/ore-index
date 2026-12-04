// OreIndex Customs Reference Price.
//
// For each market: the volume-weighted unit value (value / net mass) of EU imports from every
// non-EU country over the latest WINDOW months with data, converted to USD per tonne.
//
//   Trade data: Eurostat Comext, dataset DS-045409 (EU trade since 1988 by CN8), CC BY 4.0.
//   FX:         European Central Bank euro reference rate (USD per EUR).
//
// Pure functions, no Node APIs: the daily job (Node) and the Chainlink CRE workflow (WASM) share them.

export const MARKETS = {
  ANTIMONY: { cn8: "81101000", product: "Unwrought antimony; antimony powders" },
  TUNGSTEN_APT: { cn8: "28418000", product: "Tungstates (wolframates)" },
  NDPR_OXIDE: { cn8: "28469050", product: "Compounds of praseodymium, neodymium or samarium" },
};

/** Months averaged. */
export const WINDOW = 3;
/** Minimum imported tonnes across the window for a price to count. */
export const MIN_TONNES = 5;
/** Largest move sent in one update. The program accepts up to 25%. */
export const MAX_STEP = 0.2;

export const ECB_URL = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?lastNObservations=1&format=jsondata";
/** Same ECB reference rates, republished by Frankfurter. Used when the ECB API is down. */
export const ECB_MIRROR_URL = "https://api.frankfurter.app/latest?from=EUR&to=USD";

export function eurostatUrl(months = 8) {
  const products = Object.values(MARKETS).map((m) => `&product=${m.cn8}`).join("");
  return "https://ec.europa.eu/eurostat/api/comext/dissemination/statistics/1.0/data/ds-045409" +
    `?freq=M&reporter=EU&flow=1&indicators=VALUE_IN_EUROS&indicators=QUANTITY_IN_100KG&lastTimePeriod=${months}${products}`;
}

/** USD per EUR from an ECB SDMX-JSON response. */
export function parseEcb(json) {
  let rate;
  if (json.rates) rate = Number(json.rates.USD); // mirror format
  else {
    const series = json.dataSets[0].series;
    const obs = series[Object.keys(series)[0]].observations;
    rate = Number(obs[Object.keys(obs).sort((a, b) => Number(a) - Number(b)).pop()][0]);
  }
  if (!(rate > 0.5 && rate < 2)) throw new Error(`implausible USD/EUR rate ${rate}`);
  return rate;
}

/**
 * Monthly totals per CN8 code from a Eurostat JSON-stat response, summed over individual partner
 * countries (two-letter codes). Aggregates such as EXT_EU or WORLD are skipped so nothing counts twice.
 * Returns { cn8: [{ period, eur, kg }] } sorted by period.
 */
export function monthlyTotals(json) {
  const dims = json.id, size = json.size;
  const inv = {};
  for (const k of dims) {
    inv[k] = [];
    for (const [code, i] of Object.entries(json.dimension[k].category.index)) inv[k][i] = code;
  }
  const acc = {};
  for (const [key, value] of Object.entries(json.value)) {
    let pos = Number(key);
    const c = {};
    for (let d = dims.length - 1; d >= 0; d--) { c[dims[d]] = inv[dims[d]][pos % size[d]]; pos = Math.floor(pos / size[d]); }
    if (c.partner.length !== 2) continue;
    const row = ((acc[c.product] ??= {})[c.time] ??= { period: c.time, eur: 0, kg: 0 });
    if (c.indicators === "VALUE_IN_EUROS") row.eur += value;
    else if (c.indicators === "QUANTITY_IN_100KG") row.kg += value * 100;
  }
  const out = {};
  for (const [cn8, byMonth] of Object.entries(acc)) {
    out[cn8] = Object.values(byMonth).filter((r) => r.eur > 0 && r.kg > 0).sort((a, b) => (a.period < b.period ? -1 : 1));
  }
  return out;
}

/**
 * The reference price for every market with enough data.
 * Returns { NAME: { usdPerTonne, eurPerTonne, tonnes, from, to } }.
 */
export function computeIndex(json, usdPerEur, window = WINDOW) {
  const totals = monthlyTotals(json);
  const out = {};
  for (const [name, m] of Object.entries(MARKETS)) {
    const months = (totals[m.cn8] ?? []).slice(-window);
    if (months.length < window) continue;
    const eur = months.reduce((s, r) => s + r.eur, 0);
    const kg = months.reduce((s, r) => s + r.kg, 0);
    if (kg / 1000 < MIN_TONNES) continue;
    const eurPerTonne = (eur / kg) * 1000;
    out[name] = {
      usdPerTonne: Math.round(eurPerTonne * usdPerEur),
      eurPerTonne: Math.round(eurPerTonne),
      tonnes: Math.round(kg / 1000),
      from: months[0].period,
      to: months[months.length - 1].period,
    };
  }
  return out;
}

/** The next price to send: the target, or a MAX_STEP move toward it. Whole dollars. */
export function stepToward(current, target, maxStep = MAX_STEP) {
  if (!(current > 0)) return Math.round(target);
  const hi = Math.floor(current * (1 + maxStep)), lo = Math.ceil(current * (1 - maxStep));
  return Math.round(Math.min(hi, Math.max(lo, target)));
}

// ---- Metals-API daily spot feed ----
// One request returns every market. Quotes are USD per tonne: the API converts with unit=Ton.
// Tungsten is read from the unconverted USD-per-troy-ounce quote.

export const TROY_OZ_PER_TONNE = 32150.7466;
/** market -> Metals-API symbol, and how to read it. */
export const METALS = {
  ANTIMONY: { symbol: "ANTIMONY" },
  NDPR_OXIDE: { symbol: "NDPR" },
  TUNGSTEN_APT: { symbol: "TUNGSTEN", perTroyOz: true },
};

export function metalsUrl(key) {
  const symbols = Object.values(METALS).map((m) => m.symbol).join(",");
  return `https://metals-api.com/api/latest?access_key=${key}&base=USD&symbols=${symbols}&unit=Ton`;
}

/** { MARKET: usdPerTonne } from a Metals-API latest response. Throws on a bad response. */
export function parseMetals(json) {
  if (!json || json.success !== true || !json.rates) throw new Error(`metals-api: ${json?.error?.info ?? json?.error?.type ?? "bad response"}`);
  const out = {};
  for (const [name, m] of Object.entries(METALS)) {
    const usdPerTonne = m.perTroyOz
      ? Number(json.rates[`USD${m.symbol}`]) * TROY_OZ_PER_TONNE
      : 1 / Number(json.rates[m.symbol]);
    if (!(usdPerTonne > 100 && usdPerTonne < 5_000_000)) throw new Error(`metals-api: implausible ${name} ${usdPerTonne}`);
    out[name] = Math.round(usdPerTonne);
  }
  return out;
}
