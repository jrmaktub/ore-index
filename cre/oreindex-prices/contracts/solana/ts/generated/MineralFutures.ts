// Code generated — DO NOT EDIT.
import {
  getStructCodec,
  getU64Codec,
} from '@solana/codecs'
import { getAddressCodec, type Address } from '@solana/addresses'
import {
  adaptTrigger,
  anchorCPILogTriggerConfig,
  bytesToBase64,
  bytesToHex,
  calculateAccountsHash,
  encodeBorshVecU32,
  encodeForwarderReport,
  prepareSolanaReportRequest,
  type Runtime,
  type SolanaAccountMeta,
  SolanaClient,
  solanaAccountMetasToJson,
  solanaAddressToBytes,
  type SolanaComputeConfig,
  type SolanaDecodedLog,
  type SolanaFilterLogTriggerRequestJson,
  type SolanaLog,
  type SolanaLogTriggerOptions,
  type SolanaSubkeyConfigJson,
  type SolanaValueComparatorJson,
  type Trigger,
} from '@chainlink/cre-sdk'

export const MINERAL_FUTURES_PROGRAM_ID = '38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5'

export const MINERAL_FUTURES_IDL = {"address":"38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5","metadata":{"name":"mineral_futures","version":"0.1.0","spec":"0.1.0","description":"On-chain perpetual futures for strategic minerals"},"instructions":[{"name":"on_report","discriminator":[214,173,18,221,173,148,151,208],"accounts":[{"name":"forwarder_state"},{"name":"forwarder_authority","signer":true},{"name":"config"},{"name":"market","writable":true},{"name":"history","writable":true}],"args":[{"name":"metadata","type":"bytes"},{"name":"report","type":"bytes"}]}],"events":[{"name":"ReportApplied","discriminator":[15,161,147,211,244,144,143,98]}],"types":[{"name":"ReportApplied","type":{"kind":"struct","fields":[{"name":"market","type":"pubkey"},{"name":"report","type":{"defined":{"name":"PriceReport"}}}]}},{"name":"PriceReport","type":{"kind":"struct","fields":[{"name":"price","type":"u64"}]}}]} as const

// Base64 of the compact IDL JSON, passed to log triggers as contractIdlJson.
const MINERAL_FUTURES_IDL_BASE64 = 'eyJhZGRyZXNzIjoiMzh6NW9LemdNdnA4cm9IQ0FiOXdkWEpHQW80Sld6dGFIbUNKOUVDMjl4SzUiLCJtZXRhZGF0YSI6eyJuYW1lIjoibWluZXJhbF9mdXR1cmVzIiwidmVyc2lvbiI6IjAuMS4wIiwic3BlYyI6IjAuMS4wIiwiZGVzY3JpcHRpb24iOiJPbi1jaGFpbiBwZXJwZXR1YWwgZnV0dXJlcyBmb3Igc3RyYXRlZ2ljIG1pbmVyYWxzIn0sImluc3RydWN0aW9ucyI6W3sibmFtZSI6Im9uX3JlcG9ydCIsImRpc2NyaW1pbmF0b3IiOlsyMTQsMTczLDE4LDIyMSwxNzMsMTQ4LDE1MSwyMDhdLCJhY2NvdW50cyI6W3sibmFtZSI6ImZvcndhcmRlcl9zdGF0ZSJ9LHsibmFtZSI6ImZvcndhcmRlcl9hdXRob3JpdHkiLCJzaWduZXIiOnRydWV9LHsibmFtZSI6ImNvbmZpZyJ9LHsibmFtZSI6Im1hcmtldCIsIndyaXRhYmxlIjp0cnVlfSx7Im5hbWUiOiJoaXN0b3J5Iiwid3JpdGFibGUiOnRydWV9XSwiYXJncyI6W3sibmFtZSI6Im1ldGFkYXRhIiwidHlwZSI6ImJ5dGVzIn0seyJuYW1lIjoicmVwb3J0IiwidHlwZSI6ImJ5dGVzIn1dfV0sImV2ZW50cyI6W3sibmFtZSI6IlJlcG9ydEFwcGxpZWQiLCJkaXNjcmltaW5hdG9yIjpbMTUsMTYxLDE0NywyMTEsMjQ0LDE0NCwxNDMsOThdfV0sInR5cGVzIjpbeyJuYW1lIjoiUmVwb3J0QXBwbGllZCIsInR5cGUiOnsia2luZCI6InN0cnVjdCIsImZpZWxkcyI6W3sibmFtZSI6Im1hcmtldCIsInR5cGUiOiJwdWJrZXkifSx7Im5hbWUiOiJyZXBvcnQiLCJ0eXBlIjp7ImRlZmluZWQiOnsibmFtZSI6IlByaWNlUmVwb3J0In19fV19fSx7Im5hbWUiOiJQcmljZVJlcG9ydCIsInR5cGUiOnsia2luZCI6InN0cnVjdCIsImZpZWxkcyI6W3sibmFtZSI6InByaWNlIiwidHlwZSI6InU2NCJ9XX19XX0='

const DISCRIMINATOR_SIZE = 8

const expectDiscriminator = (label: string, expected: Uint8Array, data: Uint8Array): Uint8Array => {
  if (data.length < DISCRIMINATOR_SIZE) {
    throw new Error(`${label}: data too short for discriminator (${data.length} bytes)`)
  }
  for (let i = 0; i < DISCRIMINATOR_SIZE; i++) {
    if (data[i] !== expected[i]) {
      throw new Error(`${label}: discriminator mismatch`)
    }
  }
  return data.subarray(DISCRIMINATOR_SIZE)
}

export type PriceReport = {
  price: bigint
}

export const priceReportCodec = getStructCodec([
  ['price', getU64Codec()],
])

export type ReportApplied = {
  market: Address
  report: PriceReport
}

export const reportAppliedCodec = getStructCodec([
  ['market', getAddressCodec()],
  ['report', priceReportCodec],
])

export const EVENT_REPORT_APPLIED_DISCRIMINATOR = new Uint8Array([15, 161, 147, 211, 244, 144, 143, 98])

/**
 * Decodes raw ReportApplied event data (with its 8-byte discriminator) into ReportApplied.
 */
export const decodeReportAppliedEvent = (data: Uint8Array): ReportApplied =>
  reportAppliedCodec.decode(expectDiscriminator('event ReportApplied', EVENT_REPORT_APPLIED_DISCRIMINATOR, data)) as ReportApplied


export const parseAnyEvent = (data: Uint8Array): ReportApplied => {
  const disc = data.subarray(0, DISCRIMINATOR_SIZE)
  const matches = (expected: Uint8Array) => expected.every((b, i) => disc[i] === b)
  if (matches(EVENT_REPORT_APPLIED_DISCRIMINATOR)) return decodeReportAppliedEvent(data)
  throw new Error(`unknown event discriminator: [${Array.from(disc).join(', ')}]`)
}

/**
 * Optional filter values for ReportApplied log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type ReportAppliedFilters = {
  market?: Address | null
}

export const encodeReportAppliedSubkeys = (filters: ReportAppliedFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for ReportApplied; provide a single filter row')
  }
  const marketComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.market != null) {
      marketComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.market)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (marketComparers.length > 0) {
    subkeys.push({ path: ['Market'], comparers: marketComparers })
  }
  return subkeys
}

export class MineralFutures {
  readonly programId: Uint8Array

  // The program ID is baked into the IDL, so it defaults to the generated
  // const — unlike EVM bindings where the address is a runtime value.
  constructor(
    private readonly client: SolanaClient,
    programId: string | Uint8Array = MINERAL_FUTURES_PROGRAM_ID,
  ) {
    this.programId = typeof programId === 'string' ? solanaAddressToBytes(programId) : programId
  }

  /**
   * Publishes a pre-encoded Borsh payload through the CRE signer to this
   * program's on_report entrypoint via the keystone-forwarder.
   *
   * remainingAccounts must follow the keystone-forwarder account layout:
   *   - Index 0: forwarderState – the forwarder program's state account.
   *   - Index 1: forwarderAuthority – PDA derived from seeds
   *     ["forwarder", forwarderState, receiverProgram] under the forwarder program ID.
   *   - Index 2+: receiver-specific accounts required by the target program.
   *
   * The full account list is hashed (via calculateAccountsHash) into the report.
   * The on-chain forwarder strips indices 0 and 1 before CPI-ing into the
   * receiver, so they must be present and correctly ordered.
   */
  writeReport(
    runtime: Runtime<unknown>,
    payload: Uint8Array,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    const report = runtime
      .report(
        prepareSolanaReportRequest(
          encodeForwarderReport({
            accountHash: calculateAccountsHash(remainingAccounts),
            payload,
          }),
        ),
      )
      .result()

    return this.client
      .writeReport(runtime, {
        remainingAccounts: solanaAccountMetasToJson(remainingAccounts),
        receiver: bytesToHex(this.programId),
        computeConfig,
        report,
      })
      .result()
  }

  /**
   * Publishes a Borsh Vec of pre-encoded element payloads (mirrors Go's
   * WriteReportFromBorshEncodedVec). Each element must already be fully
   * serialized for one Vec item on the wire.
   */
  writeReportFromBorshEncodedVec(
    runtime: Runtime<unknown>,
    elementPayloads: Uint8Array[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, encodeBorshVecU32(elementPayloads), remainingAccounts, computeConfig)
  }

  writeReportFromPriceReport(
    runtime: Runtime<unknown>,
    input: PriceReport,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(priceReportCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromPriceReports(
    runtime: Runtime<unknown>,
    inputs: PriceReport[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(priceReportCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromReportApplied(
    runtime: Runtime<unknown>,
    input: ReportApplied,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(reportAppliedCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromReportApplieds(
    runtime: Runtime<unknown>,
    inputs: ReportApplied[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(reportAppliedCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  /**
   * Registers a typed log trigger for ReportApplied events. The trigger
   * output is adapted to the decoded ReportApplied data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerReportAppliedLog(
    filterName: string,
    filters: ReportAppliedFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<ReportApplied>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'ReportApplied',
      contractIdlJson: MINERAL_FUTURES_IDL_BASE64,
      subkeys: encodeReportAppliedSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeReportAppliedEvent(log.data),
    }))
  }
}
