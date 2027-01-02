/** The jobs of the incidents (AUT-6), queued in the transaction of the change that needs them. Ids only. */
import type { OrgTx } from '@nexgile/db'
import { IN_TX } from '../cowork/threads/service.ts'

/** Takes the alarms of a project that no incident has yet, and what changed with those that one has: `{ projectId }`. */
export const GATHER_JOB = 'incidents.gather'
/** Starts the thread of an incident: `{ incidentId, round }`. */
export const BEGIN_JOB = 'incidents.begin'
/** Tells its thread what is new: `{ incidentId }`. */
export const SAY_JOB = 'incidents.say'
/** Brings one message to the channel: `{ messageId }`. */
export const TELL_JOB = 'incidents.tell'
/** Starts the thread that prepares the repair: `{ incidentId, round }`. */
export const REPAIR_JOB = 'incidents.repair'
/** The thread of a repair said some time ago that it is done: `{ incidentId, threadId }`. */
export const REPAIR_OVER_JOB = 'incidents.repair_over'
/** Once a day: old incidents go. */
export const TIDY_JOB = 'incidents.tidy'

const GATHER_EVERY_MS = 5_000

/** One look at the alarms of a project for every five seconds, however many alarms ask for it. */
export async function enqueueGather(tx: OrgTx, projectId: string, runAt: number): Promise<void> {
  const n = Math.ceil(runAt / GATHER_EVERY_MS)
  await IN_TX.enqueue({ kind: GATHER_JOB, payload: { projectId }, dedupeKey: `${GATHER_JOB}:${projectId}:${n}`, runAt: new Date(n * GATHER_EVERY_MS), maxAttempts: 5 }, tx)
}
/** Alarms of a project came, went or came back (feedback/alarms/count.ts). Nothing is queued where no agent hears that project. */
export async function alarmsChanged(tx: OrgTx, projectId: string, now: number): Promise<void> {
  const [agent] = await tx.named('incidents.heard')<{ n: number }>`select 1 as n from incident_agents where org_id = ${tx.orgId} and is_on and ${projectId}::uuid = any(project_ids) limit 1`
  if (agent) await enqueueGather(tx, projectId, now + 12_000)
}

const at = (runAt?: number) => (runAt === undefined ? { isSoon: true } : { runAt: new Date(runAt) })
export const enqueueBegin = async (tx: OrgTx, incidentId: string, round: number, runAt?: number): Promise<void> => {
  await IN_TX.enqueue({ kind: BEGIN_JOB, payload: { incidentId, round }, dedupeKey: `${BEGIN_JOB}:${incidentId}:${round}:${runAt ?? 0}`, maxAttempts: 5, ...at(runAt) }, tx)
}
export const enqueueSay = async (tx: OrgTx, incidentId: string, n: number, runAt?: number): Promise<void> => {
  await IN_TX.enqueue({ kind: SAY_JOB, payload: { incidentId }, dedupeKey: `${SAY_JOB}:${incidentId}:${n}:${runAt === undefined ? 'now' : Math.floor(runAt / 1_000)}`, maxAttempts: 5, ...at(runAt) }, tx)
}
export const enqueueTell = async (tx: OrgTx, messageId: string, tries = 0, runAt?: number): Promise<void> => {
  await IN_TX.enqueue({ kind: TELL_JOB, payload: { messageId }, dedupeKey: `${TELL_JOB}:${messageId}:${tries}`, maxAttempts: 5, ...at(runAt) }, tx)
}
export const enqueueRepair = async (tx: OrgTx, incidentId: string, round: number, runAt?: number): Promise<void> => {
  await IN_TX.enqueue({ kind: REPAIR_JOB, payload: { incidentId, round }, dedupeKey: `${REPAIR_JOB}:${incidentId}:${round}:${runAt ?? 0}`, maxAttempts: 5, ...at(runAt) }, tx)
}
export const enqueueRepairOver = async (tx: OrgTx, incidentId: string, threadId: string, version: number, runAt: number): Promise<void> => {
  await IN_TX.enqueue({ kind: REPAIR_OVER_JOB, payload: { incidentId, threadId }, dedupeKey: `${REPAIR_OVER_JOB}:${threadId}:${version}`, maxAttempts: 5, runAt: new Date(runAt) }, tx)
}
