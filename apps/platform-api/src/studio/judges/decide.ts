/** Who may approve or refuse a version of a judge that is a program (EVA-5): somebody else than whoever wrote in it. The rules are those of a decision table and of a skill of the library. */
import type { OrgTx } from '@nexgile/db'
import type { StudioJudgeMayDecide, StudioJudgeVersionState } from '@nexgile/platform-client'
import { isAlone } from '../skills/store.ts'
import * as db from './store.ts'

export async function mayDecide(tx: OrgTx, by: { userId: string; approves: boolean }, row: db.JudgeRow, version: number, state: StudioJudgeVersionState): Promise<StudioJudgeMayDecide> {
  if (state !== 'waits') return 'decided'
  if (version !== row.newest) return 'overtaken'
  if (!by.approves) return 'no_right'
  return (await isOwnWork(tx, by, row, version)) ? 'own_work' : 'yes'
}

/** Whether they wrote something in it that nobody has approved yet. Whoever is alone in the organisation has nobody to ask. */
export const isOwnWork = async (tx: OrgTx, by: { userId: string }, { id, state, version }: db.JudgeRow, number: number): Promise<boolean> =>
  (await db.writersOf(tx, id, number, state === 'open' ? version : 0)).includes(by.userId) && !(await isAlone(tx, by.userId))
