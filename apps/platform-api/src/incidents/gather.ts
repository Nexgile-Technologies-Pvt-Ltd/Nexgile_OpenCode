/**
 * Alarms become incidents (AUT-6): the job `incidents.gather` of a project. It waits until no further alarm came for some seconds, so that a storm is
 * looked at as one, then gives each alarm that an agent hears to an incident (group.ts) and starts one thread for each new one (begin.ts). What changed with
 * the alarms of an incident goes into its time line, to its thread (say.ts) and, when all are over, to the channel.
 *
 * An alarm that was over before anybody looked costs nothing: it is written down, and nobody is sent.
 */
import type { OrgTx } from '@nexgile/db'
import { INCIDENT_LIMITS, type AlarmTool } from '@nexgile/platform-client'
import { serviceKey } from '../feedback/alarms/parts.ts'
import { TOOL_NAMES } from '../feedback/alarms/view.ts'
import { cut } from './clean.ts'
import type { IncidentsEnv } from './env.ts'
import { tellBack } from './follow.ts'
import { groupAlarms } from './group.ts'
import { enqueueBegin, enqueueGather, enqueueSay } from './queue.ts'
import { alarmNumbers, alarmsToTake, giveAlarms, holdIncidents, insertIncident, lockIncident, openIncidents, readAgents, saveIncident, writeEvents, type AgentRow, type AlarmSeen, type IncidentDbRow, type NewEvent } from './store.ts'
import { wantMessage } from './tell.ts'
import { overWords } from './words.ts'

const HOUR_MS = 3_600_000

const same = (list: readonly string[], value: string | null, key: (text: string) => string): boolean => list.length === 0 || (value !== null && list.some((one) => key(one) === key(value)))
const plain = (text: string): string => text.toLowerCase().trim()
/** Whether an agent is to hear this alarm. The item "Many alarms at once" has no service and no severity: it is about all of them. */
export function hears(agent: Pick<AgentRow, 'isOn' | 'onSince' | 'projectIds' | 'tools' | 'severities' | 'services' | 'environments'>, projectId: string, alarm: Pick<AlarmSeen, 'tool' | 'severity' | 'service' | 'environment' | 'isMany' | 'lastAt'>): boolean {
  if (!agent.isOn || !agent.projectIds.includes(projectId) || alarm.lastAt < agent.onSince) return false
  if (alarm.isMany) return true
  return (agent.tools.length === 0 || agent.tools.includes(alarm.tool)) && same(agent.severities, alarm.severity, plain) && same(agent.services, alarm.service, serviceKey) && same(agent.environments, alarm.environment, plain)
}

const alarmEvent = (alarm: AlarmSeen, kind: 'alarm' | 'back' | 'over', at: Date, isNews: boolean): NewEvent => ({ kind, at, data: { text: cut(alarm.title, 300), source: TOOL_NAMES[alarm.tool as AlarmTool], n: alarm.number }, isNews })
const earliest = (dates: readonly Date[]): Date => new Date(Math.min(...dates.map((d) => d.getTime())))
const latest = (dates: readonly Date[]): Date => new Date(Math.max(...dates.map((d) => d.getTime())))

/** An incident whose thread is at work, or did its work, hears of it; one that nobody looked into begins now. */
async function goesOn(tx: OrgTx, incident: IncidentDbRow, now: Date): Promise<IncidentDbRow> {
  if (incident.threadId) {
    await enqueueSay(tx, incident.id, incident.says + 1)
    return incident
  }
  if (incident.state === 'waiting') return incident
  // what stood in the way may be over: `why` stays until then, so that the same reason is not written down again
  const after = await saveIncident(tx, incident, { state: 'waiting', round: incident.round + 1 }, now)
  await enqueueBegin(tx, after.id, after.round)
  return after
}

/** What became of alarms that an incident has already. */
async function follow(tx: OrgTx, env: IncidentsEnv, incidentId: string, alarms: readonly AlarmSeen[], now: Date): Promise<void> {
  let incident = await lockIncident(tx, incidentId)
  if (!incident) return
  const events: NewEvent[] = []
  let isBack = false
  for (const alarm of alarms) {
    const began = alarm.beganAt.getTime() !== alarm.seenBeganAt!.getTime()
    if (alarm.state === 'resolved' && (alarm.seenState === 'firing' || began)) events.push(alarmEvent(alarm, 'over', alarm.resolvedAt ?? now, incident.threadId !== null))
    else if (alarm.state === 'firing' && (alarm.seenState === 'resolved' || began)) {
      isBack = true
      events.push(alarmEvent(alarm, 'back', alarm.beganAt, true))
    }
  }
  await giveAlarms(tx, incidentId, alarms, now)
  await writeEvents(tx, incidentId, events)
  const { firing, overAt } = await alarmNumbers(tx, incidentId)
  const wasOver = incident.overAt !== null
  incident = await saveIncident(tx, incident, { lastAlarmAt: latest([incident.lastAlarmAt, ...alarms.map((a) => a.lastAt)]), overAt: firing > 0 ? null : (overAt ?? now) }, now)
  if (isBack) {
    if (wasOver) await tellBack(tx, env, incident, latest(alarms.filter((a) => a.state === 'firing').map((a) => a.beganAt)), now)
    incident = await goesOn(tx, incident, now)
  }
  if (incident.overAt && !wasOver) {
    if (incident.state === 'looking') await enqueueSay(tx, incident.id, incident.says + 1)
    if (incident.report || incident.state === 'needs_you' || incident.state === 'failed') await wantMessage(tx, env, incident, 'over', (around) => overWords(incident!, around), now)
  }
}

async function join(tx: OrgTx, incidentId: string, alarms: readonly AlarmSeen[], becomesStorm: boolean, now: Date): Promise<void> {
  const incident = await lockIncident(tx, incidentId)
  if (!incident) return
  await giveAlarms(tx, incidentId, alarms, now)
  await writeEvents(tx, incidentId, [
    ...(becomesStorm && !incident.isStorm ? [{ kind: 'storm' as const, at: now, isNews: true, data: { n: alarms.length } }] : []),
    ...alarms.map((a) => alarmEvent(a, 'alarm', a.beganAt, true)),
  ])
  const { firing, overAt } = await alarmNumbers(tx, incidentId)
  const after = await saveIncident(tx, incident, {
    isStorm: incident.isStorm || becomesStorm, beganAt: earliest([incident.beganAt, ...alarms.map((a) => a.beganAt)]), lastAlarmAt: latest([incident.lastAlarmAt, ...alarms.map((a) => a.lastAt)]), overAt: firing > 0 ? null : (overAt ?? now),
  }, now)
  if (alarms.some((a) => a.state === 'firing')) await goesOn(tx, after, now)
}

async function begin(tx: OrgTx, env: IncidentsEnv, agent: AgentRow, projectId: string, alarms: readonly AlarmSeen[], isStorm: boolean, now: Date): Promise<void> {
  const first = alarms[0]!
  const goingOn = alarms.some((a) => a.state === 'firing')
  const incident = await insertIncident(tx, {
    agentId: agent.id, projectId, title: cut(first.title, 200), service: first.service, environment: first.environment, severity: alarms.find((a) => a.severity)?.severity ?? null, tool: first.tool, isStorm, repositoryIds: agent.repositoryIds,
    state: goingOn ? 'waiting' : 'not_looked', why: goingOn ? null : 'over_before', beganAt: earliest(alarms.map((a) => a.beganAt)), firstAlarmAt: now, lastAlarmAt: latest(alarms.map((a) => a.lastAt)),
    overAt: goingOn ? null : latest(alarms.map((a) => a.resolvedAt ?? now)), round: 1,
  }, now)
  await giveAlarms(tx, incident.id, alarms, now)
  await writeEvents(tx, incident.id, [
    ...alarms.slice(0, INCIDENT_LIMITS.times).map((a) => alarmEvent(a, 'alarm', a.beganAt, false)),
    ...alarms.filter((a) => a.state === 'resolved').slice(0, INCIDENT_LIMITS.times).map((a) => alarmEvent(a, 'over', a.resolvedAt ?? now, false)),
    ...(isStorm ? [{ kind: 'storm' as const, at: now, data: { n: alarms.length } }] : []),
    ...(goingOn ? [] : [{ kind: 'not_looked' as const, at: now, data: { why: 'over_before' } }]),
  ])
  if (goingOn) await enqueueBegin(tx, incident.id, 1)
  env.logger.info('An incident began', { event: 'incidents.began', org_id: tx.orgId, incident_id: incident.id, agent_id: agent.id, alarms: alarms.length, storm: isStorm, looks: goingOn })
}

/** Looks at the alarms of a project; answers how many were taken, or null when it waits for more of them. */
export async function gather(env: IncidentsEnv, orgId: string, projectId: string): Promise<number | null> {
  if (!env.enabled(orgId)) return 0
  return env.db.withOrg(
    orgId,
    async (tx) => {
      await holdIncidents(tx)
      const at = env.now()
      const now = new Date(at)
      const agents = (await readAgents(tx)).filter((agent) => agent.isOn && agent.projectIds.includes(projectId))
      const found = await alarmsToTake(tx, projectId, new Date(at - HOUR_MS))
      // one that comes back long after its incident was over begins another
      const isLate = (a: AlarmSeen) => a.state === 'firing' && a.incidentOverAt !== null && at - a.incidentOverAt.getTime() > env.times.sameAlarmAfterMs
      const isNew = (a: AlarmSeen) => a.incidentId === null || (isLate(a) && agents.some((agent) => hears(agent, projectId, a)))
      const known = Map.groupBy(found.filter((a) => !isNew(a)), (a) => a.incidentId!)
      for (const [incidentId, alarms] of [...known].sort(([a], [b]) => (a < b ? -1 : 1))) await follow(tx, env, incidentId, alarms, now)

      const fresh = found.filter(isNew).flatMap((alarm) => {
        const agent = agents.find((one) => hears(one, projectId, alarm))
        return agent ? [{ alarm, agent }] : []
      })
      if (fresh.length === 0) return found.length - found.filter(isNew).length
      const news = fresh.map(({ alarm }) => alarm.newAt.getTime())
      const next = Math.min(Math.max(...news) + env.times.quietMs, Math.min(...news) + env.times.gatherMostMs)
      // a clock of another copy that is ahead does not hold it up for longer than the longest wait
      if (next > at && next - at <= env.times.gatherMostMs) {
        await enqueueGather(tx, projectId, Math.max(next, at + 1_000))
        return null
      }
      for (const [agent, all] of Map.groupBy(fresh, ({ agent }) => agent)) {
        const alarms = new Map(all.map(({ alarm }) => [alarm.itemId, alarm]))
        const of = (ids: readonly string[]) => ids.map((id) => alarms.get(id)!)
        const open = await openIncidents(tx, agent.id, projectId, new Date(at - Math.max(env.times.sameAfterMs, env.times.stormMs)))
        const { joins, begins } = groupAlarms(
          [...alarms.values()].map((a) => ({ itemId: a.itemId, service: a.service, environment: a.environment, isMany: a.isMany, beganAt: a.beganAt.getTime() })),
          open.map((i) => ({ id: i.id, service: i.service, environment: i.environment, isStorm: i.isStorm, createdAt: i.createdAt.getTime(), lastAlarmAt: i.lastAlarmAt.getTime(), overAt: i.overAt?.getTime() ?? null })),
          at, env.times,
        )
        for (const one of joins) await join(tx, one.incidentId, of(one.itemIds), one.becomesStorm, now)
        for (const one of begins) await begin(tx, env, agent, projectId, of(one.itemIds), one.isStorm, now)
      }
      return found.length
    },
    { name: 'incidents.gather' },
  )
}
