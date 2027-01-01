/**
 * An incident follows its threads (AUT-6), in the transaction of each of their changes: what the thread that looks found out, whether it needs somebody, how it ended, and
 * how far the repair is. A report that says something else than before is told again; one that says the same is not.
 */
import type { OrgTx } from '@nexgile/db'
import type { CoworkThreadError, IncidentReport, IncidentRepairState, IncidentWhy } from '@nexgile/platform-client'
import { onThreadChange } from '../cowork/threads/service.ts'
import { digestOf, hasEnded, type ThreadRow } from '../cowork/threads/store.ts'
import { askRepair, isRepairable } from './begin.ts'
import { pageOfRepository, type ReadRepository, withPullRequestPages } from './clean.ts'
import { ALERT_DOOR, type IncidentsEnv } from './env.ts'
import { enqueueRepairOver, enqueueSay } from './queue.ts'
import { incidentOfThread, lockIncident, newsOf, readAgent, saveIncident, writeEvents, type IncidentDbRow, type IncidentPatch } from './store.ts'
import { wantMessage } from './tell.ts'
import { backWords, failedWords, needsYouWords, repairWords, reportWords, saysOther } from './words.ts'

// `thread_stopped` is none of a person: its workspace went away in the middle, for example. The channel hears of it like of an error.
const WHY: Partial<Record<CoworkThreadError, IncidentWhy>> = {
  feature_disabled: 'switched_off', budget_reached: 'thread_budget', cost_limit: 'thread_budget', daily_cap: 'budget', quota_exceeded: 'budget', stopped_by_person: 'stopped',
  workspace_gone: 'no_workspace', repository_gone: 'no_repository', person_gone: 'no_person', access_lost: 'no_right', runner_unavailable: 'not_started', workspace_unavailable: 'not_started', start_failed: 'not_started',
  workspace_too_old: 'not_started', message_rules: 'not_started', threads_off: 'switched_off',
}
export const whyOf = (thread: Pick<ThreadRow, 'state' | 'errorCode'>): IncidentWhy => (thread.state === 'finished' ? 'no_report' : ((thread.errorCode && WHY[thread.errorCode]) ?? 'thread_failed'))

async function repositoryOf(tx: OrgTx, id: string | null): Promise<ReadRepository | undefined> {
  const [repository] = await tx.named('incidents.read_repository')<ReadRepository>`
    select full_name as "fullName", html_url as "htmlUrl", provider from repositories where org_id = ${tx.orgId} and id = ${id}::uuid`
  return repository
}

async function reported(tx: OrgTx, env: IncidentsEnv, before: IncidentDbRow, thread: Pick<ThreadRow, 'repositoryId'>, said: IncidentReport, now: Date): Promise<IncidentDbRow> {
  const repository = await repositoryOf(tx, thread.repositoryId)
  const report = repository ? withPullRequestPages(said, repository) : said
  const isFirst = before.report === null
  const isOther = isFirst || saysOther(before.report!, report)
  let after = await saveIncident(tx, before, { report, reportAt: now, reports: before.reports + 1, state: 'reported', why: null }, now)
  await env.audit.record({ action: 'incident.reported', orgId: tx.orgId, actor: { type: 'system', id: 'incidents' }, target: { type: 'incident', id: before.id }, outcome: 'success', details: { found: report.found, causes: report.causes.length, reports: after.reports }, requestId: null, ip: null, userAgent: null }, tx)
  if (!isOther) return after
  await writeEvents(tx, before.id, [{ kind: isFirst ? 'report' : 'report_changed', at: now }])
  await wantMessage(tx, env, after, isFirst ? 'report' : 'changed', (around) => reportWords({ ...after, report }, around, isFirst), now)
  const agent = await readAgent(tx, before.agentId)
  // one repair for an incident by itself: the next one is asked for by a person
  if (agent?.isOn && agent.mayRepair && after.repairState === null && isRepairable(report)) after = await askRepair(tx, after, null, now)
  return after
}

async function followLook(tx: OrgTx, env: IncidentsEnv, found: IncidentDbRow, before: ThreadRow, after: ThreadRow, now: Date): Promise<void> {
  let incident = found
  if (after.incident && (!before.incident || digestOf(before.incident) !== digestOf(after.incident))) incident = await reported(tx, env, incident, after, after.incident, now)
  if (before.state === after.state) return
  const news = async () => {
    if ((await newsOf(tx, incident.id)).length > 0) await enqueueSay(tx, incident.id, incident.says + 1, incident.saidAt ? Math.max(now.getTime(), incident.saidAt.getTime() + env.times.sayMs) : now.getTime())
  }
  if (after.state === 'needs_you') {
    incident = await saveIncident(tx, incident, { state: 'needs_you' }, now)
    await writeEvents(tx, incident.id, [{ kind: 'needs_you', at: now }])
    return wantMessage(tx, env, incident, 'needs_you', (around) => needsYouWords(incident, after.question?.text ?? null, around), now)
  }
  if (!hasEnded(after)) {
    if (incident.state === 'looking' || (incident.state === 'reported' && !hasEnded(before) && before.state !== 'needs_you')) return
    incident = await saveIncident(tx, incident, { state: 'looking', why: null }, now)
    return news()
  }
  if (incident.report) {
    await saveIncident(tx, incident, { state: 'reported', why: after.state === 'finished' ? null : whyOf(after) }, now)
    return news()
  }
  const why = whyOf(after)
  incident = await saveIncident(tx, incident, { state: 'failed', why }, now)
  await writeEvents(tx, incident.id, [{ kind: 'failed', at: now, data: { why } }])
  if (why !== 'stopped') await wantMessage(tx, env, incident, 'failed', (around) => failedWords(incident, why, around), now)
}

async function followRepair(tx: OrgTx, env: IncidentsEnv, incident: IncidentDbRow, thread: ThreadRow, now: Date): Promise<void> {
  const pr = thread.pullRequest && /^https?:\/\//i.test(thread.pullRequest.url) ? thread.pullRequest : null
  let state: IncidentRepairState
  if (pr?.state === 'merged' || pr?.state === 'closed') state = pr.state
  else if (thread.state === 'needs_you') state = 'needs_you'
  else if (!hasEnded(thread)) state = 'working'
  else if (pr) state = 'ready'
  else if (thread.state !== 'finished') state = 'failed'
  else if (thread.isSettled) state = 'no_change'
  else {
    await enqueueRepairOver(tx, incident.id, thread.id, thread.version, now.getTime() + env.times.pullRequestLateMs)
    state = 'working'
  }
  // where people open it: the workspace may reach the Git host under another name
  const repository = pr ? await repositoryOf(tx, thread.repositoryId) : undefined
  const page = pr && ((repository && pageOfRepository(repository, pr.url)) ?? pr.url)
  await repairIs(tx, env, incident, { repairState: state, repairWhy: state === 'failed' ? whyOf(thread) : null, ...(pr && page ? { repairNumber: pr.number, repairUrl: page } : {}) }, now)
}

async function repairIs(tx: OrgTx, env: IncidentsEnv, before: IncidentDbRow, patch: IncidentPatch & { repairState: IncidentRepairState }, now: Date): Promise<void> {
  if (before.repairState === patch.repairState && (patch.repairUrl === undefined || patch.repairUrl === before.repairUrl)) return
  const after = await saveIncident(tx, before, patch, now)
  if (before.repairState === patch.repairState) return
  if (patch.repairState === 'ready') {
    const [told] = await tx.named('incidents.repair_told')<{ n: number }>`select 1 as n from incident_events where org_id = ${tx.orgId} and incident_id = ${before.id} and kind = 'repair_ready' and data ->> 'url' = ${after.repairUrl} limit 1`
    if (told) return
    await writeEvents(tx, before.id, [{ kind: 'repair_ready', at: now, data: { source: `#${after.repairNumber}`, url: after.repairUrl! } }])
    await wantMessage(tx, env, after, 'repair', (around) => repairWords(after, around), now)
  } else if (['merged', 'closed', 'no_change', 'failed'].includes(patch.repairState)) {
    await writeEvents(tx, before.id, [{ kind: 'repair_ended', at: now, data: { why: patch.repairState, ...(after.repairUrl ? { source: `#${after.repairNumber}`, url: after.repairUrl } : {}) } }])
  }
}

/** The thread of a repair said some time ago that it is done, and no pull request came. */
export async function repairIsOver(env: IncidentsEnv, orgId: string, incidentId: string, threadId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const [thread] = await tx.named('incidents.repair_done')<{ n: number }>`select 1 as n from cowork_threads where org_id = ${tx.orgId} and id = ${threadId} and state = 'finished' and pr_url is null for update`
      const incident = thread ? await lockIncident(tx, incidentId) : null
      if (incident?.repairThreadId === threadId && incident.repairState === 'working') await repairIs(tx, env, incident, { repairState: 'no_change', repairWhy: null }, new Date(env.now()))
    },
    { name: 'incidents.repair_over' },
  )
}

/** All of its alarms go on again: the channel hears it at once, and the report when the thread has looked. */
export async function tellBack(tx: OrgTx, env: IncidentsEnv, incident: IncidentDbRow, at: Date, now: Date): Promise<void> {
  if (incident.report) await wantMessage(tx, env, incident, 'back', (around) => backWords(incident, at, around), now)
}

/** Once in each process that changes threads. */
export function watchIncidents(env: IncidentsEnv): () => void {
  return onThreadChange('incidents', async (tx, { before, after }) => {
    if (after.door !== ALERT_DOOR || !before) return
    const incident = await incidentOfThread(tx, after.id)
    if (!incident) return
    const now = new Date(env.now())
    if (incident.threadId === after.id) await followLook(tx, env, incident, before, after, now)
    else await followRepair(tx, env, incident, after, now)
  })
}

