/**
 * Finds an action that was sent with an approval that nobody gave (RTM-8, #1456). Somebody who can write into the database can set an approval to
 * "given", and the action is done. Nothing holds that back. But the word of a person and its event are written in one transaction, so in such a
 * run the event is missing, although every event that is there is right.
 */
import type { Json } from '../contracts/index.ts'
import { findDecisions, type RunEventRow, type Store } from '../store/index.ts'
import { problemOf, type RecordProblem } from './chain.ts'

/** The form of the number of an approval. A policy has a name. */
const APPROVAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Shown each event of a run, or the newest ones in their order. */
export class SentActions {
  private readonly sent: Array<{ number: number; approvalId: string }> = []
  constructor(
    private readonly store: Store,
    private readonly run: { areaId: string; runId: string },
  ) {}

  readonly see = ({ number, type }: Pick<RunEventRow, 'number' | 'type'>, details: Json): void => {
    if (!type.startsWith('action.') || typeof details !== 'object' || details === null || Array.isArray(details) || !Array.isArray(details.allowedBy)) return
    for (const id of details.allowedBy) if (typeof id === 'string' && APPROVAL.test(id)) this.sent.push({ number, approvalId: id })
  }

  /** The first action for which no person had said yes before. */
  async firstUndecided(): Promise<RecordProblem | null> {
    if (this.sent.length === 0) return null
    const given = await this.store.inArea(this.run.areaId, (tx) => findDecisions(tx, this.run.runId, [...new Set(this.sent.map(({ approvalId }) => approvalId))]), 'record.check')
    const first = this.sent.find(({ number, approvalId }) => !given.some((decision) => decision.approvalId === approvalId && decision.number < number))
    return first ? problemOf(this.run, first.number, 'not_decided', `the action was sent with the approval ${first.approvalId}, and no event before it says that a person gave it.`) : null
  }
}
