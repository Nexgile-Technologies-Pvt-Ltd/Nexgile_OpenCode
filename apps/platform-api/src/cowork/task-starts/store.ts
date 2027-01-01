/**
 * AUT-1: the rows of what starts a task from outside (migration 0630): the tasks as their workspace told them, what can start them, what came
 * in, and the workspaces with messages that wait. Every statement runs inside its organisation (`Db.withOrg`).
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import {
  TASK_CHECK_ANSWERS,
  TASK_CHECK_LIMITS,
  TASK_CHECK_PROBLEMS,
  TASK_MESSAGE_REASONS,
  TASK_MESSAGE_STATES,
  TASK_RUN_KINDS,
  TASK_START_LIMITS,
  TASK_WAIT_REASONS,
  TaskMessageIdPlace,
  TaskTriggerCheck,
  type CoworkTask,
  type TaskFullBy,
  type TaskMessage,
  type TaskMessageReason,
  type TaskMessageState,
  type TaskWaitReason,
} from '@nexgile/platform-client'
import type { RunnerTask, RunnerTasksResponse } from '@nexgile/platform-client/internal'
import { textArray } from '../../specs/requirement-sources.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import type { Content } from './message.ts'

export const iso = (d: Date): string => new Date(d).toISOString()
/** The rows that a statement changed. */
export const countOf = (result: { count?: number }): number => result.count ?? 0
const oneOf = <T extends string>(all: readonly T[], value: string | null, other: T): T => ((all as readonly (string | null)[]).includes(value) ? (value as T) : other)

/** One task of a workspace. */
export interface TaskKey {
  workspaceId: string
  taskId: string
}

// ---- limits ----

export interface FullColumns {
  by: string | null
  /** Epoch milliseconds. */
  at: number | null
  until: number | null
  waits: boolean
  skips: number | null
}
export const FULL = (tx: OrgTx) => tx.fragment`
  jsonb_build_object('by', t.full_by, 'at', extract(epoch from t.full_at) * 1000, 'until', extract(epoch from t.full_until) * 1000, 'waits', t.full_waits, 'skips', t.full_skips) as "full"`

/** What a workspace said of a limit is asked for again after this time, whatever it said: by waking it with the next message. */
const HOLDS_MS = 24 * 3_600_000
/** One that ends when a run of the task does, or whose use could not be read. */
const HOLDS_SHORT_MS = 15 * 60_000

export interface Full {
  reason: TaskMessageReason
  by: TaskFullBy
  /** From then on the workspace is asked. */
  until: Date
  /** What comes in waits until then; else it is skipped. */
  waits: boolean
  /** So many may be skipped here before the workspace has to look at one itself, null for any number. */
  skips: number | null
}

/** The limit as people hear of it. One without an end is set to 0, but for runs at once, which end when a run does, and for use that cannot be read. */
export function fullBy(by: string, until: unknown): TaskFullBy {
  if (by === 'unknown' || by === 'at_once') return by
  return until !== null && (by === 'hour' || by === 'day' || by === 'month') ? by : 'zero'
}
const REASONS: Readonly<Record<TaskFullBy, TaskMessageReason>> = { hour: 'limit_hour', day: 'limit_day', month: 'limit_month', zero: 'limit_zero', at_once: 'limit_zero', unknown: 'limit_unknown' }
/** Why a message was skipped. A limit of runs at once lets it wait, unless somebody set it to 0. */
export const skippedBy = (by: string, until: unknown): TaskMessageReason => REASONS[fullBy(by, until)]

/** Whether a limit of the task holds back what comes in now. */
export function fullNow({ by, at, until, waits, skips }: FullColumns, now: number): Full | null {
  if (by === null || at === null) return null
  const end = Math.min(until ?? Infinity, at + (until === null && (waits || by === 'unknown') ? HOLDS_SHORT_MS : HOLDS_MS))
  // the next one that is skipped may switch the task off, which only its workspace can do
  if (now >= end || (!waits && skips === 0)) return null
  return { reason: skippedBy(by, until), by: by === 'at_once' && !waits ? 'zero' : fullBy(by, until), until: new Date(end), waits, skips }
}

export interface SaidFull {
  by: string
  until: Date | null
  waits: boolean
  /** So many may be skipped before the task switches itself off, counted with `heard` of those that were skipped here. */
  skips: number | null
  heard: number
}
/** Messages that were skipped here after the workspace counted are no longer to be had. */
const SKIPS_LEFT = (tx: OrgTx, skips: ReturnType<OrgTx['fragment']>, heard: ReturnType<OrgTx['fragment']>) => tx.fragment`case when ${skips} is null then null else greatest(0, ${skips} - greatest(0, t.limit_skipped - ${heard})) end`

/** What a workspace said of a limit while it took messages (`automations:startTasks`); what it told of its tasks after `since` is newer. */
export async function setFull(tx: OrgTx, { workspaceId, taskId }: TaskKey, full: SaidFull, since: Date, now: Date): Promise<void> {
  await tx.named('cowork.task_full')`
    update cowork_tasks t set full_by = ${full.by}, full_at = ${now}, full_until = ${full.until}, full_waits = ${full.waits}, full_skips = ${SKIPS_LEFT(tx, tx.fragment`${full.skips}::int`, tx.fragment`${full.heard}::bigint`)}
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and (full_at is null or full_at < ${since})`
}

/** Messages were skipped here: the workspace counts them when it is up. */
export async function countSkipped(tx: OrgTx, { workspaceId, taskId }: TaskKey, count: number, by: TaskFullBy): Promise<void> {
  if (count === 0) return
  await tx.named('cowork.task_limit_skipped')`
    update cowork_tasks set limit_skipped = limit_skipped + ${count}, limit_by = ${by}, full_skips = case when full_skips is null then null else greatest(0, full_skips - ${count}) end
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}`
}

/** The tasks that something outside can start, by their address or a trigger (AUT-2), and what was skipped here of each. `addresses` is their name between the platform and a workspace. */
export async function limitsTold(tx: OrgTx, workspaceId: string): Promise<{ addresses: string[]; checked: string[]; skipped: Array<{ taskId: string; total: number; by?: string }> }> {
  const rows = await tx.named('cowork.task_limits_told')<{ taskId: string; total: number; by: string | null; canStart: boolean; isChecked: boolean }>`
    select t.task_id as "taskId", t.limit_skipped::float8 as total, t.limit_by as by, s.can as "canStart", c.has as "isChecked"
    from cowork_tasks t, lateral (select exists (select 1 from cowork_task_starts s where s.org_id = t.org_id and s.workspace_id = t.workspace_id and s.task_id = t.task_id) as can) s,
      lateral (select exists (select 1 from cowork_task_checks c where c.org_id = t.org_id and c.workspace_id = t.workspace_id and c.task_id = t.task_id) as has) c
    where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.gone_at is null and (t.limit_skipped > 0 or s.can or c.has) order by t.task_id limit ${TASK_START_LIMITS.tasks}`
  return {
    addresses: rows.filter((r) => r.canStart).map((r) => r.taskId),
    // what the workspace sees of GitHub by itself is told here for them (AUT-4)
    checked: rows.filter((r) => r.isChecked).map((r) => r.taskId),
    skipped: rows.filter((r) => r.total > 0).map((r) => ({ taskId: r.taskId, total: r.total, ...(r.by ? { by: r.by } : {}) })),
  }
}

// ---- tasks ----

export interface TaskRow {
  taskId: string
  name: string
  projectId: string | null
  projectSlug: string | null
  projectName: string | null
  enabled: boolean
  runs: string
  uses: string[]
  lastNumber: number
  lastMessageAt: Date | null
  hasAddress: boolean
  /** The limit that holds it back, as its workspace said last (AUT-5): `fullNow` says whether it still does. */
  full: FullColumns
  /** Messages that were skipped here since the task began, and when its owner heard of that last. */
  limitSkipped: number
  toldAt: Date | null
}

const TASK = (tx: OrgTx) => tx.fragment`
  t.task_id as "taskId", t.name, t.project_id as "projectId", t.project_slug as "projectSlug", t.project_name as "projectName", t.enabled, t.runs, t.uses,
  t.last_number as "lastNumber", t.last_message_at as "lastMessageAt", ${FULL(tx)}, t.limit_skipped::float8 as "limitSkipped", t.limit_told_at as "toldAt",
  exists (select 1 from cowork_task_starts s where s.org_id = t.org_id and s.workspace_id = t.workspace_id and s.task_id = t.task_id and s.kind = 'address') as "hasAddress"`

export const taskJson = (t: TaskRow): CoworkTask => ({
  id: t.taskId,
  name: t.name,
  project: t.projectId ? { id: t.projectId, slug: t.projectSlug ?? '', name: t.projectName ?? '' } : null,
  enabled: t.enabled,
  runs: oneOf(TASK_RUN_KINDS, t.runs, 'thread'),
  uses: t.uses,
  hasAddress: t.hasAddress,
  lastMessageAt: t.lastMessageAt && iso(t.lastMessageAt),
})

/**
 * The task, null when its workspace has it no more. `lock`: one after the other, and without `key`, because PostgreSQL itself looks at this row
 * for whoever writes one of its messages, who would wait for this transaction while it waits for theirs.
 */
export async function readTask(tx: OrgTx, { workspaceId, taskId }: TaskKey, opts: { lock?: boolean } = {}): Promise<TaskRow | null> {
  const rows = await tx.named('cowork.task')<TaskRow>`
    select ${TASK(tx)} from cowork_tasks t where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.task_id = ${taskId} and t.gone_at is null
    ${opts.lock ? tx.fragment`for no key update of t` : tx.fragment``}`
  return rows[0] ?? null
}

export async function tasksOfWorkspace(tx: OrgTx, workspaceId: string, after: { name: string; taskId: string } | null, limit: number): Promise<TaskRow[]> {
  return await tx.named('cowork.tasks')<TaskRow>`
    select ${TASK(tx)} from cowork_tasks t
    where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.gone_at is null
      ${after ? tx.fragment`and (lower(t.name), t.task_id) > (${after.name}, ${after.taskId})` : tx.fragment``}
    order by lower(t.name), t.task_id limit ${limit}`
}

/** All tasks of a workspace, as its runner told them now. One that is missing is gone; one that comes back is the same as before. */
export async function putTasks(tx: OrgTx, workspaceId: string, tasks: readonly RunnerTask[], now: Date): Promise<{ changed: number; gone: number }> {
  const rows = tasks.map((t) => ({
    task_id: t.id, name: t.name, project_id: t.project?.id ?? null, project_slug: t.project?.slug ?? null, project_name: t.project?.name ?? null, enabled: t.enabled, runs: t.runs, uses: t.uses,
    // said of all tasks or of none: a workspace from before the limits says nothing
    said: t.limit !== undefined, full_by: t.limit?.by ?? null, full_until: t.limit?.until ?? null, full_waits: t.limit?.waits ?? false, full_skips: t.limit?.skips ?? null, heard: t.limit?.heard ?? 0,
  }))
  // all of them at once and in one order: the runner of before and the one that takes over can tell theirs at the same moment
  await tx.named('cowork.tasks_lock')`select 1 from cowork_tasks where org_id = ${tx.orgId} and workspace_id = ${workspaceId} order by task_id for no key update`
  const changed = await tx.named('cowork.tasks_put')`
    insert into cowork_tasks as t (org_id, workspace_id, task_id, name, project_id, project_slug, project_name, enabled, runs, uses, created_at, updated_at)
    select ${tx.orgId}, ${workspaceId}, n.task_id, n.name, n.project_id, n.project_slug, n.project_name, n.enabled, n.runs, n.uses, ${now}, ${now}
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as n (task_id text, name text, project_id text, project_slug text, project_name text, enabled boolean, runs text, uses jsonb)
    order by n.task_id
    on conflict (org_id, workspace_id, task_id) do update set name = excluded.name, project_id = excluded.project_id, project_slug = excluded.project_slug, project_name = excluded.project_name,
      enabled = excluded.enabled, runs = excluded.runs, uses = excluded.uses, gone_at = null, updated_at = excluded.updated_at,
      enabled_at = case when excluded.enabled and (not t.enabled or t.gone_at is not null) then excluded.updated_at else t.enabled_at end
    where (t.name, t.project_id, t.project_slug, t.project_name, t.enabled, t.runs, t.uses, t.gone_at)
      is distinct from (excluded.name, excluded.project_id, excluded.project_slug, excluded.project_name, excluded.enabled, excluded.runs, excluded.uses, null::timestamptz)`
  // that a task has room is written down too while a call to the workspace is under way: its answer may be from before (`setFull`)
  await tx.named('cowork.tasks_full')`
    update cowork_tasks t set full_by = n.full_by, full_at = ${now}, full_until = n.full_until, full_waits = n.full_waits, full_skips = ${SKIPS_LEFT(tx, tx.fragment`n.full_skips`, tx.fragment`n.heard`)}
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as n (task_id text, said boolean, full_by text, full_until timestamptz, full_waits boolean, full_skips integer, heard bigint)
    where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.task_id = n.task_id and n.said and (n.full_by is not null or t.full_by is not null
      or exists (select 1 from cowork_task_queues q where q.org_id = t.org_id and q.workspace_id = t.workspace_id and q.held_until > ${now}))`
  const gone = await tx.named('cowork.tasks_gone')`
    update cowork_tasks set gone_at = ${now}, updated_at = ${now}
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and gone_at is null and task_id <> all(${textArray(rows.map((r) => r.task_id))}::text[])`
  return { changed: countOf(changed), gone: countOf(gone) }
}

// ---- what can start one ----

export interface StartSettings {
  fields: string[] | null
  idFrom: TaskMessageIdPlace | null
}

export interface AddressRow extends TaskKey {
  id: string
  settings: StartSettings
  ends: string
  signingSecret: Uint8Array | null
  signingEnds: string | null
  signingSince: Date | null
  version: number
  madeBy: string | null
  madeByName: string | null
  madeAt: Date
  lastUsedAt: Date | null
}

const ADDRESS = (tx: OrgTx) => tx.fragment`
  s.id, s.workspace_id as "workspaceId", s.task_id as "taskId", s.settings, s.ends, s.signing_secret_encrypted as "signingSecret", s.signing_ends as "signingEnds",
  s.signing_since as "signingSince", s.version, s.made_by as "madeBy", (select u.display_name from users u where u.id = s.made_by) as "madeByName", s.made_at as "madeAt", s.last_used_at as "lastUsedAt"`

/** What a later release wrote into the settings and this one does not know reads as nothing chosen. */
export function settingsOf(value: unknown): StartSettings {
  const { fields, idFrom } = (value ?? {}) as { fields?: unknown; idFrom?: unknown }
  const place = TaskMessageIdPlace.safeParse(idFrom)
  return { fields: Array.isArray(fields) ? fields.filter((f): f is string => typeof f === 'string') : null, idFrom: place.success ? place.data : null }
}
const addressRow = (r: AddressRow | undefined): AddressRow | null => (r ? { ...r, settings: settingsOf(r.settings) } : null)

export async function readAddress(tx: OrgTx, { workspaceId, taskId }: TaskKey, opts: { lock?: boolean } = {}): Promise<AddressRow | null> {
  const rows = await tx.named('cowork.task_address')<AddressRow>`
    select ${ADDRESS(tx)} from cowork_task_starts s where s.org_id = ${tx.orgId} and s.workspace_id = ${workspaceId} and s.task_id = ${taskId} and s.kind = 'address'
    ${opts.lock ? tx.fragment`for no key update of s` : tx.fragment``}`
  return addressRow(rows[0])
}

/** The address of a secret while it takes messages: of a task and a workspace that are there, in an organisation that is. */
export async function openAddress(tx: OrgTx, secretHash: string): Promise<AddressRow | null> {
  const rows = await tx.named('cowork.task_address_open')<AddressRow>`
    select ${ADDRESS(tx)} from cowork_task_starts s
      join cowork_tasks t on t.org_id = s.org_id and t.workspace_id = s.workspace_id and t.task_id = s.task_id and t.gone_at is null
      join workspaces w on w.id = s.workspace_id and w.org_id = s.org_id and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
      join organizations o on o.id = s.org_id and o.deleted_at is null
    where s.org_id = ${tx.orgId} and s.secret_hash = ${secretHash} and s.kind = 'address'`
  return addressRow(rows[0])
}

// ---- what came in ----

export interface MessageRow extends TaskKey {
  id: string
  number: number | null
  receivedAt: Date
  times: number
  lastCameAt: Date | null
  title: string | null
  content: string | null
  state: string
  reason: string | null
  detail: string | null
  inNameOf: string | null
  inNameOfName: string | null
  againOf: number | null
  projectSlug: string | null
  threadId: string | null
  sessionId: string | null
  nothingNew: boolean
  spentUsd: number | null
  /** AUT-2: the trigger that it came through, what that waits for, which of its filters matched, and its place among those of the task now. */
  startId: string | null
  event: string | null
  why: unknown
  triggerNumber: number | null
  /** AUT-4: what the check of the task said of it, and who decided then. */
  checkAnswer: string | null
  checkReason: string | null
  checkProblem: string | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
}

const MESSAGE = (tx: OrgTx) => tx.fragment`
  m.id, m.workspace_id as "workspaceId", m.task_id as "taskId", m.number, m.received_at as "receivedAt", m.times, m.last_came_at as "lastCameAt", m.title, m.state, m.reason, m.detail, m.in_name_of as "inNameOf",
  (select u.display_name from users u where u.id = m.in_name_of) as "inNameOfName", m.again_of as "againOf", m.thread_id as "threadId", m.session_id as "sessionId",
  (select t.project_slug from cowork_tasks t where t.org_id = m.org_id and t.workspace_id = m.workspace_id and t.task_id = m.task_id and (m.project_id is null or t.project_id = m.project_id)) as "projectSlug",
  m.nothing_new as "nothingNew", m.spent_usd::float8 as "spentUsd", m.start_id as "startId", m.event, m.why,
  m.check_answer as "checkAnswer", m.check_reason as "checkReason", m.check_problem as "checkProblem", m.decided_by as "decidedBy", m.decided_at as "decidedAt",
  case when m.decided_by is null then null else (select u.display_name from users u where u.id = m.decided_by) end as "decidedByName",
  case when m.start_id is null then null else (
    select x.place from (select s.id, (row_number() over (order by s.created_at, s.id))::int as place from cowork_task_starts s
      where s.org_id = m.org_id and s.workspace_id = m.workspace_id and s.task_id = m.task_id and s.kind = 'trigger') x where x.id = m.start_id) end as "triggerNumber"`
/** With its content; the lists only say that there is one. */
const WITH_CONTENT = (tx: OrgTx) => tx.fragment`${MESSAGE(tx)}, m.content`
const IN_LIST = (tx: OrgTx) => tx.fragment`${MESSAGE(tx)}, case when m.content is null then null else '' end as content`

/** What a later release wrote and this one does not know is left out. */
export const whyOf = (value: unknown): TaskTriggerCheck[] =>
  (Array.isArray(value) ? value : []).flatMap((one) => {
    const read = TaskTriggerCheck.safeParse(one)
    return read.success ? [read.data] : []
  }).slice(0, 12)

export function messageJson(m: MessageRow): TaskMessage {
  return {
    id: m.id,
    number: m.number,
    receivedAt: iso(m.receivedAt),
    times: m.times,
    lastCameAt: m.lastCameAt && iso(m.lastCameAt),
    title: m.title,
    trigger: m.event ? { id: m.startId, type: m.event, number: m.triggerNumber, why: whyOf(m.why) } : null,
    state: oneOf(TASK_MESSAGE_STATES, m.state, 'working'),
    reason: m.reason === null ? null : oneOf(TASK_MESSAGE_REASONS, m.reason, 'other'),
    detail: m.detail,
    nothingNew: m.nothingNew,
    run: m.threadId || m.sessionId ? { projectSlug: m.projectSlug, threadId: m.threadId, sessionId: m.sessionId } : null,
    spentUsd: m.spentUsd,
    // one that a person started again holds what the check said of the first one for its run only (`keepCheck`)
    check: m.checkAnswer === null || m.againOf !== null ? null : {
      answer: oneOf(TASK_CHECK_ANSWERS, m.checkAnswer, 'failed'),
      reason: m.checkReason,
      problem: TASK_CHECK_PROBLEMS.find((one) => one === m.checkProblem) ?? null,
      decidedBy: m.decidedBy === null ? null : { id: m.decidedBy, name: m.decidedByName ?? '' },
      decidedAt: m.decidedAt && iso(m.decidedAt),
    },
    againOf: m.againOf,
    againBy: m.againOf !== null && m.inNameOf ? { id: m.inNameOf, name: m.inNameOfName ?? '' } : null,
    hasContent: m.content !== null,
  }
}

/** AUT-2: which trigger of the task it came through and why; `subject`: what it is about, `chainDepth`: how many tasks and automations led to it. */
export interface FromTrigger {
  /** Null for an event that the workspace saw by itself (AUT-4, `task-checks/own-events.ts`). */
  startId: string | null
  event: string
  why: readonly TaskTriggerCheck[]
  subject: string | null
  chainDepth: number
}

export interface NewMessage {
  kind: 'address' | 'trigger' | 'event'
  /** Of the kinds `trigger` and `event`. */
  trigger?: FromTrigger
  title: string | null
  content: Content
  bytes: number
  /** SHA-256 of what stands in front of it and its id; null for one without an id. */
  keyHash: string | null
  inNameOf: string | null
  againOf?: number
}

const ofTrigger = (t: FromTrigger | undefined): Record<string, unknown> => (t ? { start_id: t.startId, event: t.event, why: t.why, subject: t.subject?.slice(0, 300) || null, chain_depth: Math.min(t.chainDepth, 100) } : {})

const hashOfMark = (mark: string): string => createHash('sha256').update(mark).digest('hex')
const markHash = (content: Content): string | null => ('mark' in content && content.mark ? hashOfMark(content.mark) : null)
/** An event of GitHub comes on both ways within this time. */
const BOTH_WAYS_MS = 7 * 24 * 3_600_000
/** Which of these events (`Content.mark`) the task has from the other way already: `kind` is the way on which they come now. */
export async function seenOtherwise(tx: OrgTx, { workspaceId, taskId }: TaskKey, marks: readonly string[], kind: 'trigger' | 'event', now: Date): Promise<Set<string>> {
  if (marks.length === 0) return new Set()
  const rows = await tx.named('cowork.task_marks')<{ hash: string }>`
    select mark_hash as hash from cowork_task_messages
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and received_at > ${new Date(now.getTime() - BOTH_WAYS_MS)} and kind = ${kind === 'event' ? 'trigger' : 'event'}
      and mark_hash = any(${textArray(marks.map(hashOfMark))}::text[])`
  const found = new Set(rows.map((r) => r.hash))
  return new Set(marks.filter((mark) => found.has(hashOfMark(mark))))
}

interface Known {
  keyHash: string
  id: string
  number: number
}
/** The messages of a task that these ids belong to (`NewMessage.keyHash`), by the hash. */
export async function knownKeys(tx: OrgTx, { workspaceId, taskId }: TaskKey, hashes: readonly string[]): Promise<Map<string, Known>> {
  if (hashes.length === 0) return new Map()
  // One look into the index of the hashes for each. Asked in one go, a plan that is made once for every task reads all messages that the task ever kept,
  // for each new one (LST-4). The numbers that tell PostgreSQL how many those are: migration 0832.
  const rows = await tx.named('cowork.task_messages_known')<Omit<Known, 'number'> & { number: number | null }>`
    select asked.hash as "keyHash", m.id, m.number from unnest(${textArray(hashes)}::text[]) as asked(hash)
      cross join lateral (
        select id, number from cowork_task_messages
        where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and key_hash = asked.hash and key_hash is not null limit 1) as m`
  return new Map(rows.flatMap((r) => (r.number === null ? [] : [[r.keyHash, { ...r, number: r.number }] as const])))
}

export type Taken = { result: 'taken'; id: string; number: number; repeated: boolean; skipped: boolean } | { result: 'too_many' }

/**
 * Puts messages of one task behind the ones that are there. The caller holds the task's row (`readTask` with `lock`), so they are counted one
 * after the other. An id that was here gives the number of then. `full`: a limit of the task skips them, so nobody has to look after them.
 * `isNew`: nobody looks after the workspace yet; `toCheck`: the check of the task is asked about some of them first (AUT-4); `planAfter` (start.ts) has both
 * looked after. `skipped`: how many the limit did.
 *
 * What a person started again needs no answer of the check. A script gives its answer in the workspace, so such a message waits for that as the others do.
 */
export async function addMessages(tx: OrgTx, key: TaskKey, messages: readonly NewMessage[], now: Date, full: Full | null = null): Promise<{ taken: Taken[]; isNew: boolean; toCheck: boolean; skipped: number }> {
  const { workspaceId, taskId } = key
  const known = await knownKeys(tx, key, messages.flatMap((m) => m.keyHash ?? []))
  // Two looks, because each state has an index of its own: asked for both at once the database reads every message that the task ever kept (LST-4)
  const here = tx.fragment`org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}`
  const [there] = await tx.named('cowork.task_messages_waiting')<{ n: number; bytes: number }>`
    select count(*)::int as n, coalesce(sum(bytes), 0)::float8 as bytes from (
      select bytes from cowork_task_messages where ${here} and state = 'waiting'
      union all select bytes from cowork_task_messages where ${here} and state = 'checking') as open`
  let { n, bytes } = there!
  const rows: Array<Record<string, unknown>> = []
  const out: Taken[] = []
  const again = new Map<string, number>()
  const [task] = await tx.named('cowork.task_number')<{ number: number; check: string | null }>`
    select t.last_number as number, (select c.kind from cowork_task_checks c where c.org_id = t.org_id and c.workspace_id = t.workspace_id and c.task_id = t.task_id) as "check"
    from cowork_tasks t where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.task_id = ${taskId}`
  let { number } = task!
  let waiting = 0
  let checking = 0
  /** How many the limit skips; what comes after them goes to the workspace, which switches the task off then. */
  let toSkip = full && !full.waits ? (full.skips ?? Infinity) : 0
  let skipped = 0
  for (const m of messages) {
    const same = m.keyHash === null ? undefined : known.get(m.keyHash)
    if (same) {
      again.set(same.id, (again.get(same.id) ?? 0) + 1)
      out.push({ result: 'taken', id: same.id, number: same.number, repeated: true, skipped: false })
      continue
    }
    const isSkipped = toSkip > 0
    if (!isSkipped && n >= TASK_START_LIMITS.waiting || !isSkipped && bytes + m.bytes > TASK_START_LIMITS.waitingBytes) {
      out.push({ result: 'too_many' })
      continue
    }
    const id = Bun.randomUUIDv7()
    const isChecked = !isSkipped && task!.check === 'sentence' && m.againOf === undefined
    number++
    if (isSkipped) {
      toSkip--
      skipped++
    } else {
      if (isChecked) checking++
      else waiting++
      n++
      bytes += m.bytes
    }
    rows.push({ id, number, kind: m.kind, key_hash: m.keyHash, title: m.title, content: JSON.stringify(m.content), bytes: m.bytes, in_name_of: m.inNameOf, again_of: m.againOf ?? null, mark_hash: m.againOf === undefined ? markHash(m.content) : null, ...ofTrigger(m.trigger), state: isSkipped ? 'skipped' : isChecked ? 'checking' : 'waiting', reason: isSkipped ? full!.reason : null })
    if (m.keyHash !== null) known.set(m.keyHash, { keyHash: m.keyHash, id, number })
    out.push({ result: 'taken', id, number, repeated: false, skipped: isSkipped })
  }
  let isNew = false
  if (rows.length > 0) {
    // the content goes as text of its own, because a JSON for the database could not hold every character that a message can
    await tx.named('cowork.task_messages_add')`
      insert into cowork_task_messages (id, org_id, workspace_id, task_id, kind, number, key_hash, received_at, title, content, bytes, state, reason, ended_at, in_name_of, again_of, start_id, event, why, subject, chain_depth, mark_hash)
      select n.id, ${tx.orgId}, ${workspaceId}, ${taskId}, n.kind, n.number, n.key_hash, ${now}, n.title, n.content, n.bytes, n.state, n.reason, case when n.state = 'skipped' then ${now}::timestamptz else null end, n.in_name_of, n.again_of,
        n.start_id, n.event, n.why, n.subject, coalesce(n.chain_depth, 0), n.mark_hash
      from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as n (id uuid, kind text, number int, key_hash text, title text, content text, bytes int, state text, reason text, in_name_of uuid, again_of int, start_id uuid, event text, why jsonb, subject text, chain_depth int, mark_hash text)`
    await tx.named('cowork.task_counted')`
      update cowork_tasks set last_number = ${number}, last_message_at = ${now} where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}`
    if (skipped > 0) {
      await countSkipped(tx, key, skipped, full!.by)
      await dropOldSkipped(tx, key)
    }
    if (waiting > 0) isNew = await wantsToStart(tx, workspaceId, now)
  }
  if (again.size > 0) {
    const came = uuidArray([...again.keys()])
    await lockMessages(tx, [...again.keys()])
    await tx.named('cowork.task_messages_again')`
      update cowork_task_messages m set times = m.times + n.times, last_came_at = ${now}
      from unnest(${came}::uuid[], ${textArray([...again.values()].map(String))}::int[]) as n (id, times)
      where m.org_id = ${tx.orgId} and m.id = any(${came}::uuid[]) and m.id = n.id`
  }
  return { taken: out, isNew, toCheck: checking > 0, skipped }
}

/**
 * Which ones first, then what is done with them by their ids, here and below. In one statement the table is joined with itself, and a plan that a connection made
 * while the table was empty compares each row with each other one: with some thousand messages one start took eleven seconds (LST-4).
 */
const ids = (rows: ReadonlyArray<{ id: string }>): string => `{${rows.map(({ id }) => id).join(',')}}`

/** Of the messages that a limit skipped only the latest stay in the list: a noisy sender fills no table. */
export async function dropOldSkipped(tx: OrgTx, { workspaceId, taskId }: TaskKey): Promise<void> {
  const old = await tx.named('cowork.task_messages_skipped_old')<{ id: string }>`
    select id from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state = 'skipped' and reason like 'limit%'
    order by received_at desc, id desc offset ${TASK_START_LIMITS.skipped} for update skip locked`
  if (old.length > 0) await tx.named('cowork.task_messages_skipped_drop')`delete from cowork_task_messages where org_id = ${tx.orgId} and id = any(${ids(old)}::uuid[])`
}

/** One that was not taken, for the list, with its reason; only the latest of them stay. */
export async function addRefused(tx: OrgTx, { workspaceId, taskId }: TaskKey, refused: { kind: 'address'; reason: TaskMessageReason; detail?: string; title?: string | null; bytes: number }, now: Date): Promise<void> {
  await tx.named('cowork.task_message_refused')`
    insert into cowork_task_messages (id, org_id, workspace_id, task_id, kind, received_at, title, bytes, state, reason, detail, ended_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${workspaceId}, ${taskId}, ${refused.kind}, ${now}, ${refused.title ?? null}, ${refused.bytes}, 'refused', ${refused.reason}, ${refused.detail?.slice(0, 300) ?? null}, ${now})`
  await dropOldRefused(tx, { workspaceId, taskId })
}

async function dropOldRefused(tx: OrgTx, { workspaceId, taskId }: TaskKey): Promise<void> {
  const old = await tx.named('cowork.task_messages_refused_old')<{ id: string }>`
    select id from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and number is null
    order by received_at desc, id desc offset ${TASK_START_LIMITS.refused}`
  if (old.length > 0) await tx.named('cowork.task_messages_refused_drop')`delete from cowork_task_messages where org_id = ${tx.orgId} and number is null and id = any(${ids(old)}::uuid[])`
}

/** The same thing within this time is one line of the list. */
const LOOP_LINE_MS = 3_600_000
/**
 * AUT-2: something that the guard against loops, or the missing right of whoever did it (AUT-3), keeps from starting the task, for the list: one line for each thing within an hour, with how often it
 * came. It has no number and no content, and only the latest of them stay, as those that were refused.
 */
export async function addHeldBack(tx: OrgTx, { workspaceId, taskId }: TaskKey, title: string | null, trigger: FromTrigger, reason: 'loop_guard' | 'no_write_access', now: Date): Promise<void> {
  const from = ofTrigger(trigger) as { start_id: string; event: string; subject: string | null; chain_depth: number }
  const again = await tx.named('cowork.task_message_looped_again')`
    update cowork_task_messages set times = times + 1, last_came_at = ${now} where org_id = ${tx.orgId} and id = (
      select id from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and subject = ${from.subject}
        and reason = ${reason} and received_at > ${new Date(now.getTime() - LOOP_LINE_MS)} order by received_at desc, id desc limit 1)`
  if (countOf(again) > 0) return
  await tx.named('cowork.task_message_looped')`
    insert into cowork_task_messages (id, org_id, workspace_id, task_id, kind, received_at, title, state, reason, ended_at, start_id, event, why, subject, chain_depth)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${workspaceId}, ${taskId}, 'trigger', ${now}, ${title}, 'skipped', ${reason}, ${now}, ${from.start_id}, ${from.event}, ${JSON.stringify(trigger.why)}::text::jsonb, ${from.subject}, ${from.chain_depth})`
  await dropOldRefused(tx, { workspaceId, taskId })
}

/** How often the same thing started the task since then, and whether it did at all (`runs` of the guard against loops). */
export async function startedBySubject(tx: OrgTx, { workspaceId, taskId }: TaskKey, subjects: readonly string[], since: Date): Promise<Map<string, number>> {
  const rows = await tx.named('cowork.task_subjects')<{ subject: string; n: number }>`
    select subject, count(*)::int as n from cowork_task_messages
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and subject = any(${textArray(subjects)}::text[]) and received_at > ${since} and number is not null and again_of is null
    group by subject`
  return new Map(rows.map((r) => [r.subject, r.n]))
}

/**
 * For a transaction that writes several messages: they are taken in one order, everywhere. New messages, the answer of a workspace and what it
 * tells of its runs write the same ones at the same moment, and would wait for each other for ever.
 */
export async function lockMessages(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 1) await tx.named('cowork.task_messages_lock')`select 1 from cowork_task_messages where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by id for update`
}

/** AUT-4: a run that a person starts again from a message gets what the check said of it, such as a severity that its script worked out. */
export async function keepCheck(tx: OrgTx, from: string, to: string): Promise<void> {
  await tx.named('cowork.task_message_check_kept')`
    update cowork_task_messages m set check_answer = o.check_answer, check_reason = o.check_reason, check_problem = o.check_problem, check_result = o.check_result
    from cowork_task_messages o where o.org_id = ${tx.orgId} and o.id = ${from} and o.check_answer is not null and m.org_id = o.org_id and m.id = ${to}`
}

/** Those that the check skipped, or a person whom it asked: they can be run all the same. */
const BY_CHECK = (tx: OrgTx) => tx.fragment`coalesce(reason in ('check_no', 'check_unsure', 'check_failed', 'person_no', 'questions_full'), false)`
/** Bytes of those of a task that are kept. */
const KEPT_BYTES = 8 * 1024 * 1024

/**
 * Only the latest messages of a task keep their content, those that wait, and of those that its check skipped the latest 200, so that they can be run anyway (for a week:
 * `cleanUpTaskMessages`). Waits for nobody: whoever writes a message at this moment comes here next, or the message after it does.
 */
export async function dropOldContents(tx: OrgTx, workspaceId: string, taskIds: readonly string[]): Promise<void> {
  const old = await tx.named('cowork.task_contents_old')<{ id: string }>`
    select id from (
      select id, state, by_check, row_number() over latest as place, sum(bytes) over latest as size
      from (select id, state, task_id, received_at, bytes, ${BY_CHECK(tx)} as by_check from cowork_task_messages
        where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = any(${textArray(taskIds)}::text[]) and content is not null) one
      window latest as (partition by task_id, by_check order by received_at desc, id desc)) m
    where state not in ('checking', 'asking', 'waiting')
      and (place > case when by_check then ${TASK_CHECK_LIMITS.kept} else ${TASK_START_LIMITS.contents} end or (by_check and size > ${KEPT_BYTES}))`
  if (old.length === 0) return
  await tx.named('cowork.task_contents_drop')`
    with free as (
      select id from cowork_task_messages where org_id = ${tx.orgId} and id = any(${ids(old)}::uuid[]) and state not in ('checking', 'asking', 'waiting')
      for update skip locked)
    update cowork_task_messages m set content = null from free where m.org_id = ${tx.orgId} and m.id = free.id`
}

export interface MessagePlace {
  at: Date
  id: string
}

export async function messagesOf(tx: OrgTx, { workspaceId, taskId }: TaskKey, o: { after?: MessagePlace | null; q?: string; state?: TaskMessageState; limit: number }): Promise<MessageRow[]> {
  const like = o.q ? `%${o.q.replace(/[\\%_]/g, '\\$&')}%` : null
  const number = o.q && /^#?\d{1,9}$/.test(o.q) ? Number(o.q.replace('#', '')) : null
  return await tx.named('cowork.task_messages')<MessageRow>`
    select ${IN_LIST(tx)} from cowork_task_messages m
    where m.org_id = ${tx.orgId} and m.workspace_id = ${workspaceId} and m.task_id = ${taskId}
      ${o.after ? tx.fragment`and (m.received_at, m.id) < (${o.after.at}, ${o.after.id}::uuid)` : tx.fragment``}
      ${o.state ? tx.fragment`and m.state = ${o.state}` : tx.fragment``}
      ${like ? tx.fragment`and (m.title ilike ${like} or m.detail ilike ${like} or m.check_reason ilike ${like} or m.number = ${number}::int)` : tx.fragment``}
    order by m.received_at desc, m.id desc limit ${o.limit}`
}

export async function readMessage(tx: OrgTx, { workspaceId, taskId }: TaskKey, id: string): Promise<MessageRow | null> {
  const rows = await tx.named('cowork.task_message')<MessageRow>`
    select ${WITH_CONTENT(tx)} from cowork_task_messages m where m.org_id = ${tx.orgId} and m.workspace_id = ${workspaceId} and m.task_id = ${taskId} and m.id = ${id}`
  return rows[0] ?? null
}

export async function contentsOf(tx: OrgTx, { workspaceId, taskId }: TaskKey): Promise<string[]> {
  const rows = await tx.named('cowork.task_contents')<{ content: string }>`
    select content from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and content is not null
    order by received_at desc, id desc limit ${TASK_START_LIMITS.contents}`
  return rows.map((r) => r.content)
}

// ---- those that wait ----

export interface QueueRow {
  reason: TaskWaitReason
  since: Date
  tries: number
  nextAt: Date | null
  heldUntil: Date | null
}

export async function waitingOf(tx: OrgTx, { workspaceId, taskId }: TaskKey): Promise<{ count: number; queue: QueueRow | null }> {
  const [row] = await tx.named('cowork.task_waiting')<{ count: number; reason: string | null; since: Date; tries: number; nextAt: Date | null; heldUntil: Date | null }>`
    select (select count(*)::int from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state = 'waiting') as count,
      q.reason, q.reason_since as since, q.tries, q.next_at as "nextAt", q.held_until as "heldUntil"
    from (select 1) one left join cowork_task_queues q on q.org_id = ${tx.orgId} and q.workspace_id = ${workspaceId}`
  const { count, reason, ...rest } = row!
  return { count, queue: reason === null ? null : { ...rest, reason: oneOf(TASK_WAIT_REASONS, reason, 'waking') } }
}

/** Says that a workspace has messages that wait. True: it had none, so nobody looks after it yet. */
export async function wantsToStart(tx: OrgTx, workspaceId: string, now: Date): Promise<boolean> {
  // the row is written in any case: whoever ends the queue at this moment waits for this transaction, and sees its messages then
  const [row] = await tx.named('cowork.task_queue_put')<{ isNew: boolean }>`
    insert into cowork_task_queues (org_id, workspace_id, reason, reason_since, next_at, created_at, updated_at) values (${tx.orgId}, ${workspaceId}, 'waking', ${now}, ${now}, ${now}, ${now})
    on conflict (org_id, workspace_id) do update set updated_at = excluded.updated_at
    returning (xmax = 0) as "isNew"`
  return row!.isNew
}

/** What it waited for may be over: a new address, a person who says so. */
export async function mayGoAtOnce(tx: OrgTx, workspaceId: string, now: Date): Promise<boolean> {
  const rows = await tx.named('cowork.task_queue_at_once')`
    update cowork_task_queues set next_at = ${now}, tries = 0, updated_at = ${now} where org_id = ${tx.orgId} and workspace_id = ${workspaceId}`
  return countOf(rows) > 0
}

/**
 * The workspace's runner is up: what waited for that goes now. True: a job is needed. Not what a person or the organisation has to change
 * first. While somebody works on it there is no second job; when their call came too early for this runner, they see in `next_at` that it is
 * up now, and try again at once.
 */
export async function runnerIsUp(tx: OrgTx, workspaceId: string, now: Date): Promise<boolean> {
  const [row] = await tx.named('cowork.task_queue_up')<{ isFree: boolean }>`
    update cowork_task_queues set next_at = ${now}, updated_at = ${now}
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and reason not in ('off', 'rights', 'owner_left')
    returning held_until is null or held_until <= ${now} as "isFree"`
  return row?.isFree === true
}

/** Runs that the workspace took and that nothing was heard of since `before`, the one that was heard of longest ago first. */
export async function openRuns(tx: OrgTx, workspaceId: string, before: Date, limit: number): Promise<RunnerTasksResponse['open']> {
  const rows = await tx.named('cowork.task_runs_open')<{ startId: string; taskId: string; projectId: string | null; threadId: string | null; sessionId: string | null }>`
    select id as "startId", task_id as "taskId", project_id as "projectId", thread_id as "threadId", session_id as "sessionId" from cowork_task_messages
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and taken_at is not null and ended_at is null and heard_at < ${before}
    order by heard_at limit ${limit}`
  return rows.map((r) => ({ startId: r.startId, taskId: r.taskId, ...(r.projectId ? { projectId: r.projectId } : {}), ...(r.threadId ? { threadId: r.threadId } : {}), ...(r.sessionId ? { sessionId: r.sessionId } : {}) }))
}
