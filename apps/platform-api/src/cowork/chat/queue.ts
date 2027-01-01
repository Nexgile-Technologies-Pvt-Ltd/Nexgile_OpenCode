/** The jobs of the threads from chat programs (DOR-4). They are queued in the transaction of the change that needs them. */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { IN_TX } from '../threads/service.ts'

/** Works on what was told of one place, the oldest first: `{ programId, place }`. */
export const HEAR_JOB = 'cowork_chat.hear'
/** Brings what the bot says in one place to the chat program: `{ programId, place }`. */
export const SEND_JOB = 'cowork_chat.send'
/** Answers a question for a number that stands in a chat (USE-4): `{ messageId }`. */
export const DATA_JOB = 'cowork_chat.data'
/** Each minute: what a process that was stopped has left behind goes on. */
export const SWEEP_JOB = 'cowork_chat.sweep'
/** Asks a chat program whether its login still holds: `{ programId }`. */
export const CHECK_JOB = 'cowork_chat.check'
/** Tells a workspace in which channels its workstream lives, and what was reported there: `{ workspaceId, projectId, wake? }`. */
export const LIVES_JOB = 'cowork_chat.workstream_lives'
/** Once an hour: what is old goes. */
export const TIDY_JOB = 'cowork_chat.tidy'

export interface PlaceOf {
  programId: string
  place: string
}
/** For a later moment there is one job: whoever looks and finds nothing due yet asks for the same one. */
const at = (kind: string, { programId, place }: PlaceOf, when?: Date) =>
  when ? { runAt: when, dedupeKey: `${kind}:${programId}:${createHash('sha256').update(place).digest('hex').slice(0, 32)}:${when.getTime()}` } : { isSoon: true }
export const enqueueHear = async (tx: OrgTx, { programId, place }: PlaceOf, when?: Date): Promise<void> => {
  await IN_TX.enqueue({ kind: HEAR_JOB, orgId: tx.orgId, payload: { programId, place }, ...at(HEAR_JOB, { programId, place }, when) }, tx)
}
export const enqueueSend = async (tx: OrgTx, { programId, place }: PlaceOf, when?: Date): Promise<void> => {
  await IN_TX.enqueue({ kind: SEND_JOB, orgId: tx.orgId, payload: { programId, place }, ...at(SEND_JOB, { programId, place }, when) }, tx)
}
export const enqueueData = async (tx: OrgTx, messageId: string): Promise<void> => {
  await IN_TX.enqueue({ kind: DATA_JOB, orgId: tx.orgId, payload: { messageId }, isSoon: true }, tx)
}
/** One check of a program for each minute: two processes that look at the same moment ask for the same one. */
export const enqueueCheck = async (tx: OrgTx, programId: string, now: Date): Promise<void> => {
  await IN_TX.enqueue({ kind: CHECK_JOB, orgId: tx.orgId, payload: { programId }, dedupeKey: `${CHECK_JOB}:${programId}:${Math.floor(now.getTime() / 60_000)}` }, tx)
}
/** One for each minute: a workspace that does not know it yet says so with each change. `wake`: it is started for this. */
export const enqueueLives = async (tx: OrgTx, { workspaceId, projectId }: { workspaceId: string; projectId: string }, now: Date, wake = false): Promise<void> => {
  const key = createHash('sha256').update(projectId).digest('hex').slice(0, 24)
  await IN_TX.enqueue({ kind: LIVES_JOB, orgId: tx.orgId, payload: { workspaceId, projectId, ...(wake ? { wake } : {}) }, ...(wake ? {} : { dedupeKey: `${LIVES_JOB}:${workspaceId}:${key}:${Math.floor(now.getTime() / 60_000)}` }) }, tx)
}
