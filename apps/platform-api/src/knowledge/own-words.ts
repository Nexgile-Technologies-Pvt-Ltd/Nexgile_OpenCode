/**
 * What a file says of itself, read where its text is written and where it gets another name: whether it is a draft or
 * replaced (REG-3, states/), and from which and until which day it holds (TRC-4, validity/). Both are proposals that a
 * person answers. `forgetOwnWords`: the text is gone, and the words that came from it with it.
 */
import type { OrgTx } from '@nexgile/db'
import { forgetState, readState } from './states/read.ts'
import { forgetDays, readDays } from './validity/read.ts'

export async function readOwnWords(tx: OrgTx, fileId: string): Promise<void> {
  await readState(tx, fileId)
  await readDays(tx, fileId)
}

export async function forgetOwnWords(tx: OrgTx, fileId: string): Promise<void> {
  await forgetState(tx, fileId)
  await forgetDays(tx, fileId)
}
