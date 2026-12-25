/**
 * What approvals and questions need from the other parts of the Runtime. A decision, its event in the record and its emails are written in
 * one transaction of the area: they are there together or not at all.
 */
import type { Actor, ContentChecks, DurableEngine, RunEvent, RunScope } from '../contracts/index.ts'
import type { AreaTx, Store } from '../store/index.ts'

/** `StoredRunRecord` inside the transaction of the caller (RTM-8). When it rejects, nothing of the transaction holds. */
export interface RecordInTx {
  appendIn(tx: AreaTx, input: { scope: RunScope; eventKey: string; actor: Actor; event: RunEvent }): Promise<unknown>
}

/** For what nobody waits for: a signal or an email that is tried again. Never holds an amount, a name or an address. */
export interface PeopleLog {
  warn(event: string, details: Record<string, string | number | null>): void
}

export interface PeopleDeps {
  store: Store
  record: RecordInTx
  engine: Pick<DurableEngine, 'signal'>
  clock: { now(): Date }
  /** What a person answers is looked at before it is kept. */
  content: Pick<ContentChecks, 'check'>
  log: PeopleLog
}

/** The role of those who are told when nobody can decide. */
export const OPERATOR_ROLE = 'operator'
