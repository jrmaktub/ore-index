import {
  CronCapability, HTTPClient, handler, Runner, SolanaClient, solanaAccountMeta,
  ConsensusAggregationByFields, median, type HTTPSendRequester, type Runtime,
} from "@chainlink/cre-sdk"
import { getBase58Decoder } from "@solana/codecs-strings"
import { PublicKey } from "@solana/web3.js"
import { MineralFutures } from "./contracts/solana/ts/generated/MineralFutures"
// The same price method the daily job uses: Eurostat customs unit values, converted at the ECB rate.
import { ECB_URL, ECB_MIRROR_URL, eurostatUrl, parseEcb, computeIndex, stepToward } from "../../scripts/price-index.mjs"

type Config = {
  schedule: string
  chainSelector: string
  receiverProgramId: string
  forwarderProgramId: string
  forwarderState: string
  rpcUrl: string
  markets: string[]
}

type Prices = { ANTIMONY: number; TUNGSTEN_APT: number; NDPR_OXIDE: number }

const enc = (s: string) => Uint8Array.from(s, (_, i) => s.charCodeAt(i))
const marketKey = (name: string, receiver: PublicKey) =>
  PublicKey.findProgramAddressSync([enc("market"), enc(name)], receiver)[0]

// Base64 without atob/btoa, which the workflow runtime does not provide.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const toBase64 = (b: Uint8Array) => {
  let s = ""
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0)
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=")
  }
  return s
}
const fromBase64 = (s: string) => {
  const clean = s.replace(/=+$/, "")
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let bits = 0, acc = 0, j = 0
  for (const ch of clean) {
    acc = (acc << 6) | B64.indexOf(ch); bits += 6
    if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 255 }
  }
  return out
}
/** Little-endian u64 at an offset, as a Number (prices fit easily). */
const readU64 = (d: Uint8Array, at: number) => {
  let v = 0
  for (let i = 7; i >= 0; i--) v = v * 256 + d[at + i]
  return v
}

const getJson =(requester: HTTPSendRequester, url: string) => {
  const resp = requester.sendRequest({ url, method: "GET" as const, headers: { accept: "application/json" } }).result()
  if (resp.statusCode !== 200) throw new Error(`${url.split("?")[0]} returned ${resp.statusCode}`)
  return JSON.parse(new TextDecoder().decode(resp.body))
}

/** Current on-chain mark prices, read with one getMultipleAccounts call. */
const readMarkPrices = (requester: HTTPSendRequester, config: Config): number[] => {
  const receiver = new PublicKey(config.receiverProgramId)
  const keys = config.markets.map((n) => marketKey(n, receiver).toBase58())
  const rpc = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [keys, { encoding: "base64" }] })
  const resp = requester.sendRequest({
    url: config.rpcUrl, method: "POST" as const,
    headers: { "content-type": "application/json" },
    body: toBase64(enc(rpc)), // the request is plain ASCII
  }).result()
  if (resp.statusCode !== 200) throw new Error(`rpc returned ${resp.statusCode}`)
  const accounts = JSON.parse(new TextDecoder().decode(resp.body)).result.value
  return accounts.map((a: { data: [string, string] } | null) => {
    if (!a) return 0
    return readU64(fromBase64(a.data[0]), 24) // mark_price, same offset as scripts/lib.mjs
  })
}

// Every node independently fetches the customs data, the FX rate and the current on-chain prices,
// computes the reference price and the next step toward it. The DON takes the median per market.
const fetchPrices = (requester: HTTPSendRequester, config: Config): Prices => {
  const step = <T>(label: string, f: () => T): T => {
    try { return f() } catch (e) { throw new Error(`${label}: ${e instanceof Error ? e.message : String(e)}`) }
  }
  let fx: number
  try { fx = step("ecb", () => parseEcb(getJson(requester, ECB_URL))) }
  catch { fx = step("ecb mirror", () => parseEcb(getJson(requester, ECB_MIRROR_URL))) }
  const raw = step("eurostat fetch", () => getJson(requester, eurostatUrl()))
  const index = step("index", () => computeIndex(raw, fx)) as Record<string, { usdPerTonne: number } | undefined>
  const current = step("rpc", () => readMarkPrices(requester, config))
  const out: Record<string, number> = {}
  config.markets.forEach((name, i) => {
    const ref = index[name]
    if (!ref) throw new Error(`no reference data for ${name}`)
    out[name] = stepToward(current[i], ref.usdPerTonne)
  })
  return out as Prices
}

const onCron = (runtime: Runtime<Config>) => {
  const c = runtime.config
  const prices = new HTTPClient()
    .sendRequest(
      runtime,
      fetchPrices,
      ConsensusAggregationByFields<Prices>({
        ANTIMONY: median,
        TUNGSTEN_APT: median,
        NDPR_OXIDE: median,
      })
    )(c)
    .result()

  const receiver = new PublicKey(c.receiverProgramId)
  const state = new PublicKey(c.forwarderState)
  const [authority] = PublicKey.findProgramAddressSync(
    [enc("forwarder"), state.toBytes(), receiver.toBytes()],
    new PublicKey(c.forwarderProgramId)
  )
  const [config] = PublicKey.findProgramAddressSync([enc("report_config")], receiver)
  const program = new MineralFutures(new SolanaClient(BigInt(c.chainSelector)), c.receiverProgramId)

  for (const name of c.markets) {
    const price = Math.round(prices[name as keyof Prices])
    const market = marketKey(name, receiver)
    const [history] = PublicKey.findProgramAddressSync([enc("history"), market.toBytes()], receiver)

    // Indices 0 and 1 belong to the forwarder. Index 2 and up go to our on_report.
    const accounts = [
      solanaAccountMeta(state.toBase58(), false),
      solanaAccountMeta(authority.toBase58(), false),
      solanaAccountMeta(config.toBase58(), false),
      solanaAccountMeta(market.toBase58(), true),
      solanaAccountMeta(history.toBase58(), true),
    ]

    const result = program.writeReportFromPriceReport(runtime, { price: BigInt(price) }, accounts, { computeLimit: 200_000 })
    const sig = result.txSignature && result.txSignature.length > 0 ? getBase58Decoder().decode(result.txSignature) : "(none)"
    runtime.log(`${name} -> $${price}/t  tx ${sig}`)
  }
  return "ok"
}

const initWorkflow = (config: Config) => [handler(new CronCapability().trigger({ schedule: config.schedule }), onCron)]

export async function main() {
  const runner = await Runner.newRunner<Config>()
  await runner.run(initWorkflow)
}
