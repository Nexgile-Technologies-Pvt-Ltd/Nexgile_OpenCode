/**
 * The rows of the threads that somebody starts from outside the app (DOR-1, migration 0601), and what is read of them. Only
 * service.ts, dispatcher.ts and sync.ts change them; a door asks service.ts.
 *
 * A change always goes through `saveThread` on a row that the caller has locked (`readThreadRow(…, { lock: true })`): it keeps the
 * time of each state, counts the version up when a caller can see a difference, and answers the row as it is then.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { Measurement } from '@nexgile/shared/security-scan/measure'
import type { WorkItemWaitReason } from '@nexgile/shared/threads/work-items'
import {
  isEndedCoworkThread,
  type CoworkThread,
  type CoworkThreadDoor,
  type CoworkThreadError,
  type CoworkThreadPermissionMode,
  type CoworkThreadPlanStep,
  type CoworkThreadPullRequest,
  type CoworkThreadQuestion,
  type CoworkThreadState,
  type CoworkThreadWorkspaceChoice,
  type IncidentReport,
} from '@nexgile/platform-client'
import type { InWorkspace } from '../../modules/runners/access.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

/** Starts the threads that wait for a place, as soon as there is one. */
export const ROOM_JOB = 'cowork_threads.room'

export interface ThreadRow {
  id: string
  orgId: string
  orgSlug: string
  workspaceId: string
  workspaceName: string
  /** It is deleted, or is being deleted. */
  workspaceGone: boolean
  repositoryId: string | null
  /** `owner/name`; null once the repository was removed. */
  repository: string | null
  actsFor: string | null
  actsForName: string | null
  door: CoworkThreadDoor
  doorKey: string
  isService: boolean
  tokenId: string | null
  fromName: string | null
  fromUrl: string | null
  title: string
  workspaceChoice: CoworkThreadWorkspaceChoice
  permissionMode: CoworkThreadPermissionMode
  openPullRequest: boolean
  baseBranch: string | null
  /** DOR-9: its commits go onto `baseBranch`, the branch of an open pull request, and not into one of its own. */
  ontoBase: boolean
  /** The newest of them that the branch has at the code host. */
  landedCommit: string | null
  sources: string[] | null
  budgetUsd: number
  spentUsd: number
  /** False: its model has no price. */
  costKnown: boolean
  /** 1: it was started from outside. 2: from inside one of those, and so on (DOR-3). */
  level: number
  state: CoworkThreadState
  stateAt: Date
  waitsFor: 'active_runs' | 'workspace' | 'threads' | null
  pause: WorkItemWaitReason | null
  question: CoworkThreadQuestion | null
  report: string | null
  /** The agent's plan; only of a thread whose door shows it (`PLAN_DOORS`). */
  plan: CoworkThreadPlanStep[] | null
  /** AUT-6: it began because of an alarm. */
  alarmRules: AlarmRules | null
  /** AUT-6: what it found out about its alarm. */
  incident: IncidentReport | null
  /** SCN-5: the numbers of its repair so far, the oldest first. Null: nobody asked it for any. */
  measured: Measurement[] | null
  errorCode: CoworkThreadError | null
  errorMessage: string | null
  runnerProjectId: string | null
  runnerProjectSlug: string | null
  runnerThreadId: string | null
  branch: string | null
  pullRequest: CoworkThreadPullRequest | null
  stoppedBy: string | null
  stoppedByName: string | null
  stopAskedAt: Date | null
  workJob: string | null
  workJobAt: Date | null
  isFollowed: boolean
  /** It ended without a change, or its runner has put it away: nothing of it is left to look at, so no pull request comes any more. */
  isSettled: boolean
  version: number
  lastEventAt: Date | null
  heardAt: Date | null
  createdAt: Date
  startedAt: Date | null
  endedAt: Date | null
  updatedAt: Date
}

/** What a thread that began because of an alarm (AUT-6) may use besides its sources, and nothing more. */
export interface AlarmRules {
  /** It only looks, and says what it found out with `report_incident`. */
  looks: boolean
  /** The names of the secrets that its commands get. */
  secrets: string[]
  /** Commands that only read, which it may run besides those that every such thread may. */
  readCommands: string[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: string): boolean => UUID.test(s)
export const hasEnded = (row: Pick<ThreadRow, 'state'>): boolean => isEndedCoworkThread(row.state)

const COLUMNS = (tx: OrgTx) => tx.fragment`
  t.id, t.org_id as "orgId", o.slug as "orgSlug", t.workspace_id as "workspaceId", ws.name as "workspaceName",
  (ws.state in ('deleted', 'deleting') or ws.desired_state = 'deleted') as "workspaceGone",
  t.repository_id as "repositoryId", case when g.removed_at is null then g.full_name end as repository,
  t.acts_for as "actsFor", u.display_name as "actsForName", t.door, t.door_key as "doorKey", t.is_service as "isService", t.token_id as "tokenId",
  t.from_name as "fromName", t.from_url as "fromUrl", t.title, t.workspace_choice as "workspaceChoice", t.permission_mode as "permissionMode",
  t.open_pull_request as "openPullRequest", t.base_branch as "baseBranch", t.onto_base as "ontoBase", t.landed_commit as "landedCommit", t.sources, t.budget_usd::float8 as "budgetUsd", t.spent_usd::float8 as "spentUsd", not t.without_price as "costKnown", t.level,
  t.state, t.state_at as "stateAt", t.waits_for as "waitsFor", t.pause, t.question, t.report, t.plan, t.alarm_rules as "alarmRules", t.incident_report as incident, t.measured, t.error_code as "errorCode", t.error_message as "errorMessage",
  t.runner_project_id as "runnerProjectId", t.runner_project_slug as "runnerProjectSlug", t.runner_thread_id as "runnerThreadId", t.branch,
  case when t.pr_url is null then null else json_build_object('url', t.pr_url, 'number', t.pr_number, 'state', coalesce(t.pr_state, 'open'), 'checks', coalesce(t.pr_checks, 'none')) end as "pullRequest",
  t.stopped_by as "stoppedBy", su.display_name as "stoppedByName", t.stop_asked_at as "stopAskedAt", t.work_job as "workJob", t.work_job_at as "workJobAt",
  t.is_followed as "isFollowed", t.is_settled as "isSettled", t.version, t.last_event_at as "lastEventAt", t.heard_at as "heardAt", t.created_at as "createdAt", t.started_at as "startedAt", t.ended_at as "endedAt", t.updated_at as "updatedAt"`

const FROM = (tx: OrgTx) => tx.fragment`
  cowork_threads t
  join organizations o on o.id = t.org_id
  join workspaces ws on ws.id = t.workspace_id and ws.org_id = t.org_id
  left join repositories g on g.id = t.repository_id and g.org_id = t.org_id
  left join users u on u.id = t.acts_for
  left join users su on su.id = t.stopped_by`

/** The thread, or null; `lock` takes its row until the transaction ends. */
export async function readThreadRow(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ThreadRow | null> {
  if (!isUuid(id)) return null
  if (opts.lock) {
    const locked = await tx.named('cowork.threads.lock')<{ id: string }>`select id from cowork_threads where id = ${id} and org_id = ${tx.orgId} for update`
    if (!locked[0]) return null
  }
  const rows = await tx.named('cowork.threads.get')<ThreadRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where t.id = ${id} and t.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

/** The thread that this key of a door started; the caller holds `lockKey`, so nobody starts one meanwhile. */
export async function threadOfKey(tx: OrgTx, door: string, key: string): Promise<ThreadRow | null> {
  const rows = await tx.named('cowork.threads.of_key')<ThreadRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where t.org_id = ${tx.orgId} and t.door = ${door} and t.door_key = ${key}`
  return rows[0] ?? null
}

/** Two calls with the same key go one after the other. */
export async function lockKey(tx: OrgTx, door: string, key: string): Promise<void> {
  await tx.named('cowork.threads.key_lock')`select pg_advisory_xact_lock(hashtextextended(${`cowork-thread:${tx.orgId}:${door}:${key}`}, 0))`
}

/** What its person had not pushed (CLI-2): a patch, as `git diff --binary` writes it, on a commit that the host has. */
export interface SentChanges {
  baseCommit: string
  patch: Uint8Array
}

export interface NewThread extends Pick<ThreadRow, 'id' | 'workspaceId' | 'repositoryId' | 'door' | 'doorKey' | 'isService' | 'tokenId' | 'fromName' | 'fromUrl' | 'title' | 'workspaceChoice' | 'permissionMode' | 'openPullRequest' | 'baseBranch' | 'ontoBase' | 'budgetUsd' | 'waitsFor'> {
  actsFor: string
  task: string
  context: ReadonlyArray<{ title: string; text: string }>
  changes: SentChanges | null
  /** A Postgres array literal. */
  sources: string | null
  level: number
  /** The thread that started it, when one did. */
  startedIn: string | null
  alarmRules: AlarmRules | null
  /** An empty list: it is asked for the numbers of its repair. */
  measured: [] | null
}

export async function insertThread(tx: OrgTx, t: NewThread, at: Date): Promise<ThreadRow> {
  await tx.named('cowork.threads.insert')`
    insert into cowork_threads (id, org_id, workspace_id, repository_id, acts_for, door, door_key, is_service, token_id, from_name, from_url, title, task, context,
                                workspace_choice, permission_mode, open_pull_request, base_branch, onto_base, sources, budget_usd, level, started_in, alarm_rules, measured, changes_base, changes_patch, state, state_at, waits_for, created_at, updated_at)
    values (${t.id}, ${tx.orgId}, ${t.workspaceId}, ${t.repositoryId}, ${t.actsFor}, ${t.door}, ${t.doorKey}, ${t.isService}, ${t.tokenId}, ${t.fromName}, ${t.fromUrl}, ${t.title}, ${t.task},
            ${t.context.length > 0 ? t.context : null}::jsonb, ${t.workspaceChoice}, ${t.permissionMode}, ${t.openPullRequest}, ${t.baseBranch}, ${t.ontoBase}, ${t.sources}::text[], ${t.budgetUsd}, ${t.level}, ${t.startedIn}, ${t.alarmRules}::jsonb, ${t.measured}::jsonb, ${t.changes?.baseCommit ?? null}, ${t.changes ? Buffer.from(t.changes.patch) : null}, 'queued', ${at}, ${t.waitsFor}, ${at}, ${at})`
  await tx.named('cowork.threads.first_state')`insert into cowork_thread_changes (org_id, thread_id, n, state, at) values (${tx.orgId}, ${t.id}, 1, 'queued', ${at})`
  const row = await readThreadRow(tx, t.id)
  if (!row) throw new Error('cowork_threads: the insert returned no row')
  return row
}

/** What a change may touch. */
export type ThreadPatch = Partial<
  Pick<
    ThreadRow,
    | 'state' | 'waitsFor' | 'pause' | 'question' | 'report' | 'plan' | 'incident' | 'measured' | 'errorCode' | 'errorMessage' | 'runnerProjectId' | 'runnerProjectSlug' | 'runnerThreadId' | 'branch' | 'landedCommit' | 'pullRequest'
    | 'budgetUsd' | 'spentUsd' | 'costKnown' | 'stoppedBy' | 'stopAskedAt' | 'workJob' | 'workJobAt' | 'isFollowed' | 'isSettled' | 'lastEventAt' | 'heardAt' | 'startedAt'
  >
>

/**
 * What a caller sees of a row: two rows with the same words need no new version. What it spent is no change of its own: while a thread works,
 * that grows every few seconds, and nobody who waits for a change wants to hear of it. The question and the pull request are compared by their
 * parts: the database gives the names in them back in another order.
 */
const seen = (r: ThreadRow): string =>
  JSON.stringify([
    r.state, r.waitsFor, r.pause, r.question && [r.question.needs, r.question.text, r.question.choices], r.report, r.plan?.map(({ text, state }) => [text, state]), ...(r.incident ? [digestOf(r.incident)] : []), ...(r.measured?.length ? [measuredMark(r.measured)] : []), r.errorCode, r.errorMessage, r.branch, r.landedCommit,
    r.pullRequest && [r.pullRequest.url, r.pullRequest.number, r.pullRequest.state, r.pullRequest.checks], r.budgetUsd, r.stoppedBy, r.runnerThreadId, r.startedAt,
  ])

/** The same for the same numbers. */
export const measuredMark = (measured: readonly Measurement[]): string => JSON.stringify(measured.map((one) => [one.finding, one.moment, one.way, one.value, one.unit, one.of, one.by, one.passed, one.missing, one.at]))

/** The same for the same report, in whatever order the names of its parts come back. */
export const digestOf = (report: IncidentReport): string =>
  createHash('sha256').update(JSON.stringify(report, (_name, part: unknown) => (part && typeof part === 'object' && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1))) : part))).digest('hex')

/** The change of a locked row. `state` with the same value again keeps its time. */
export async function saveThread(tx: OrgTx, before: ThreadRow, patch: ThreadPatch, at: Date): Promise<ThreadRow> {
  const next = { ...before, ...patch }
  const moved = next.state !== before.state
  const ended = isEndedCoworkThread(next.state)
  const version = moved || seen(next) !== seen(before) ? before.version + 1 : before.version
  await tx.named('cowork.threads.save')`
    update cowork_threads set
      state = ${next.state}, state_at = ${moved ? at : before.stateAt}, ended_at = ${ended ? (moved || !before.endedAt ? at : before.endedAt) : null},
      waits_for = ${next.waitsFor}, pause = ${next.pause}, question = ${next.question}::jsonb, report = ${next.report}, plan = ${next.plan}::jsonb, incident_report = ${next.incident}::jsonb, measured = ${next.measured}::jsonb, error_code = ${next.errorCode}, error_message = ${next.errorMessage},
      runner_project_id = ${next.runnerProjectId}, runner_project_slug = ${next.runnerProjectSlug}, runner_thread_id = ${next.runnerThreadId}, branch = ${next.branch}, landed_commit = ${next.landedCommit},
      pr_url = ${next.pullRequest?.url ?? null}, pr_number = ${next.pullRequest?.number ?? null}, pr_state = ${next.pullRequest?.state ?? null}, pr_checks = ${next.pullRequest?.checks ?? null},
      budget_usd = ${next.budgetUsd}, spent_usd = ${next.spentUsd}, without_price = ${!next.costKnown}, stopped_by = ${next.stoppedBy}, stop_asked_at = ${next.stopAskedAt}, work_job = ${next.workJob}, work_job_at = ${next.workJobAt},
      is_followed = ${next.isFollowed}, is_settled = ${next.isSettled}, last_event_at = ${next.lastEventAt}, heard_at = ${next.heardAt}, started_at = ${next.startedAt}, version = ${version}, updated_at = ${at}
    where id = ${before.id} and org_id = ${tx.orgId}`
  if (moved) {
    await tx.named('cowork.threads.next_state')`
      insert into cowork_thread_changes (org_id, thread_id, n, state, error_code, at)
      select ${tx.orgId}, ${before.id}, coalesce(max(n), 0) + 1, ${next.state}, ${ended ? next.errorCode : null}, ${at} from cowork_thread_changes where org_id = ${tx.orgId} and thread_id = ${before.id}`
  }
  const row = await readThreadRow(tx, before.id)
  if (!row) throw new Error('cowork_threads: the changed thread is gone')
  return row
}

export interface ThreadStateChange {
  state: CoworkThreadState
  errorCode: CoworkThreadError | null
  at: Date
}

/** Each state it was in, the first one first. */
export async function statesOf(tx: OrgTx, threadId: string): Promise<ThreadStateChange[]> {
  return tx.named('cowork.threads.states')<ThreadStateChange>`
    select state, error_code as "errorCode", at from cowork_thread_changes where org_id = ${tx.orgId} and thread_id = ${threadId} order by n limit 1000`
}

// ── what came from outside, until the runner has it ─────────────────────────

/** The task, the text and the changes that came along; null once the runner has them. */
export async function readTask(tx: OrgTx, threadId: string): Promise<Pick<NewThread, 'task' | 'context' | 'changes'> | null> {
  const [row] = await tx.named('cowork.threads.task')<{ task: string | null; context: Array<{ title: string; text: string }> | null; base: string | null; patch: Uint8Array | null }>`
    select task, context, changes_base as base, changes_patch as patch from cowork_threads where org_id = ${tx.orgId} and id = ${threadId}`
  return row?.task ? { task: row.task, context: row.context ?? [], changes: row.base && row.patch ? { baseCommit: row.base, patch: row.patch } : null } : null
}

/** The runner has it, or nobody will want it: the words and the files that came with the start are forgotten here. */
export async function forgetTask(tx: OrgTx, threadId: string): Promise<void> {
  await tx.named('cowork.threads.forget_task')`update cowork_threads set task = null, context = null, changes_base = null, changes_patch = null where org_id = ${tx.orgId} and id = ${threadId} and task is not null`
  await tx.named('cowork.threads.forget_files')`delete from cowork_thread_files where org_id = ${tx.orgId} and thread_id = ${threadId} and message_id is null`
}

export interface ThreadFile {
  name: string
  mediaType: string
  bytes: Uint8Array
}

export async function insertFiles(tx: OrgTx, threadId: string, messageId: string | null, files: readonly ThreadFile[], at: Date): Promise<void> {
  for (const [n, file] of files.entries()) {
    await tx.named('cowork.threads.insert_file')`
      insert into cowork_thread_files (id, org_id, thread_id, message_id, n, name, media_type, bytes, created_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${threadId}, ${messageId}, ${n}, ${file.name}, ${file.mediaType}, ${Buffer.from(file.bytes)}, ${at})`
  }
}

export async function readFiles(tx: OrgTx, threadId: string, messageId: string | null): Promise<ThreadFile[]> {
  return tx.named('cowork.threads.files')<ThreadFile>`
    select name, media_type as "mediaType", bytes from cowork_thread_files
    where org_id = ${tx.orgId} and thread_id = ${threadId} and message_id is not distinct from ${messageId}::uuid order by n`
}

// ── messages ────────────────────────────────────────────────────────────────

export interface MessageRow {
  id: string
  threadId: string
  n: number
  door: CoworkThreadDoor
  sentBy: string | null
  sentByName: string | null
  isService: boolean
  tokenId: string | null
  fromName: string | null
  /** Null once the thread has it. */
  text: string | null
  state: 'waiting' | 'taken' | 'refused'
  how: string | null
  errorCode: CoworkThreadError | null
  createdAt: Date
  takenAt: Date | null
}

const MESSAGE = (tx: OrgTx) => tx.fragment`
  m.id, m.thread_id as "threadId", m.n, m.door, m.sent_by as "sentBy", u.display_name as "sentByName", m.is_service as "isService", m.token_id as "tokenId", m.from_name as "fromName", m.text, m.state, m.how,
  m.error_code as "errorCode", m.created_at as "createdAt", m.taken_at as "takenAt"`

export async function messageOfKey(tx: OrgTx, threadId: string, door: string, key: string): Promise<MessageRow | null> {
  const rows = await tx.named('cowork.threads.message_of_key')<MessageRow>`
    select ${MESSAGE(tx)} from cowork_thread_messages m left join users u on u.id = m.sent_by where m.org_id = ${tx.orgId} and m.thread_id = ${threadId} and m.door = ${door} and m.door_key = ${key}`
  return rows[0] ?? null
}

/** A token is revoked because somebody else may have it, so nothing begins any more that it asked for. One that came to its end was nobody else's. */
export async function isTokenRevoked(tx: OrgTx, tokenId: string | null): Promise<boolean> {
  if (!tokenId) return false
  const [token] = await tx.named('cowork.threads.token_revoked')<{ isRevoked: boolean }>`select revoked_at is not null as "isRevoked" from api_tokens where org_id = ${tx.orgId} and id = ${tokenId}`
  return token?.isRevoked === true
}

/** The messages that the thread does not have yet, the first one first. */
export async function waitingMessages(tx: OrgTx, threadId: string): Promise<MessageRow[]> {
  return tx.named('cowork.threads.waiting_messages')<MessageRow>`
    select ${MESSAGE(tx)} from cowork_thread_messages m left join users u on u.id = m.sent_by where m.org_id = ${tx.orgId} and m.thread_id = ${threadId} and m.state = 'waiting' order by m.n`
}

/** The caller holds the thread's row, so the numbers follow each other. */
export async function insertMessage(tx: OrgTx, m: { id: string; threadId: string; door: CoworkThreadDoor; key: string; sentBy: string; isService: boolean; tokenId: string | null; fromName: string | null; text: string }, at: Date): Promise<MessageRow> {
  await tx.named('cowork.threads.insert_message')`
    insert into cowork_thread_messages (id, org_id, thread_id, n, door, door_key, sent_by, is_service, token_id, from_name, text, created_at)
    select ${m.id}, ${tx.orgId}, ${m.threadId}, coalesce(max(n), 0) + 1, ${m.door}, ${m.key}, ${m.sentBy}, ${m.isService}, ${m.tokenId}, ${m.fromName}, ${m.text}, ${at}
    from cowork_thread_messages where org_id = ${tx.orgId} and thread_id = ${m.threadId}`
  const row = await messageOfKey(tx, m.threadId, m.door, m.key)
  if (!row) throw new Error('cowork_thread_messages: the insert returned no row')
  return row
}

/** What became of a message; its words and files are forgotten here. */
export async function settleMessage(tx: OrgTx, id: string, out: { state: 'taken'; how: string } | { state: 'refused'; errorCode: CoworkThreadError }, at: Date): Promise<void> {
  await tx.named('cowork.threads.settle_message')`
    update cowork_thread_messages set state = ${out.state}, how = ${out.state === 'taken' ? out.how : null}, error_code = ${out.state === 'refused' ? out.errorCode : null}, taken_at = ${at}, text = null
    where org_id = ${tx.orgId} and id = ${id} and state = 'waiting'`
  await tx.named('cowork.threads.message_files_gone')`delete from cowork_thread_files where org_id = ${tx.orgId} and message_id = ${id}`
}

// ── lists ───────────────────────────────────────────────────────────────────

export interface ThreadFilter {
  states?: readonly CoworkThreadState[]
  doors?: readonly CoworkThreadDoor[]
  workspaceId?: string
  /** Only those that work for this person. */
  actsFor?: string
  tokenId?: string
  /** What it is in its workspace: the `thread` of the address of its page. */
  runnerThreadId?: string
  /** Its title has every one of these words. */
  titleWords?: string
  /** The first and the last id that are meant. */
  ids?: readonly [string, string]
  createdAfter?: Date
  createdBefore?: Date
  /** Those that changed at this time or later. */
  changedSince?: Date
  /** The last one of the page before. */
  after?: { createdAt: Date; id: string }
  limit: number
}

const list = (values: readonly string[] | undefined): string | null => (values ? `{${values.join(',')}}` : null)

/** The threads in the workspaces that `userId` may open now, the newest first; `only`: of these workspaces. */
export async function listThreadRows(tx: OrgTx, userId: string, f: ThreadFilter, only: readonly string[] | null): Promise<ThreadRow[]> {
  return tx.named('cowork.threads.list')<ThreadRow>`
    select ${COLUMNS(tx)} from ${FROM(tx)}
      join workspace_access a on a.workspace_id = t.workspace_id and a.org_id = t.org_id and a.user_id = ${userId}
      join memberships m on m.org_id = t.org_id and m.user_id = ${userId}
    where t.org_id = ${tx.orgId} and ws.kind = 'interactive' and ws.state not in ('deleted', 'deleting') and ws.desired_state <> 'deleted'
      and (${list(f.states)}::text[] is null or t.state = any(${list(f.states)}::text[]))
      and (${list(f.doors)}::text[] is null or t.door = any(${list(f.doors)}::text[]))
      and (${f.workspaceId ?? null}::uuid is null or t.workspace_id = ${f.workspaceId ?? null}::uuid)
      and (${only ? list(only) : null}::uuid[] is null or t.workspace_id = any(${only ? list(only) : null}::uuid[]))
      and (${f.actsFor ?? null}::uuid is null or t.acts_for = ${f.actsFor ?? null}::uuid)
      and (${f.tokenId ?? null}::uuid is null or t.token_id = ${f.tokenId ?? null}::uuid)
      and (${f.runnerThreadId ?? null}::text is null or t.runner_thread_id = ${f.runnerThreadId ?? null})
      and ${holdsWords(tx, tx.fragment`t.title`, f.titleWords)}
      and (${f.ids?.[0] ?? null}::uuid is null or t.id between ${f.ids?.[0] ?? null}::uuid and ${f.ids?.[1] ?? null}::uuid)
      and (${f.createdAfter ?? null}::timestamptz is null or t.created_at > ${f.createdAfter ?? null}::timestamptz)
      and (${f.createdBefore ?? null}::timestamptz is null or t.created_at < ${f.createdBefore ?? null}::timestamptz)
      and (${f.changedSince ?? null}::timestamptz is null or t.updated_at >= ${f.changedSince ?? null}::timestamptz)
      and (${f.after?.createdAt ?? null}::timestamptz is null or (t.created_at, t.id) < (${f.after?.createdAt ?? null}::timestamptz, ${f.after?.id ?? null}::uuid))
    order by t.created_at desc, t.id desc limit ${f.limit}`
}

/** When a token started its threads in the time after `since`, the newest first. */
export async function startsOfToken(tx: OrgTx, tokenId: string, since: Date, limit: number): Promise<Date[]> {
  const rows = await tx.named('cowork.threads.starts_of_token')<{ at: Date }>`
    select created_at as at from cowork_threads where org_id = ${tx.orgId} and token_id = ${tokenId} and created_at > ${since} order by created_at desc limit ${limit}`
  return rows.map((r) => new Date(r.at))
}

/** The threads that wait for a place, the oldest first. */
export async function heldThreads(tx: OrgTx, limit: number): Promise<string[]> {
  const rows = await tx.named('cowork.threads.held')<{ id: string }>`
    select id from cowork_threads where org_id = ${tx.orgId} and state = 'queued' and waits_for = 'active_runs' order by state_at, id limit ${limit}`
  return rows.map((r) => r.id)
}

export async function heldThreadCount(tx: OrgTx): Promise<number> {
  const rows = await tx.named('cowork.threads.held_count')<{ n: number }>`select count(*)::int as n from cowork_threads where org_id = ${tx.orgId} and state = 'queued' and waits_for = 'active_runs'`
  return rows[0]!.n
}

/** The threads of a person in a workspace that have not ended. */
export async function openThreadsOf(tx: OrgTx, userId: string, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('cowork.threads.open_of')<{ id: string }>`
    select id from cowork_threads where org_id = ${tx.orgId} and acts_for = ${userId} and workspace_id = ${workspaceId}
      and state in ('queued', 'starting', 'working', 'needs_you') order by id`
  return rows.map((r) => r.id)
}

/** The workspaces with threads of these people that go on, or whose news they still get. */
export async function followedOf(tx: OrgTx, userIds: readonly string[]): Promise<Array<{ userId: string; workspaceId: string }>> {
  return tx.named('cowork.threads.followed_of')<{ userId: string; workspaceId: string }>`
    select distinct acts_for::text as "userId", workspace_id::text as "workspaceId" from cowork_threads
    where org_id = ${tx.orgId} and acts_for = any(${uuidArray(userIds)}::uuid[]) and workspace_id is not null and (is_followed or state in ('queued', 'starting', 'working', 'needs_you')) order by 1, 2`
}

/** Of these, whoever has such threads in that workspace. */
export async function followedAt(tx: OrgTx, those: readonly InWorkspace[]): Promise<InWorkspace[]> {
  if (those.length === 0) return []
  return tx.named('cowork.threads.followed_at')<InWorkspace>`
    select distinct t.acts_for::text as "userId", t.workspace_id::text as "workspaceId"
    from unnest(${uuidArray(those.map((o) => o.workspaceId))}::uuid[], ${uuidArray(those.map((o) => o.userId))}::uuid[]) l(workspace_id, user_id)
      join cowork_threads t on t.org_id = ${tx.orgId} and t.workspace_id = l.workspace_id and t.acts_for = l.user_id
    where t.is_followed or t.state in ('queued', 'starting', 'working', 'needs_you') order by 1, 2`
}

/** The threads in a workspace that have not ended. */
export async function openThreadsIn(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('cowork.threads.open_in')<{ id: string }>`
    select id from cowork_threads where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and state in ('queued', 'starting', 'working', 'needs_you') order by id`
  return rows.map((r) => r.id)
}

/** The threads in a workspace that wait until its owner trusts `repository`. */
export async function threadsWaitingForTrust(tx: OrgTx, workspaceId: string, repository: string): Promise<string[]> {
  const rows = await tx.named('cowork.threads.waiting_for_trust')<{ id: string }>`
    select t.id from cowork_threads t join repositories g on g.id = t.repository_id and g.org_id = t.org_id
    where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.state = 'needs_you' and t.question->>'needs' = 'trust'
      and lower(g.full_name) = lower(${repository}) order by t.created_at, t.id`
  return rows.map((r) => r.id)
}

/** Whether the runner of a workspace told in the last `ms` that its owner trusted `repository`. */
export async function wasTrusted(tx: OrgTx, workspaceId: string, repository: string, ms: number): Promise<boolean> {
  const rows = await tx.named('cowork.threads.was_trusted')<{ is: boolean }>`
    select exists (select 1 from runner_events where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and type = 'repository.trusted'
      and received_at >= now() - make_interval(secs => ${ms / 1000}) and lower(payload->>'repository') = lower(${repository})) as "is"`
  return rows[0]!.is
}

/** What goes on in the threads of a person that ended is not theirs any more. */
export async function leaveEnded(tx: OrgTx, userId: string, workspaceId: string): Promise<void> {
  await tx.named('cowork.threads.leave_ended')`
    update cowork_threads set is_followed = false where org_id = ${tx.orgId} and acts_for = ${userId} and workspace_id = ${workspaceId}
      and state in ('finished', 'failed', 'stopped') and is_followed`
}

// ── what a caller gets ──────────────────────────────────────────────────────

const iso = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null)

export const waitsForTrust = (row: Pick<ThreadRow, 'state' | 'question'>): boolean => row.state === 'needs_you' && row.question?.needs === 'trust'

/** The page of the thread in the app, null until it is there; of one that waits for trust, its workspace, whose owner gives it there. */
export function linkOf(row: Pick<ThreadRow, 'orgSlug' | 'workspaceId' | 'runnerProjectSlug' | 'runnerThreadId' | 'state'>, publicUrl: string): string | null {
  const enc = encodeURIComponent
  const workspace = `${publicUrl.replace(/\/+$/, '')}/o/${enc(row.orgSlug)}/agents/w/${enc(row.workspaceId)}`
  if (row.runnerProjectSlug && row.runnerThreadId) return `${workspace}?route=${enc(`projects/project/${row.runnerProjectSlug}`)}&thread=${enc(row.runnerThreadId)}`
  return row.state === 'needs_you' ? workspace : null
}

export function threadJson(row: ThreadRow, publicUrl: string): CoworkThread {
  return {
    id: row.id,
    title: row.title,
    state: row.state,
    since: iso(row.stateAt)!,
    version: row.version,
    door: row.door,
    from: row.fromName,
    fromUrl: row.fromUrl,
    person: row.actsFor ? { userId: row.actsFor, name: row.actsForName } : null,
    service: row.isService,
    workspace: { id: row.workspaceId, name: row.workspaceName, choice: row.workspaceChoice },
    repository: row.repository,
    link: linkOf(row, publicUrl),
    waitsFor: row.state === 'queued' ? row.waitsFor : null,
    pause: row.state === 'working' ? row.pause : null,
    question: row.state === 'needs_you' ? row.question : null,
    report: row.report,
    error: row.errorCode && hasEnded(row) ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
    stoppedBy: row.stoppedBy ? { userId: row.stoppedBy, name: row.stoppedByName } : null,
    permissionMode: row.permissionMode,
    openPullRequest: row.openPullRequest,
    baseBranch: row.baseBranch,
    branch: row.branch,
    pullRequest: row.pullRequest,
    budgetUsd: row.budgetUsd,
    costUsd: row.spentUsd,
    costKnown: row.costKnown,
    createdAt: iso(row.createdAt)!,
    startedAt: iso(row.startedAt),
    endedAt: iso(row.endedAt),
    updatedAt: iso(row.updatedAt)!,
  }
}
