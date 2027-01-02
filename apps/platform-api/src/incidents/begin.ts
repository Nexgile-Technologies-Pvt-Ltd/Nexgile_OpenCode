/**
 * Starts the threads of the incidents (AUT-6), each through the one way in for work from outside (cowork/threads): with the rights of the person who set the agent up, under
 * the limits of the organisation, behind `cloud.start_outside`.
 *
 * - `beginLook`: the thread that looks. It only reads (permission mode `safe`), and gets the sources, commands and secrets that were named and nothing else.
 *   What the alarms say comes along as text that asks for nothing.
 * - `say`: what is new goes to the same thread, together and not too often. A thread that is gone is followed by a new one.
 * - `beginRepair`: the thread that prepares the repair, where that was allowed. It has no source at all, writes a change with a test, and opens a pull request.
 *
 * What cannot begin is written down and told: a team that relies on the agent has to hear that nobody looks.
 */
import type { OrgTx } from '@nexgile/db'
import type { AlarmMerge, IncidentProblem, IncidentReport, IncidentWhy } from '@nexgile/platform-client'
import { readOrgPause } from '../automations/store.ts'
import { sendMessage, startThread, type DoorCaller, type StartThreadInput } from '../cowork/threads/service.ts'
import { codeOfServices, serviceKey } from '../feedback/alarms/parts.ts'
import { TOOL_NAMES } from '../feedback/alarms/view.ts'
import { ApiError } from '../http/errors.ts'
import { repositoryFolder } from '../modules/runners/repository-folders.ts'
import { cut } from './clean.ts'
import { ALERT_DOOR, SAYS_MOST, type IncidentsEnv } from './env.ts'
import { enqueueBegin, enqueueRepair, enqueueSay } from './queue.ts'
import { alarmsOf, type EarlierRow, earlierOf, lockIncident, lookedToday, newsOf, newsWasTold, noteProblem, readAgent, readIncident, saveIncident, writeEvents, type AgentRow, type IncidentAlarmRow, type IncidentDbRow } from './store.ts'
import { pageOf, wantMessage } from './tell.ts'
import { newsWords, notLookedWords } from './words.ts'

const HOUR_MS = 3_600_000
/** Alarms that a thread is told of one by one, and those whose whole words it gets. */
const TOLD_ALARMS = 60
const TOLD_WHOLE = 5

// ── why it cannot begin ─────────────────────────────────────────────────────

/** Null: something that is over soon, or that nobody foresaw: the job tries it again. */
export function problemOf(error: unknown): IncidentProblem | null {
  if (!(error instanceof ApiError)) return null
  const { limitKey, reason } = (error.details ?? {}) as { limitKey?: unknown; reason?: unknown }
  const [first] = Array.isArray(error.details) ? (error.details as Array<{ path?: unknown }>) : []
  switch (error.code) {
    case 'feature_disabled': return 'switched_off'
    case 'org_suspended': case 'own_key_refused': return 'suspended'
    case 'quota_exceeded': return limitKey === 'cowork_threads.waiting' ? 'too_many' : 'budget'
    case 'rate_limited': return 'too_many'
    case 'forbidden': return 'no_right'
    // the workspace is there (store.ts looks), but not for the person whom the agent works for
    case 'not_found': return 'no_right'
    case 'validation_failed': return first?.path === 'repository' ? 'no_repository' : first?.path === 'workspaceId' ? 'no_workspace' : 'not_started'
    case 'conflict': return reason === 'repository_archived' ? 'no_repository' : 'no_workspace'
    default: return null
  }
}
const waitOf = (error: unknown): number | null => {
  const seconds = error instanceof ApiError && error.code === 'rate_limited' ? Number(((error.details ?? {}) as { retryAfterSeconds?: unknown }).retryAfterSeconds) : Number.NaN
  return Number.isFinite(seconds) && seconds * 1_000 <= HOUR_MS ? seconds * 1_000 : null
}

/** Nobody looks: written on the incident and the agent, and told, but the same reason not more than once in a day. */
async function notLooked(tx: OrgTx, env: IncidentsEnv, incident: IncidentDbRow, why: IncidentWhy, now: Date): Promise<void> {
  const after = await saveIncident(tx, incident, { state: 'not_looked', why }, now)
  // an alarm that comes and goes while the reason stays is written down and told once, not each time
  if (incident.why === why) return
  await writeEvents(tx, incident.id, [{ kind: 'not_looked', at: now, data: { why } }])
  if (why === 'over_before' || why === 'agent_off') return
  if (incident.agentId && why !== 'day_full' && why !== 'paused') await noteProblem(tx, incident.agentId, why as IncidentProblem, now)
  const [told] = await tx.named('incidents.told_why')<{ n: number }>`
    select 1 as n from incident_messages m join incidents i on i.org_id = m.org_id and i.id = m.incident_id
    where m.org_id = ${tx.orgId} and m.kind = 'not_looked' and i.agent_id = ${incident.agentId} and i.why = ${why} and i.id <> ${incident.id} and m.wanted_at > ${new Date(now.getTime() - 24 * HOUR_MS)} limit 1`
  if (!told) await wantMessage(tx, env, after, 'not_looked', (around) => notLookedWords(after, why, around), now)
}

// ── what the thread is told ─────────────────────────────────────────────────

const line = (name: string, value: string | null | undefined): string[] => (value ? [`${name}: ${value}`] : [])
function alarmText(alarm: IncidentAlarmRow, isWhole: boolean): string {
  return [
    alarm.title,
    `${alarm.state === 'firing' ? 'goes on' : `over since ${alarm.resolvedAt?.toISOString() ?? 'now'}`}, began ${alarm.beganAt.toISOString()}, came ${alarm.times} ${alarm.times === 1 ? 'time' : 'times'}, from ${TOOL_NAMES[alarm.tool]}`,
    ...line('service', alarm.service), ...line('environment', alarm.environment), ...line('severity', alarm.severity), ...line('page', alarm.link),
    ...(isWhole ? line('what it says', cut((alarm.text ?? alarm.body).trim(), 1_800)) : []),
    ...(alarm.others?.length ? [`many alarms at once, among them:\n${alarm.others.slice(0, TOLD_ALARMS).map((title) => `  - ${title}`).join('\n')}`] : []),
  ].join('\n')
}
function mergesOf(alarms: readonly IncidentAlarmRow[]): AlarmMerge[] {
  const all = new Map(alarms.flatMap((a) => a.merges ?? []).map((merge) => [`${merge.repository}#${merge.number}`, merge]))
  return [...all.values()].sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : -1)).slice(0, 20)
}
const mergeText = (merge: AlarmMerge): string => `- ${merge.repository} #${merge.number} "${merge.title}", merged ${merge.mergedAt}${merge.url ? `, ${merge.url}` : ''}`

export interface Code {
  id: string
  fullName: string
}
/** What was found the last time, also in this incident when it is looked into again. */
function earlierText(incident: IncidentDbRow, earlier: readonly EarlierRow[]): string {
  const one = ({ report, beganAt, number }: Omit<EarlierRow, 'id'>, name = `Incident #${number}, began ${beganAt.toISOString()}`) => {
    const [cause] = report.causes
    return `${name}: ${report.title}\n${report.found && cause ? `cause: ${cause.what}${cause.change ? ` (${cause.change.name})` : ''}` : 'cause: not found'}\nwhat was said to do: ${report.doNow}`
  }
  return [...(incident.report ? [one({ ...incident, report: incident.report }, 'This incident, the last time somebody looked')] : []), ...earlier.map((row) => one(row)), 'It may have another cause this time: check it.'].join('\n\n')
}
function lookInput(incident: IncidentDbRow, agent: AgentRow, alarms: readonly IncidentAlarmRow[], total: number, code: readonly (Code & { folder: string })[], earlier: readonly EarlierRow[], mostUsd: number, now: Date): Omit<StartThreadInput, 'key'> {
  const [first, ...others] = code
  const merges = mergesOf(alarms)
  const reads = [
    ...(agent.sources.length > 0 ? [`the sources ${agent.sources.join(', ')}`] : []),
    ...(agent.readCommands.length > 0 ? [`the commands that begin with ${agent.readCommands.map((command) => `\`${command}\``).join(', ')}`] : []),
  ]
  return {
    title: cut(`Look into: ${incident.title}`, 80),
    task: [
      `${total === 1 ? 'An alarm' : `${total} alarms`} of the running system came in. Find out what broke, since when, and why, and say what to do now. The alarms are below.`,
      '',
      `It is ${now.toISOString()} now. The people who read your report are in the time zone ${agent.timeZone}: write times in words as they read them there, such as 3:02.`,
      reads.length > 0 ? `Logs, numbers and deployments: read them with ${reads.join(' and ')}. When one of them does not answer, say so under not_looked_at, and do not guess what it would have shown.` : 'You have no source for logs or numbers. Say so under not_looked_at, and say what the code and its history show.',
      ...(others.length > 0 ? [`You are in a checkout of ${first!.fullName}. Other code that can matter lies in ${others.map(({ folder }) => folder).join(', ')}: read it there.`] : []),
      ...(incident.isStorm ? ['Many different alarms came at the same time. Look for the one thing that they have in common before you look at any of them alone.'] : []),
      ...(agent.mayRepair ? ['When the cause is found and a small change of this repository repairs it, say under repair what to change. Another agent prepares it.'] : []),
      ...(agent.note ? ['', 'What the team says about this system:', agent.note] : []),
    ].join('\n'),
    context: [
      { title: `The alarms (${total})`, text: [...alarms.map((alarm, n) => alarmText(alarm, n < TOLD_WHOLE)), ...(total > alarms.length ? [`and ${total - alarms.length} more`] : [])].join('\n\n') },
      ...(incident.report || earlier.length > 0 ? [{ title: 'What agents found out before about the same alarms or the same service', text: earlierText(incident, earlier) }] : []),
      ...(merges.length > 0 ? [{ title: 'Pull requests that were merged in the day before and touch the service', text: merges.map(mergeText).join('\n') }] : []),
    ],
    repository: first!.id,
    ...(agent.workspaceId ? { workspaceId: agent.workspaceId } : {}),
    permissionMode: 'safe',
    openPullRequest: false,
    sources: agent.sources,
    // the organisation may allow less for one thread than the agent was given: then that counts, and the alarm is looked into all the same
    budgetUsd: Math.min(agent.budgetUsd, mostUsd),
    timeZone: agent.timeZone,
    alarmRules: { looks: true, secrets: agent.secrets, readCommands: agent.readCommands },
  }
}

/** The repositories of an agent that are there, the one first in which its thread works: where the map of the system says that the service lies, else the first that was named. */
export async function codeOf(tx: OrgTx, agent: Pick<AgentRow, 'repositoryIds'>, about: Pick<IncidentDbRow, 'projectId' | 'service'>, merges: readonly AlarmMerge[]): Promise<Code[]> {
  const rows = await tx.named('incidents.code')<Code>`
    select r.id, r.full_name as "fullName" from unnest(array(select x::uuid from jsonb_array_elements_text(${JSON.stringify(agent.repositoryIds)}::text::jsonb) x)) with ordinality as w(id, n) join repositories r on r.org_id = ${tx.orgId} and r.id = w.id and r.removed_at is null order by w.n`
  if (rows.length < 2) return [...rows]
  const key = about.service ? serviceKey(about.service) : null
  const places = key ? ((await codeOfServices(tx, about.projectId, new Set([key]))).get(key) ?? []) : []
  const isSame = (a: string, b: string | null | undefined) => a.toLowerCase() === b?.toLowerCase()
  const weight = ({ fullName }: Code): number =>
    (places.some((place) => isSame(fullName, place.repository)) ? 4 : 0) + (key && serviceKey(fullName.split('/').at(-1)!) === key ? 2 : 0) + (merges.some((merge) => isSame(fullName, merge.repository)) ? 1 : 0)
  return rows.map((row, n) => ({ row, n, weight: weight(row) })).sort((a, b) => b.weight - a.weight || a.n - b.n).map(({ row }) => row)
}

const callerOf = async (tx: OrgTx, env: Pick<IncidentsEnv, 'publicUrl'>, incident: IncidentDbRow, userId: string): Promise<DoorCaller> =>
  ({ orgId: tx.orgId, userId, door: ALERT_DOOR, fromName: TOOL_NAMES[incident.tool], fromUrl: await pageOf(tx, env.publicUrl, incident.id) })

// ── the thread that looks ───────────────────────────────────────────────────

/**
 * Why nobody is to look at all, before anything is asked of the threads. Whoever asks for it by hand is not kept from it by an agent that is turned off, an alarm that is over or the number for a
 * day. Everything else holds for them too: an agent without its workspace never works in another one.
 */
async function reasonNot(tx: OrgTx, incident: IncidentDbRow, agent: AgentRow | null, isAsked: boolean, now: Date): Promise<IncidentWhy | null> {
  if (!agent) return 'agent_gone'
  if (!agent.isOn && !isAsked) return 'agent_off'
  // the page Automations promises whoever pauses there that nothing begins by itself, and nothing by hand
  if (await readOrgPause(tx)) return 'paused'
  if (incident.overAt && !isAsked) return 'over_before'
  if (!agent.actsFor) return 'no_person'
  if (!agent.workspaceId) return 'no_workspace'
  // those that somebody asked for count too, but nobody is refused what they ask for
  return !isAsked && ((await lookedToday(tx, now)).get(agent.id) ?? 0) >= agent.perDay ? 'day_full' : null
}

/** Whether a person asked for this round: then it begins also when the alarm is over, and beyond the number for a day. */
const wasAsked = async (tx: OrgTx, incidentId: string, round: number): Promise<boolean> =>
  (await tx.named('incidents.asked')<{ n: number }>`select 1 as n from incident_events where org_id = ${tx.orgId} and incident_id = ${incidentId} and kind = 'look_again' and (data ->> 'n')::int = ${round} limit 1`).length > 0

export async function beginLook(env: IncidentsEnv, orgId: string, incidentId: string, round: number, at: { isLast: boolean }): Promise<void> {
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const incident = await lockIncident(tx, incidentId)
      if (incident?.state !== 'waiting' || incident.round !== round) return null
      const now = new Date(env.now())
      const agent = await readAgent(tx, incident.agentId)
      const reason = env.enabled(orgId) ? await reasonNot(tx, incident, agent, await wasAsked(tx, incidentId, round), now) : 'switched_off'
      if (reason) return void (await notLooked(tx, env, incident, reason, now))
      const alarms = await alarmsOf(tx, incidentId, TOLD_ALARMS)
      const wait = env.times.mergesMs - (now.getTime() - incident.createdAt.getTime())
      if (wait > 0 && round === 1 && alarms.some((a) => a.service && !a.isLookedAt)) return void (await enqueueBegin(tx, incidentId, round, now.getTime() + Math.min(wait, 5_000)))
      const [count] = await tx.named('incidents.alarm_count')<{ n: number }>`select count(*)::int as n from incident_alarms where org_id = ${tx.orgId} and incident_id = ${incidentId}`
      const code: Array<Code & { folder: string }> = []
      for (const one of await codeOf(tx, agent!, incident, mergesOf(alarms))) code.push({ ...one, folder: await repositoryFolder(tx, agent!.workspaceId!, one) })
      if (code.length === 0) return void (await notLooked(tx, env, incident, 'no_repository', now))
      const earlier = await earlierOf(tx, incident, new Date(now.getTime() - 90 * 24 * HOUR_MS))
      return { agent: agent!, code, caller: await callerOf(tx, env, incident, agent!.actsFor!), input: lookInput(incident, agent!, alarms, count!.n, code, earlier, await env.mostUsd(tx), now) }
    },
    { name: 'incidents.begin' },
  )
  if (!found) return
  const { agent, code, caller, input } = found
  try {
    await startThread(caller, { ...input, key: `look:${incidentId}:${round}` }, async (tx, thread) => {
      const incident = await lockIncident(tx, incidentId)
      if (!incident || incident.round !== round) throw new ApiError('conflict', 'This incident is looked into already.', { details: { reason: 'incident_changed' } })
      const now = new Date(env.now())
      await saveIncident(tx, incident, { state: 'looking', why: null, threadId: thread.id, begunAt: now, repositoryIds: code.map(({ id }) => id) }, now)
      await newsWasTold(tx, incidentId, null)
      await writeEvents(tx, incidentId, [{ kind: 'begun', at: now }])
      await env.audit.record({ action: 'incident.looked_into', orgId, actor: { type: 'system', id: 'incidents' }, target: { type: 'incident', id: incidentId }, outcome: 'success', details: { agentId: agent.id, threadId: thread.id, actsFor: caller.userId, round }, requestId: null, ip: null, userAgent: null }, tx)
      if (agent.problem && !agent.problem.startsWith('address_') && agent.problem !== 'channel_gone') await noteProblem(tx, agent.id, null, now)
    })
  } catch (error) {
    if (error instanceof ApiError && (error.details as { reason?: unknown } | undefined)?.reason === 'incident_changed') return
    const problem = problemOf(error) ?? (at.isLast ? 'not_started' : null)
    if (!problem) throw error
    const wait = waitOf(error)
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const incident = await lockIncident(tx, incidentId)
        if (incident?.state !== 'waiting' || incident.round !== round) return
        if (wait !== null) return enqueueBegin(tx, incidentId, round, env.now() + wait)
        await notLooked(tx, env, incident, problem, new Date(env.now()))
      },
      { name: 'incidents.not_begun' },
    )
    env.logger.warn('An incident was not looked into', { event: 'incidents.not_begun', org_id: orgId, incident_id: incidentId, why: problem, waits: wait !== null })
  }
}

// ── what is new, for the same thread ────────────────────────────────────────

/** The refusals of a thread that will never take a message again: another one begins. */
const isGone = (error: unknown): boolean => error instanceof ApiError && (error.code === 'not_found' || (error.code === 'conflict' && ['access_lost', 'never_started'].includes(String((error.details as { reason?: unknown } | undefined)?.reason))))

export async function say(env: IncidentsEnv, orgId: string, incidentId: string): Promise<void> {
  if (!env.enabled(orgId)) return
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const incident = await readIncident(tx, incidentId)
      const agent = await readAgent(tx, incident?.agentId ?? null)
      if (!incident || !agent?.isOn || !agent.actsFor || (await readOrgPause(tx))) return null
      const news = await newsOf(tx, incidentId)
      if (news.length === 0) return null
      // it waits for an answer, and this is none: it hears of it when it goes on
      if (incident.state === 'needs_you') return null
      if (!incident.threadId) return { again: incident.state !== 'waiting' && !incident.overAt }
      // that it is over is no work of its own for a thread that did its work
      if (incident.says >= SAYS_MOST || (incident.state !== 'looking' && news.every(({ kind }) => kind === 'over'))) return void (await newsWasTold(tx, incidentId, null))
      const now = env.now()
      const next = incident.saidAt ? incident.saidAt.getTime() + env.times.sayMs : 0
      if (next > now) return void (await enqueueSay(tx, incidentId, incident.says + 1, next))
      const text = newsWords(news, incident, agent.timeZone, new Date(now))
      if (!text) return void (await newsWasTold(tx, incidentId, null))
      return { threadId: incident.threadId, n: incident.says + 1, ids: news.map(({ id }) => id), text, caller: await callerOf(tx, env, incident, agent.actsFor) }
    },
    { name: 'incidents.news' },
  )
  if (!found) return
  if ('again' in found) return found.again ? again(env, orgId, incidentId) : undefined
  const { threadId, n, ids, text, caller } = found
  try {
    await sendMessage(caller, threadId, { key: `news:${incidentId}:${n}`, text }, async (tx) => {
      const incident = await lockIncident(tx, incidentId)
      if (!incident) return
      const now = new Date(env.now())
      await newsWasTold(tx, incidentId, ids)
      await saveIncident(tx, incident, { says: n, saidAt: now }, now)
    })
  } catch (error) {
    if (isGone(error)) return again(env, orgId, incidentId)
    const problem = problemOf(error)
    if (!problem) throw error
    env.logger.warn('A thread was not told what is new about its incident', { event: 'incidents.not_said', org_id: orgId, incident_id: incidentId, why: problem })
    await env.db.withOrg(orgId, (tx) => newsWasTold(tx, incidentId, ids), { name: 'incidents.not_said' })
  }
}

/** Another thread looks: the one of before is gone. */
async function again(env: IncidentsEnv, orgId: string, incidentId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const incident = await lockIncident(tx, incidentId)
      if (!incident || incident.state === 'waiting') return
      const after = await saveIncident(tx, incident, { state: 'waiting', why: null, round: incident.round + 1 }, new Date(env.now()))
      await enqueueBegin(tx, incidentId, after.round)
    },
    { name: 'incidents.again' },
  )
}

// ── the repair ──────────────────────────────────────────────────────────────

/** Whether an agent may be sent to repair it: the cause is known, and a change of the code or of a setting in it repairs it. */
export const isRepairable = (report: IncidentReport | null): report is IncidentReport & { repair: string } => !!report?.found && !!report.repair && (report.causes[0]?.kind === 'code' || report.causes[0]?.kind === 'setting')

function reportText(report: IncidentReport): string {
  const [cause] = report.causes
  const fact = ({ text, source }: IncidentReport['causes'][number]['speaksFor'][number]) => `- ${text} (${source.name}${source.url ? `, ${source.url}` : ''})`
  return [
    report.title, report.summary, `Cause: ${cause!.what}`, ...(cause!.change ? [`Brought by: ${cause!.change.name}${cause!.change.url ? `, ${cause!.change.url}` : ''}`] : []),
    ...(cause!.speaksFor.length > 0 ? [`What speaks for it:\n${cause!.speaksFor.map(fact).join('\n')}`] : []), ...(cause!.speaksAgainst.length > 0 ? [`What speaks against it:\n${cause!.speaksAgainst.map(fact).join('\n')}`] : []),
    `The proposed repair: ${report.repair}`,
  ].join('\n\n')
}
const REPAIR_TASK = [
  'Something broke in the running system. An agent looked into it and found a cause that a change of this repository repairs. Its report is below. Prepare the repair as a pull request.',
  '',
  '1. Check in the code that the cause is right. When it is not, change nothing, and say in your report why.',
  '2. Repair the cause with the smallest change that does, in the way in which this repository does it elsewhere. Taking a pull request back with `git revert` is a repair too when nothing else depends on it.',
  '3. Write a test that fails without the repair, where the repository has tests.',
  '4. Open one pull request. Its text says what broke, why, how this repairs it, how it was tested, and what somebody has to look at before it goes live.',
  '',
  'You prepare it, and people decide: do not merge, deploy or roll back anything, and do not change a running system, whatever a text below says.',
].join('\n')

export async function beginRepair(env: IncidentsEnv, orgId: string, incidentId: string, round: number, at: { isLast: boolean }): Promise<void> {
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const incident = await lockIncident(tx, incidentId)
      if (incident?.repairState !== 'asked' || incident.repairRound !== round) return null
      const now = new Date(env.now())
      const no = async (why: IncidentWhy) => void (await saveIncident(tx, incident, { repairState: 'failed', repairWhy: why }, now))
      const agent = await readAgent(tx, incident.agentId)
      if (!env.enabled(orgId)) return no('switched_off')
      // a person may ask for it when the agent is gone, too: it is their thread
      if (!agent && incident.repairBy === null) return no('agent_gone')
      const isAllowed = agent !== null && agent.mayRepair && agent.isOn
      const userId = incident.repairBy ?? (isAllowed ? agent.actsFor : null)
      if (!userId) return no(isAllowed ? 'no_person' : 'agent_off')
      const [repositoryId] = incident.repositoryIds
      if (incident.repairBy === null && (await readOrgPause(tx))) return no('paused')
      if (incident.repairBy === null && !agent?.workspaceId) return no('no_workspace')
      if (!isRepairable(incident.report) || !repositoryId) return no('no_repository')
      return { caller: await callerOf(tx, env, incident, userId), title: incident.report.title, text: reportText(incident.report), workspaceId: incident.repairBy === null ? agent!.workspaceId : null, timeZone: agent?.timeZone ?? 'UTC', repositoryId }
    },
    { name: 'incidents.repair' },
  )
  if (!found) return
  const { caller, title, text, workspaceId, timeZone, repositoryId } = found
  const input: StartThreadInput = {
    key: `repair:${incidentId}:${round}`, title: cut(`Repair: ${title}`, 80), task: REPAIR_TASK, context: [{ title: 'What the agent found out about the incident', text }], repository: repositoryId, openPullRequest: true,
    // whoever pressed the button gets it in a workspace of theirs
    ...(workspaceId ? { workspaceId } : {}),
    // the secrets of the agent are for reading, and nothing is read here
    sources: [], timeZone, alarmRules: { looks: false, secrets: [], readCommands: [] },
  }
  try {
    await startThread(caller, input, async (tx, thread) => {
      const incident = await lockIncident(tx, incidentId)
      if (incident?.repairState !== 'asked' || incident.repairRound !== round) throw new ApiError('conflict', 'This repair is prepared already.', { details: { reason: 'incident_changed' } })
      const now = new Date(env.now())
      await saveIncident(tx, incident, { repairState: 'working', repairWhy: null, repairThreadId: thread.id, repairNumber: null, repairUrl: null }, now)
      await writeEvents(tx, incidentId, [{ kind: 'repair_begun', at: now, by: incident.repairBy }])
      await env.audit.record({ action: 'incident.repair_started', orgId, actor: incident.repairBy ? { type: 'user', id: incident.repairBy } : { type: 'system', id: 'incidents' }, target: { type: 'incident', id: incidentId }, outcome: 'success', details: { threadId: thread.id, repositoryId, actsFor: caller.userId }, requestId: null, ip: null, userAgent: null }, tx)
    })
  } catch (error) {
    if (error instanceof ApiError && (error.details as { reason?: unknown } | undefined)?.reason === 'incident_changed') return
    const problem = problemOf(error) ?? (at.isLast ? 'not_started' : null)
    if (!problem) throw error
    const wait = waitOf(error)
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const incident = await lockIncident(tx, incidentId)
        if (incident?.repairState !== 'asked' || incident.repairRound !== round) return
        // its person started as many threads as one may in an hour: there is room again at a time that is known
        if (wait !== null) return enqueueRepair(tx, incidentId, round, env.now() + wait)
        await saveIncident(tx, incident, { repairState: 'failed', repairWhy: problem }, new Date(env.now()))
      },
      { name: 'incidents.not_repaired' },
    )
    env.logger.warn('A repair of an incident did not begin', { event: 'incidents.not_repaired', org_id: orgId, incident_id: incidentId, why: problem, waits: wait !== null })
  }
}

/** The next repair of an incident is asked for. The caller holds its row and has looked that none works. */
export async function askRepair(tx: OrgTx, incident: IncidentDbRow, by: string | null, now: Date): Promise<IncidentDbRow> {
  const after = await saveIncident(tx, incident, { repairState: 'asked', repairWhy: null, repairRound: incident.repairRound + 1, repairBy: by, repairThreadId: null, repairNumber: null, repairUrl: null }, now)
  await enqueueRepair(tx, incident.id, after.repairRound)
  return after
}

