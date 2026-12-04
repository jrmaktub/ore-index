// OreIndex price feed: Metals-API spot quotes in USD per tonne.
//
// One request returns every market. Metals-API converts to tonnes with unit=Ton; tungsten is read
// from the unconverted USD-per-troy-ounce quote. Pure functions, no Node APIs: the price job (Node)
// and the Chainlink CRE workflow (WASM) share them.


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

/** Largest move sent in one update. The program accepts up to 25%. */
export const MAX_STEP = 0.2;

/** The next price to send: the target, or a MAX_STEP move toward it. Whole dollars. */
export function stepToward(current, target, maxStep = MAX_STEP) {
  if (!(current > 0)) return Math.round(target);
  const hi = Math.floor(current * (1 + maxStep)), lo = Math.ceil(current * (1 - maxStep));
  return Math.round(Math.min(hi, Math.max(lo, target)));
}
