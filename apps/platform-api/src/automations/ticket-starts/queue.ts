/** DOR-7 (#2312): the jobs of the agents in tickets. They are queued in the transaction of the change that needs them. */
import type { OrgTx } from '@nexgile/db'
import { IN_TX } from '../../trackers/queue.ts'

/** Looks at what webhooks said of one ticket: `{ address, ticketId, failures, textToo }`. */
export const TICKET_HEAR_JOB = 'ticket_agents.hear'
/** Brings the comments of a run in line with how it stands: `{ runId }`; or writes one answer: `{ commentId }`. */
export const TICKET_WRITE_JOB = 'ticket_agents.write'
/** Once an hour: what is old goes. */
export const TICKET_TIDY_JOB = 'ticket_agents.tidy'

/** A change in a tracker is often two messages, one behind the other: they are looked at together. */
export const HEAR_AFTER_MS = 1_500

export interface HearPayload {
  address: string
  ticketId: string
  /** Tries in a row that came to nothing. */
  failures: number
  /** The agent has to hear of a text that changed while its question waited. */
  textToo: boolean
}
export async function enqueueHearTicket(tx: OrgTx, of: Pick<HearPayload, 'address' | 'ticketId'> & Partial<HearPayload>, runAt: Date): Promise<void> {
  await IN_TX.enqueue({ kind: TICKET_HEAR_JOB, orgId: tx.orgId, payload: { address: of.address, ticketId: of.ticketId, failures: of.failures ?? 0, textToo: of.textToo ?? false }, runAt }, tx)
}

export async function enqueueWrite(tx: OrgTx, of: { runId: string } | { commentId: string }, runAt?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: TICKET_WRITE_JOB, orgId: tx.orgId, payload: of, ...(runAt ? { runAt } : {}) }, tx)
}
