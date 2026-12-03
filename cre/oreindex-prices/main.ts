import {
  CronCapability, HTTPClient, handler, Runner, SolanaClient, solanaAccountMeta,
  ConsensusAggregationByFields, median, type HTTPSendRequester, type Runtime,
} from "@chainlink/cre-sdk"
import { getBase58Decoder } from "@solana/codecs-strings"
import { PublicKey } from "@solana/web3.js"
import { MineralFutures } from "./contracts/solana/ts/generated/MineralFutures"

type Config = {
  schedule: string
  chainSelector: string
  receiverProgramId: string
  forwarderProgramId: string
  forwarderState: string
  pricesUrl: string
  markets: string[]
}

type Prices = { ANTIMONY: number; TUNGSTEN_APT: number; NDPR_OXIDE: number }

const enc = (s: string) => Uint8Array.from(s, (_, i) => s.charCodeAt(i))

// Every node fetches the price table. The DON takes the median of what the nodes saw.
const fetchPrices = (requester: HTTPSendRequester, config: Config): Prices => {
  const resp = requester.sendRequest({ url: config.pricesUrl, method: "GET" as const }).result()
  if (resp.statusCode !== 200) throw new Error(`price source returned ${resp.statusCode}`)
  const p = JSON.parse(new TextDecoder().decode(resp.body))
  return { ANTIMONY: Number(p.ANTIMONY), TUNGSTEN_APT: Number(p.TUNGSTEN_APT), NDPR_OXIDE: Number(p.NDPR_OXIDE) }
}

const onCron = (runtime: Runtime<Config>) => {
  const c = runtime.config
  const prices = new HTTPClient()
    .sendRequest(
      runtime,
      fetchPrices,
      ConsensusAggregationByFields<Prices>({
        ANTIMONY: median<number>(),
        TUNGSTEN_APT: median<number>(),
        NDPR_OXIDE: median<number>(),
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
    const [market] = PublicKey.findProgramAddressSync([enc("market"), enc(name)], receiver)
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
