// Code generated — DO NOT EDIT.
import { addSolanaContractMock, type SolanaContractMock, type SolanaMock } from '@chainlink/cre-sdk/test'

import { MINERAL_FUTURES_PROGRAM_ID } from './MineralFutures'

export type MineralFuturesMock = SolanaContractMock

/**
 * Registers a MineralFutures program mock on a SolanaMock instance.
 * The Solana CRE capability is write-only, so the mock routes writeReport
 * calls targeting this program's ID; set the returned mock's writeReport
 * property to define the reply.
 */
export function newMineralFuturesMock(
  solanaMock: SolanaMock,
  programId: string | Uint8Array = MINERAL_FUTURES_PROGRAM_ID,
): MineralFuturesMock {
  return addSolanaContractMock(solanaMock, { programId })
}
