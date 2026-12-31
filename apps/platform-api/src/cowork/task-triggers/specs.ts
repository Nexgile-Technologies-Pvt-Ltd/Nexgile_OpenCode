/**
 * AUT-2: what happens in a project of Specs starts tasks of Cowork, with the triggers of Specs' own automations and the same filters
 * (`automations/triggers/filters.ts`). A change writes one row of activity, and that row is told to `cowork-tasks` once somebody listens to its
 * project (`wanted`): without a listener nothing is queued.
 *
 * The job reads the event again in a transaction of each person whose trigger it is (`access.ts`): what they may not open starts nothing.
 *
 * **Edits** (`document_edited`, `test_case_edited`) wait until nobody has changed the document for the trigger's quiet minutes, and start the task
 * at most once an hour for the same one, as an automation does; what is edited in between is in the next run. An edit that the guard against loops
 * keeps back waits for nothing and stands in the list at once.
 */
import type { OrgTx } from '@nexgile/db'
import { feedbackKey, testBugKey, testCaseKey, workItemKey, type AutomationTrigger, type TaskTrigger, type TaskTriggerType } from '@nexgile/platform-client'
import { AUTOMATION_ACTIVITY_VERBS, eventOrigin, typesOf } from '../../automations/triggers/activity.ts'
import { filterChecks, type FilterCheck } from '../../automations/triggers/filters.ts'
import { DEBOUNCE_MIN_GAP_MS } from '../../automations/triggers/queue.ts'
import { readEventActivity, type EventActivity } from '../../automations/triggers/store.ts'
import { labelNames } from '../../automations/label-starts/store.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../../specs/activity.ts'
import { documentAccess } from '../../specs/authz.ts'
import { documentPath } from '../../specs/search/query.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import { Access, namesOfFilters, type OpenProject } from './access.ts'
import { isLoop, startTasks, TEXT_MAX, type EventFields, type Happened, type Hit } from './event.ts'
import { checkOf, type Checks } from './match.ts'
import { byMaker, isHeard, listenersOf, type Listener } from './store.ts'

export const SPECS_SUBSCRIBER = 'cowork-tasks'
export const EDIT_JOB = 'cowork.task_edit'

type SpecsTrigger = AutomationTrigger & { projectId: string }
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])

/** The types of a verb that a task can wait for: all that automations of Specs have. */
export const taskTypesOf = (verb: string): TaskTriggerType[] => typesOf(verb).filter((type) => type !== 'schedule' && type !== 'once') as TaskTriggerType[]

/** The filters that a person set, as checks for the page and the run; the names of a spec, a phase and a theme in the place of their ids. */
export async function checksOf(tx: OrgTx, trigger: SpecsTrigger, e: Pick<EventActivity, 'verb' | 'objectType' | 'objectId' | 'data'>): Promise<Checks | null> {
  const asked = await filterChecks(tx, trigger, null, e)
  if (!asked) return null
  const named: Record<string, string> = {}
  for (const { filter, found } of asked) {
    if (filter === 'specId' || filter === 'phaseId' || filter === 'themeId') Object.assign(named, await namesOfFilters(tx, trigger.projectId, { [filter]: found[0] ?? null }))
  }
  const set = trigger as unknown as Record<string, unknown>
  const shown = ({ filter, found }: FilterCheck) => checkOf(filter, found.map((one) => (one && (named[one] ?? (isUuid(one) ? null : one))) || null))
  return {
    // every kind of document is none that a person asked for
    matched: asked.filter((c) => c.isMet && set[c.filter] !== undefined).map(shown),
    missed: asked.filter((c) => !c.isMet).map(shown),
  }
}

const slugOf = async (tx: OrgTx): Promise<string> => (await tx.named('cowork.trigger_org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`)[0]?.slug ?? ''
const siteOf = (env: Pick<TaskStartsEnv, 'publicUrl'>): string => env.publicUrl.replace(/\/+$/, '')
/** The address of a project in the app, without a slash at its end. */
export const projectPage = async (tx: OrgTx, env: Pick<TaskStartsEnv, 'publicUrl'>, project: Pick<OpenProject, 'key'>): Promise<string> =>
  `${siteOf(env)}/o/${encodeURIComponent(await slugOf(tx))}/specs/${encodeURIComponent(project.key)}`

/** What happened, as the person of this transaction may read it; null: they may not, or it is gone. */
export async function happenedIn(tx: OrgTx, env: Pick<TaskStartsEnv, 'publicUrl'>, project: OpenProject, userId: string, type: TaskTriggerType, e: Omit<EventActivity, 'projectId'>): Promise<Happened | null> {
  const slug = await slugOf(tx)
  const base = await projectPage(tx, env, project)
  const at = await eventOrigin(tx, e)
  const of = (subject: string, title: string, fields: EventFields, path: string | null, key = `specs:${e.id}`): Happened => ({
    key, type, subject, title,
    fields: { title, ...fields, project: project.name, link: path },
    chainDepth: at.chainDepth,
    by: at.task,
  })
  const { objectId: id, data } = e
  if (type === 'document_created' || type === 'document_edited' || type === 'review_requested' || type === 'phase_approved' || type === 'phase_reopened') {
    const isPhase = e.objectType === 'approval'
    if (e.objectType === 'spec') {
      const [spec] = await tx.named('cowork.trigger_spec')<{ title: string; slug: string; kinds: string }>`
        select s.title, s.slug, coalesce((select string_agg(d.kind, ', ' order by d.kind) from spec_documents d where d.org_id = s.org_id and d.spec_id = s.id and d.deleted_at is null and d.kind <> 'contract'), '') as kinds
        from specs s where s.org_id = ${tx.orgId} and s.project_id = ${project.id} and s.id = ${id} and s.deleted_at is null`
      return spec ? of(`spec:${id}`, spec.title, { kind: spec.kinds, spec: id }, `${base}/s/${encodeURIComponent(spec.slug)}`) : null
    }
    const specId = isUuid(data.specId) ? data.specId : null
    const [doc] = await tx.named('cowork.trigger_document')<{ id: string; kind: string; name: string | null; title: string; specId: string | null; specTitle: string | null; specSlug: string | null }>`
      select d.id, d.kind, d.name, d.title, d.spec_id as "specId", s.title as "specTitle", s.slug as "specSlug"
      from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${project.id} and d.deleted_at is null and s.deleted_at is null
        and ${isPhase ? tx.fragment`d.spec_id = ${specId}::uuid and d.kind = ${String(data.phase)}` : tx.fragment`d.id = ${id}`}
      order by d.created_at, d.id limit 1`
    if (!doc || (await documentAccess(tx, { userId }, doc.id)) === 'none') return null
    const at = documentPath(slug, project.key, { id: doc.id, specId: doc.specId, kind: doc.kind as Parameters<typeof documentPath>[2]['kind'], name: doc.name }, doc.specSlug ?? undefined)
    const path = at && `${siteOf(env)}${at}`
    const title = doc.specTitle ?? doc.title
    return isPhase
      ? of(`${e.verb}:${doc.specId}:${doc.kind}`, title, { phase: doc.kind, spec: doc.specId, document: doc.id }, path)
      : of(`document:${doc.id}`, title, { kind: doc.kind, document: doc.id, ...(doc.specId ? { spec: doc.specId } : {}) }, path)
  }
  switch (type) {
    case 'knowledge_file_added':
    case 'knowledge_file_changed': {
      const [file] = await tx.named('cowork.trigger_file')<{ name: string }>`
        select name from knowledge_files where org_id = ${tx.orgId} and project_id = ${project.id} and id = ${id} and status <> 'deleted'`
      return file ? of(`file:${id}`, file.name, { file: id }, `${base}/knowledge/${id}`) : null
    }
    case 'work_item_created':
    case 'work_item_labeled':
    case 'work_item_status': {
      const [item] = await tx.named('cowork.trigger_item')<{ number: number; title: string; type: string; status: string; specId: string | null; labels: string }>`
        select number, title, type, status, spec_id as "specId", coalesce((select string_agg(l.name, ', ' order by lower(l.name)) from work_item_label_links k join work_item_labels l on l.org_id = k.org_id and l.id = k.label_id
          where k.org_id = i.org_id and k.item_id = i.id), '') as labels
        from work_items i where org_id = ${tx.orgId} and project_id = ${project.id} and id = ${id}`
      if (!item) return null
      const key = workItemKey(project.key, item.number)
      return of(
        `item:${id}`, item.title,
        {
          key, type: item.type, status: item.status, labels: item.labels,
          ...(type === 'work_item_labeled' ? { label: (await labelNames(tx, strings(data.labelsAdded))).join(', ') } : {}),
          ...(type === 'work_item_status' ? { statusTo: String(data.statusTo ?? ''), statusFrom: String(data.statusFrom ?? '') } : {}),
          ...(item.specId ? { spec: item.specId } : {}),
        },
        `${base}/items/${encodeURIComponent(key)}`,
      )
    }
    case 'feedback_created': {
      const [item] = await tx.named('cowork.trigger_feedback')<{ number: number; title: string; body: string }>`
        select number, title, left(body, ${TEXT_MAX}) as body from feedback_items where org_id = ${tx.orgId} and project_id = ${project.id} and id = ${id}`
      return item ? of(`feedback:${id}`, item.title, { feedback: feedbackKey(item.number), text: item.body }, `${base}/feedback/${feedbackKey(item.number)}`, newFeedback(id)) : null
    }
    case 'test_case_created':
    case 'test_case_edited': {
      const [one] = await tx.named('cowork.trigger_case')<{ number: number; title: string }>`
        select number, title from test_cases where org_id = ${tx.orgId} and project_id = ${project.id} and id = ${id} and deleted_at is null`
      return one ? of(`case:${id}`, one.title, { case: testCaseKey(one.number) }, `${base}/tests/cases/${one.number}`) : null
    }
    case 'test_run_completed': {
      const [run] = await tx.named('cowork.trigger_test_run')<{ name: string }>`select name from test_runs where org_id = ${tx.orgId} and project_id = ${project.id} and id = ${id} and deleted_at is null`
      const counts = Object.fromEntries((['pass', 'fail', 'blocked', 'skipped', 'untested', 'invalid'] as const).map((k) => [k, typeof data[k] === 'number' ? data[k] : 0]))
      return run ? of(`test_run:${id}`, run.name, { testRunId: id, ...counts }, `${base}/tests/runs/${id}`) : null
    }
    case 'bug_reported': {
      const [bug] = await tx.named('cowork.trigger_bug')<{ number: number; title: string; description: string }>`
        select number, title, left(description, ${TEXT_MAX}) as description from test_bugs where org_id = ${tx.orgId} and project_id = ${project.id} and id = ${id} and deleted_at is null`
      return bug ? of(`bug:${id}`, bug.title || bug.description.slice(0, 200), { bug: testBugKey(bug.number), text: bug.description }, `${base}/tests/bugs/${bug.number}`) : null
    }
    case 'release_frozen': {
      const [release] = await tx.named('cowork.trigger_release')<{ name: string }>`select name from spec_releases where org_id = ${tx.orgId} and project_id = ${project.id} and id = ${id} and deleted_at is null`
      const counts = Object.fromEntries((['documents', 'openPoints', 'unapprovedPhases'] as const).map((k) => [k, typeof data[k] === 'number' ? data[k] : 0]))
      return release ? of(`release:${id}`, release.name, { release: id, ...counts }, `${base}/releases/${id}`) : null
    }
    default:
      return null
  }
}

/** An alarm that is new is new feedback too: a task that waits for both starts once. */
export const newFeedback = (itemId: string): string => `feedback:${itemId}`

const isEdit = (trigger: TaskTrigger): trigger is Extract<TaskTrigger, { quietMinutes: number }> => trigger.type === 'document_edited' || trigger.type === 'test_case_edited'

/** The triggers of one person that this event matches, read as they may read it. */
async function hitsOf(env: TaskStartsEnv, orgId: string, userId: string, listeners: readonly Listener[], e: Omit<EventActivity, 'projectId'>): Promise<Hit[]> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const access = new Access(tx, env, userId)
      const events = new Map<TaskTriggerType, Happened | null>()
      const out: Hit[] = []
      for (const listener of listeners) {
        const trigger = listener.trigger as SpecsTrigger
        if ((await access.problem(trigger as TaskTrigger)) !== null) continue
        const checks = await checksOf(tx, trigger, e)
        if (!checks || checks.missed.length > 0) continue
        const type = trigger.type as TaskTriggerType
        if (!events.has(type)) {
          const project = await access.project(trigger.projectId)
          events.set(type, typeof project === 'string' ? null : await happenedIn(tx, env, project, userId, type, e))
        }
        const event = events.get(type)
        if (event) out.push({ listener, event, why: checks.matched })
      }
      return out
    },
    { name: 'cowork.task_event', userId },
  )
}

export async function onTaskActivity(env: TaskStartsEnv, entry: SpecsActivityEntry): Promise<number> {
  const listeners = await env.db.withOrg(entry.orgId, (tx) => listenersOf(tx, [entry.projectId], taskTypesOf(entry.verb)), { name: 'cowork.task_triggers_listening' })
  const now: Hit[] = []
  const later: Hit[] = []
  const e = { ...entry, documentId: null }
  for (const [userId, theirs] of byMaker(listeners)) {
    for (const hit of await hitsOf(env, entry.orgId, userId, theirs, e)) (isEdit(hit.listener.trigger) && !isLoop(hit.event, hit.listener, 0) ? later : now).push(hit)
  }
  if (later.length > 0) {
    await env.db.withOrg(
      entry.orgId,
      async (tx) => {
        for (const { listener } of later) {
          const { quietMinutes } = listener.trigger as { quietMinutes: number }
          await queueEdit(tx, env, { triggerId: listener.id, activityId: entry.id }, new Date(new Date(entry.at).getTime() + quietMinutes * 60_000))
        }
      },
      { name: 'cowork.task_edit_plan' },
    )
  }
  return startTasks(env, entry.orgId, now)
}

// ---- the quiet minutes of an edit ----

interface EditJob {
  triggerId: string
  activityId: string
}
const queueEdit = (tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, payload: EditJob, runAt: Date) =>
  env.queue.enqueue({ kind: EDIT_JOB, payload: { ...payload }, runAt, maxAttempts: 5, dedupeKey: `task-edit:${payload.triggerId}:${payload.activityId}:${runAt.getTime()}` }, tx)

/** Whether somebody edited it after that, with a job of its own: an edit that the guard against loops keeps back has none. */
async function editedAgain(tx: OrgTx, entry: EventActivity, listener: Listener): Promise<boolean> {
  const later = await tx.named('cowork.task_edits_after')<{ sourceRef: string | null; chainDepth: number; at: Date }>`
    select distinct on (source_ref, chain_depth) source_ref as "sourceRef", chain_depth as "chainDepth", at from spec_activity
    where org_id = ${tx.orgId} and project_id = ${entry.projectId} and verb = ${entry.verb} and object_id = ${entry.objectId} and id > ${entry.id}::bigint
    order by source_ref, chain_depth, id desc limit 100`
  for (const one of later) {
    const { task, chainDepth } = await eventOrigin(tx, one)
    if (!isLoop({ by: task, chainDepth }, listener, 0)) return true
  }
  return false
}

/**
 * The quiet minutes after an edit are over. `later`: somebody edited it again, whose own job comes, or the task had a run for it within the hour
 * and gets the next one when that is over. `seen`: a run for its creation came after the edit, and had it.
 */
export async function runEditJob(env: TaskStartsEnv, orgId: string, { triggerId, activityId }: EditJob): Promise<'started' | 'later' | 'seen' | 'gone'> {
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const entry = await readEventActivity(tx, activityId)
      const listener = entry && (await listenersOf(tx, [entry.projectId], taskTypesOf(entry.verb))).find((l) => l.id === triggerId)
      if (!entry || !listener) return 'gone'
      const subject = `${entry.objectType === 'test_case' ? 'case' : 'document'}:${entry.objectId}`
      const since = new Date(env.now() - DEBOUNCE_MIN_GAP_MS)
      if (await editedAgain(tx, entry, listener)) return 'later'
      const [last] = await tx.named('cowork.task_edit_last')<{ at: Date | null; createdAt: Date | null }>`
        select max(received_at) filter (where subject = ${subject} and event = ${listener.trigger.type}) as at,
          max(received_at) filter (where event in ('document_created', 'test_case_created')
            and (subject = ${subject} or subject = 'spec:' || (select d.spec_id::text from spec_documents d where d.org_id = m.org_id and d.id::text = ${entry.objectId}))) as "createdAt"
        from cowork_task_messages m
        where org_id = ${tx.orgId} and workspace_id = ${listener.workspaceId} and task_id = ${listener.taskId} and kind = 'trigger' and number is not null and again_of is null and received_at > ${since}`
      if (last?.createdAt && new Date(last.createdAt) >= new Date(entry.at)) return 'seen'
      if (last?.at) {
        await queueEdit(tx, env, { triggerId, activityId }, new Date(new Date(last.at).getTime() + DEBOUNCE_MIN_GAP_MS))
        return 'later'
      }
      return { entry, listener }
    },
    { name: 'cowork.task_edit' },
  )
  if (typeof found === 'string') return found
  const hits = await hitsOf(env, orgId, found.listener.madeBy, [found.listener], found.entry)
  return (await startTasks(env, orgId, hits)) > 0 ? 'started' : 'gone'
}

/** Tells `cowork-tasks` of the changes that somebody waits for. Runs on every server; the jobs run where jobs do. */
export const startSpecsTriggers = (env: TaskStartsEnv): (() => void) =>
  onSpecsActivity(SPECS_SUBSCRIBER, AUTOMATION_ACTIVITY_VERBS, async (entry) => void (await onTaskActivity(env, entry)), {
    wanted: (tx, { projectId, verb }) => isHeard(tx, projectId, taskTypesOf(verb)),
  })

export function registerEditJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(EDIT_JOB, {
    samplePayload: { triggerId: '01a2273d-97a2-7000-9e62-918f72541c99', activityId: '41' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { triggerId, activityId } = payload as { triggerId?: unknown; activityId?: unknown }
      if (!ctx.orgId || !isUuid(triggerId) || typeof activityId !== 'string' || !/^\d{1,19}$/.test(activityId)) throw new Error(`${EDIT_JOB} needs the job's organisation, a trigger and an activity`)
      const env = envOf()
      const result = await runEditJob(env, ctx.orgId, { triggerId, activityId })
      env.logger.info('The quiet minutes after an edit are over', { event: 'task_triggers.edit', org_id: ctx.orgId, trigger_id: triggerId, result })
    },
  })
}
