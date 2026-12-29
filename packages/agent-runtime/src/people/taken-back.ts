/** Takes back what one part of a run has asked people for (FLW-7): a person has ended this part alone, and the rest of the run goes on. */
import { type ApprovalRow, getApproval, getQuestion, holdLiveInbox, type InboxKind, lockInboxOfRun, type AreaTx, type QuestionRow } from '../store/index.ts'
import { finishApproval, finishQuestion, tellYes } from './change.ts'
import type { PeopleDeps } from './deps.ts'

export interface HeldAsked {
  approvals: ApprovalRow[]
  questions: QuestionRow[]
}

export const STOPPED_WORKER = 'A person has stopped the worker that asked for it.'

/** What the steps below `key` wait for now, held until the transaction ends. Before anything is written into the record, as everywhere. */
export async function heldFor(tx: AreaTx, runId: string, key: string): Promise<HeldAsked> {
  await lockInboxOfRun(tx, runId)
  const live = await holdLiveInbox(tx, runId)
  const isBelow = (row: { requestKey: string }): boolean => row.requestKey.startsWith(`${key}/`)
  const held: HeldAsked = { approvals: [], questions: [] }
  for (const id of live.approvals) {
    const row = await getApproval(tx, id)
    if (row && (row.state === 'open' || row.state === 'given') && isBelow(row)) held.approvals.push(row)
  }
  for (const id of live.questions) {
    const row = await getQuestion(tx, { id })
    if (row?.state === 'open' && row.about === null && isBelow(row)) held.questions.push(row)
  }
  return held
}

/** Gives back whose signals are due: `tellRun` sends them after the transaction. */
export async function takeBack(deps: PeopleDeps, tx: AreaTx, { approvals, questions }: HeldAsked, reason: string, now: Date): Promise<Array<{ kind: InboxKind; id: string }>> {
  for (const row of approvals) {
    await finishApproval(deps, tx, row, 'withdrawn', reason, now, true)
    if (row.state === 'given') await tellYes(tx, row, now)
  }
  for (const row of questions) await finishQuestion(deps, tx, row, { state: 'withdrawn', reason, isHeard: true }, now)
  return [...approvals.map(({ id }) => ({ kind: 'approval' as const, id })), ...questions.map(({ id }) => ({ kind: 'question' as const, id }))]
}
