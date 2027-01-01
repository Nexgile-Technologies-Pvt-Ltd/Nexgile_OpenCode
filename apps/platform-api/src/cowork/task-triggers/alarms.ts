/**
 * AUT-2: an alarm of a project (BTN-4: it comes to the project's own address and stands in its feedback) starts the tasks that wait for it, with
 * filters on the tool, its severity, service and environment, and on words.
 *
 * - An alarm starts a task when it is new, and when it comes back after it was over, unless the trigger wants only new ones. While it goes on it is
 *   the same alarm, however often it is told.
 * - One that a person set aside in the feedback (Declined, Duplicate) starts nothing when it comes back.
 * - Beyond fifty different alarms within an hour they stand together as "Many alarms at once". Each one in its list still starts what waits for it;
 *   those beyond the list are counted there and start nothing.
 */
import type { OrgTx } from '@nexgile/db'
import { feedbackKey, type TaskTriggerOf } from '@nexgile/platform-client'
import type { ListedOther, Others } from '../../feedback/alarms/rows.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import { Access, type OpenProject } from './access.ts'
import { ALARMS_JOB, ALARMS_PER_JOB, type ToldAlarm } from './alarms-queue.ts'
import { startTasks, TEXT_MAX, type Happened, type Hit } from './event.ts'
import { matchAlarm, starts, type AlarmFacts } from './match.ts'
import { newFeedback, projectPage } from './specs.ts'
import { byMaker, listenersOf, type Listener } from './store.ts'

interface Row {
  itemId: string
  number: number
  title: string
  status: string
  times: number
  tool: string
  state: string
  severity: string | null
  service: string | null
  environment: string | null
  text: string | null
  link: string | null
  beganAt: Date
  others: Others | null
}
export async function alarmRows(tx: OrgTx, projectId: string, of: { itemIds: readonly string[] } | { newest: number }): Promise<Row[]> {
  return await tx.named('cowork.trigger_alarms')<Row>`
    select a.item_id as "itemId", i.number, i.title, i.status, i.times, a.tool, a.state, a.severity, a.service, a.environment, left(a.latest_text, ${TEXT_MAX}) as text, a.link, a.began_at as "beganAt", a.others
    from feedback_alarms a join feedback_items i on i.org_id = a.org_id and i.id = a.item_id
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and ${'itemIds' in of ? tx.fragment`a.item_id = any(${uuidArray(of.itemIds)}::uuid[])` : tx.fragment`a.fingerprint is not null`}
    order by a.created_at desc, a.item_id desc limit ${'newest' in of ? of.newest : ALARMS_PER_JOB}`
}

/** What one alarm is, for the filters and for the run. */
export function readAlarm(row: Row, listed: ListedOther | null, { isBack, at }: { isBack: boolean; at: number }, project: Pick<OpenProject, 'name'>, page: string): { facts: AlarmFacts; event: Happened } {
  const facts: AlarmFacts = listed
    ? { tool: row.tool, severity: listed.v ?? null, service: listed.w ?? null, environment: listed.e ?? null, title: listed.t, text: null, isBack }
    : { tool: row.tool, severity: row.severity, service: row.service, environment: row.environment, title: row.title, text: row.text, isBack }
  // the item of a storm is told once as new feedback, each alarm in it for itself
  const own = listed ? `alarm:${row.itemId}:${listed.f}` : newFeedback(row.itemId)
  const { text, title, tool, severity, service, environment } = facts
  return {
    facts,
    event: {
      key: isBack ? `${own}:back:${at}` : own,
      type: 'alarm',
      subject: own.slice(0, 300),
      title,
      fields: {
        title, tool, severity, service, environment, text, state: listed?.s ?? row.state, times: listed?.n ?? row.times, began: listed ? null : new Date(row.beganAt).toISOString(),
        isBack: isBack || null, feedback: feedbackKey(row.number), alarmLink: listed ? null : row.link, project: project.name, link: `${page}/feedback/${feedbackKey(row.number)}`,
      },
      chainDepth: 0,
      by: null,
    },
  }
}

async function hitsOf(env: TaskStartsEnv, orgId: string, userId: string, listeners: readonly Listener[], projectId: string, told: readonly ToldAlarm[], at: number): Promise<Hit[]> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const access = new Access(tx, env, userId)
      const mine: Listener[] = []
      for (const one of listeners) if ((await access.problem(one.trigger)) === null) mine.push(one)
      const project = await access.project(projectId)
      if (mine.length === 0 || typeof project === 'string') return []
      const page = await projectPage(tx, env, project)
      const rows = new Map((await alarmRows(tx, projectId, { itemIds: [...new Set(told.map((t) => t.itemId))] })).map((r) => [r.itemId, r]))
      const hits: Hit[] = []
      for (const { itemId, mark, isBack } of told) {
        const row = rows.get(itemId)
        const listed = mark === null ? null : row?.others?.alarms.find((o) => o.f === mark)
        if (!row || listed === undefined || row.status === 'declined' || row.status === 'duplicate') continue
        const { facts, event } = readAlarm(row, listed, { isBack, at }, project, page)
        for (const listener of mine) {
          const checks = matchAlarm(listener.trigger as TaskTriggerOf<'alarm'>, facts)
          if (starts(checks)) hits.push({ listener, event, why: checks.matched })
        }
      }
      return hits
    },
    { name: 'cowork.task_alarms', userId },
  )
}

export async function runAlarmsJob(env: TaskStartsEnv, orgId: string, { projectId, alarms, at }: { projectId: string; alarms: readonly ToldAlarm[]; at: number }): Promise<number> {
  const listeners = await env.db.withOrg(orgId, (tx) => listenersOf(tx, [projectId], ['alarm']), { name: 'cowork.task_triggers_listening' })
  const hits: Hit[] = []
  for (const [userId, theirs] of byMaker(listeners)) hits.push(...(await hitsOf(env, orgId, userId, theirs, projectId, alarms, at)))
  return startTasks(env, orgId, hits)
}

const SAMPLE_ID = '01a2273d-97a2-7000-9e62-918f72541c98'
export function registerAlarmsJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(ALARMS_JOB, {
    samplePayload: { projectId: SAMPLE_ID, at: 1_798_700_400_000, alarms: [{ itemId: SAMPLE_ID, mark: null, isBack: false }] },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { projectId, at, alarms } = payload as { projectId?: unknown; at?: unknown; alarms?: unknown }
      if (!ctx.orgId || typeof projectId !== 'string' || typeof at !== 'number' || !Array.isArray(alarms)) throw new Error(`${ALARMS_JOB} needs the job's organisation, a project and alarms`)
      await runAlarmsJob(envOf(), ctx.orgId, { projectId, at, alarms: alarms as ToldAlarm[] })
    },
  })
}
