/**
 * What people do with an incident (AUT-6): let it be looked into again, write to its thread, let the repair be prepared, and write the report afterwards. The caller has
 * looked that they may see the incident.
 */
import type { OrgTx } from '@nexgile/db'
import { type DoorCaller, sendMessage } from '../cowork/threads/service.ts'
import { ApiError } from '../http/errors.ts'
import { byWhom } from '../security/findings/take.ts'
import type { FindingActor } from '../security/findings/types.ts'
import { askRepair } from './begin.ts'
import { withOpenLinks } from './clean.ts'
import { draftOf } from './draft.ts'
import { ALERT_DOOR, type IncidentsEnv } from './env.ts'
import { enqueueBegin } from './queue.ts'
import { alarmNumbers, eventsOf, lockIncident, readAgent, readIncident, saveIncident, writeEvents, type IncidentDbRow } from './store.ts'
import { placesOf, pageOf } from './tell.ts'
import { repairIsFree, toolName } from './view.ts'

const refused = (reason: string, message: string): ApiError => new ApiError('conflict', message, { details: { reason } })

function inIncident<T>(env: IncidentsEnv, orgId: string, actor: FindingActor, id: string, name: string, work: (tx: OrgTx, incident: IncidentDbRow, now: Date) => Promise<T>): Promise<T> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const incident = await lockIncident(tx, id)
      if (!incident) throw new ApiError('not_found')
      return work(tx, incident, new Date(env.now()))
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name },
  )
}

/** Somebody wants it to be looked into, also when the alarm is over or the agent had enough of them today. */
export const lookAgain = (env: IncidentsEnv, orgId: string, actor: FindingActor, id: string): Promise<void> => inIncident(env, orgId, actor, id, 'incidents.look_again', async (tx, incident, now) => {
  // whoever presses at the same moment gets what the first one started
  if (incident.state === 'waiting' || incident.state === 'looking') return
  if (incident.state === 'needs_you') throw refused('asks', 'Its thread waits for an answer. Answer it, and it goes on.')
  if (!(await readAgent(tx, incident.agentId))) throw refused('agent_gone', 'The agent that looked into it was removed.')
  const after = await saveIncident(tx, incident, { state: 'waiting', why: null, round: incident.round + 1, says: 0, saidAt: null }, now)
  await writeEvents(tx, id, [{ kind: 'look_again', at: now, by: actor.userId, data: { n: after.round } }])
  await env.audit.record({ action: 'incident.look_asked', orgId, target: { type: 'incident', id }, outcome: 'success', details: { round: after.round }, ...byWhom(actor) }, tx)
  await enqueueBegin(tx, id, after.round)
})

/** A person writes to the thread: a question about the report, or the answer that it waits for. */
export async function sayToThread(env: IncidentsEnv, orgId: string, actor: FindingActor & { userId: string }, id: string, said: { text: string; key: string; name: string | null }): Promise<void> {
  const threadId = await env.db.withOrg(orgId, async (tx) => (await readIncident(tx, id))?.threadId ?? null, { userId: actor.userId, name: 'incidents.thread_of' })
  if (!threadId) throw refused('no_thread', 'No thread works on this incident. Let it be looked into first.')
  const caller: DoorCaller = { orgId, userId: actor.userId, door: ALERT_DOOR, ...(said.name ? { fromName: said.name } : {}), ...(actor.meta ? { request: actor.meta } : {}) }
  await sendMessage(caller, threadId, { key: `said:${said.key}`, text: said.text }, async (tx) => writeEvents(tx, id, [{ kind: 'said', at: new Date(env.now()), by: actor.userId }]))
}

/** The repair begins with the rights of whoever presses, in a workspace of theirs. */
export const askForRepair = (env: IncidentsEnv, orgId: string, actor: FindingActor & { userId: string }, id: string): Promise<void> => inIncident(env, orgId, actor, id, 'incidents.repair_ask', async (tx, incident, now) => {
  if (incident.repairState === 'asked' || incident.repairState === 'working') return
  if (!repairIsFree(incident)) throw refused(incident.repairState ? 'repair_there' : 'no_repair', incident.repairState ? 'There is a repair of this incident already.' : 'The report names no change of the code that repairs it.')
  const after = await askRepair(tx, incident, actor.userId, now)
  await env.audit.record({ action: 'incident.repair_asked', orgId, target: { type: 'incident', id }, outcome: 'success', details: { round: after.repairRound }, ...byWhom(actor) }, tx)
})

/** The draft of the report afterwards. What a person changed is not written over. */
export const makeDraft = (env: IncidentsEnv, orgId: string, actor: FindingActor, id: string): Promise<void> => inIncident(env, orgId, actor, id, 'incidents.draft_make', async (tx, incident, now) => {
  if (incident.draft !== null && incident.draftBy !== null) throw refused('draft_changed', 'Somebody wrote in the draft. It is not written over.')
  if (incident.state === 'waiting' || (!incident.report && incident.state === 'looking')) throw refused('looks', 'The agent still looks into it. The draft is made from what it finds.')
  const page = await pageOf(tx, env.publicUrl, id)
  const agent = await readAgent(tx, incident.agentId)
  const { alarms } = await alarmNumbers(tx, id)
  const report = incident.report ? withOpenLinks(incident.report, await placesOf(tx, env.publicUrl, id)) : null
  const text = draftOf({ incident, report, events: await eventsOf(tx, id, 200), tool: toolName(incident), alarms, timeZone: agent?.timeZone ?? 'UTC', page })
  const isFirst = incident.draft === null
  await saveIncident(tx, incident, { draft: text.slice(0, 60_000), draftVersion: incident.draftVersion + 1, draftAt: now, draftBy: null }, now)
  if (isFirst) await writeEvents(tx, id, [{ kind: 'draft', at: now, by: actor.userId }])
  await env.audit.record({ action: 'incident.draft_made', orgId, target: { type: 'incident', id }, outcome: 'success', details: { version: incident.draftVersion + 1 }, ...byWhom(actor) }, tx)
})

export const saveDraft = (env: IncidentsEnv, orgId: string, actor: FindingActor, id: string, body: { text: string; version: number }): Promise<void> => inIncident(env, orgId, actor, id, 'incidents.draft_save', async (tx, incident, now) => {
  if (incident.draft === null) throw refused('no_draft', 'There is no draft yet.')
  if (incident.draftVersion !== body.version) throw refused('changed', 'Somebody else changed the draft. Look at it again.')
  if (incident.draft === body.text) return
  await saveIncident(tx, incident, { draft: body.text, draftVersion: incident.draftVersion + 1, draftAt: now, draftBy: actor.userId }, now)
  await env.audit.record({ action: 'incident.draft_saved', orgId, target: { type: 'incident', id }, outcome: 'success', details: { version: incident.draftVersion + 1 }, ...byWhom(actor) }, tx)
})
