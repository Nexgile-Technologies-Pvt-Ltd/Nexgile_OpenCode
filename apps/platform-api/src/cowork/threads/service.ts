/**
 * One way to start work in Cowork from outside the app, for every door (DOR-1, docs/cloud/threads-from-outside.md): the public API,
 * other AI tools, chat programs, comments on pull requests and the terminal program all call these functions, so the rights, the
 * limits, the states and the record exist once.
 *
 * - `startThread(caller, input)` starts a thread for a person, in a workspace of theirs (choose.ts), under the limits of the
 *   organisation that cloud runs have too (handoff/limits.ts). The same key of a door again answers the first thread.
 * - `sendMessage(caller, threadId, input)` gives it a message: an answer to its question, or more work, also after it ended.
 * - `stopThread`, `readThread`, `listThreads`, `threadStates`.
 * - `onThreadChange(name, listener)` tells a door of each change, in the transaction of the change: a listener only writes rows or
 *   enqueues a job, so that nothing is told twice or forgotten.
 *
 * What holds for all of them:
 * - A call counts as the person: they need to be an owner or an editor of the workspace at that moment, for reading at least a
 *   viewer. Whoever has no place in the workspace hears 404, as for a thread that never was.
 * - `cloud.start_outside` is off by default. Off, nothing starts and no message is taken; threads that work go on, and can be read
 *   and stopped.
 * - Nothing here approves, merges or raises a limit. A message answers a question of the thread; what a person has to approve
 *   stays in the app.
 * - A thread that finds no place among the threads and runs of the organisation waits (`queued`, `active_runs`). One that would go
 *   over the budget of the day is refused with 402.
 *
 * The runner is reached by the jobs of dispatcher.ts and tells its changes to sync.ts. Of two locks, the organisation's
 * (`lockOrgHandoff`) comes before the row of a thread.
 *
 * Logs, metrics and audit rows carry ids, doors, states, codes and amounts: never a task, a message, a report or a title.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { BranchName, COWORK_THREAD_API_LIMITS as APIS, COWORK_THREAD_DOORS, COWORK_THREAD_LIMITS as L, COWORK_THREAD_PERMISSION_MODES, type CoworkThread, type CoworkThreadDoor, type CoworkThreadError, type CoworkThreadPermissionMode, type CoworkThreadState, mayThere } from '@nexgile/platform-client'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import { outsideThreadTitle } from '@nexgile/shared/threads/outside'
import { mustNotBeHalted } from '../../authz/halted.ts'
import { handoffConfigOf } from '../../agent-limits/limits.ts'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { HandoffConfig } from '../../config.ts'
import { lockOrgHandoff, noRoomFor, personRateDecision, personRunsLastHour, runsWaiting, type NoRoom } from '../../handoff/limits.ts'
import { orgTurns } from '../../handoff/turns.ts'
import { budgetBounds, roomFreed, runBudget, sourceSlugs } from '../../handoff/service.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { utcDay } from '../../specs/agent-jobs/limits.ts'
import { type InWorkspace, mayNotThere, placeFor, thoseWithout } from '../../modules/runners/access.ts'
import type { RepositoryRights } from '../../modules/repository-rights/service.ts'
import type { RunnerCallDeps } from '../../modules/runners/call-runner.ts'
import type { NewWorkspace, WorkspaceAsker } from '../../modules/runners/create.ts'
import type { Line } from '../../modules/runners/line/line.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { outsideSubject } from '../../modules/runners/line/work.ts'
import { requireBudget } from '../../modules/usage/budget-gate.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import { chooseWorkspace, type Chosen } from './choose.ts'
import { requireOpenDoor } from './closed-doors.ts'
import { recordRefused, type RefusedAtDoor, whatIsMissing, whyRefused } from './refused.ts'
import { type AlarmRules, type SentChanges, followedAt, followedOf, forgetTask, hasEnded, insertFiles, insertMessage, insertThread, leaveEnded, listThreadRows, lockKey, messageOfKey, type MessageRow, openThreadsIn, openThreadsOf, readThreadRow, ROOM_JOB, saveThread, settleMessage, startsOfToken, statesOf, type ThreadFile, type ThreadFilter, threadJson, threadOfKey, type ThreadPatch, type ThreadRow, type ThreadStateChange, waitingMessages } from './store.ts'

/** The switch of all doors. */
export const START_OUTSIDE_FLAG = 'cloud.start_outside' as const
/** The service name of every call to a runner (`PLATFORM_SERVICES`). */
export const COWORK_DOORS_SERVICE = 'cowork-doors'

/** Starts a thread on its runner and gives it the messages that wait. */
export const WORK_JOB = 'cowork_threads.work'
export const STOP_JOB = 'cowork_threads.stop'
export const WATCHDOG_JOB = 'cowork_threads.watchdog'
export const RESYNC_JOB = 'cowork_threads.resync'
export const TRUSTED_JOB = 'cowork_threads.trusted'
/** Attempts of one start or message; after the last, a runner that cannot be reached ends it. */
export const WORK_ATTEMPTS = 4
/** A held thread is looked at this often, besides whenever something ends. */
export const ROOM_EVERY_MS = 10 * 60_000
/** A thread that found no place for this long ends. */
export const HELD_MAX_MS = 7 * 86_400_000
/** A thread that works is read again when it said nothing for this long. */
export const RESYNC_WORKING_MS = 10 * 60_000
/** One that waits for a person changes seldom, and the runner may sleep. */
export const RESYNC_WAITING_MS = 6 * 3_600_000
/** The first clone of a repository may take this long on top of the start of a runner. */
export const CLONE_MS = 11 * 60_000
const START_GRACE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

// ── the environment ─────────────────────────────────────────────────────────

export interface CoworkThreadsMetrics {
  /** `cowork_threads_total{door,outcome,error_code}`: threads that ended. */
  ended: Pick<Counter, 'inc'>
  /** `cowork_thread_start_seconds`: from the call to the thread working. */
  startSeconds: Pick<Histogram, 'observe'>
  /** `cowork_thread_events_total{result}`. */
  events: Pick<Counter, 'inc'>
  /** `handoff_budget_refusals_total{limit}`, which cloud runs count too. */
  refusals: Pick<Counter, 'inc'>
}

/** The switch of new workspaces: while it is off, a thread needs one that the person has. */
export const NEW_WORKSPACES = 'cloud.workspace.create' as const
const NO_NEW_WORKSPACE = 'No workspace of yours holds this repository, and new ones are switched off here. Ask the owner of a workspace for a place in it.'
/** It is refused because the person works in no workspace with the repository and can have none made. */
export const needsNewWorkspace = (error: ApiError): boolean => error.code === 'feature_disabled' && (error.details as { flag?: unknown } | undefined)?.flag === NEW_WORKSPACES

export type ThreadsFlag = typeof START_OUTSIDE_FLAG | 'cloud.tasks.start' | typeof NEW_WORKSPACES

/** What these functions need. main.ts sets it once per process; tests set their own. */
export interface CoworkThreadsEnv {
  db: Db
  config: HandoffConfig
  /** `RUNNER_START_TIMEOUT_SECONDS`. */
  startTimeoutSeconds: number
  /** Threads that one API token may start. */
  tokenLimits: { perHour: number; perDay: number }
  publicUrl: string
  audit: AuditSink
  now: () => number
  logger: Logger
  metrics: CoworkThreadsMetrics
  flagEnabled: (key: ThreadsFlag, ctx: { orgId: string; userId?: string }) => boolean
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  line?: Line
  /** modules/runners/create.ts, with every check of the page New workspace. */
  createWorkspace: (tx: OrgTx, asker: WorkspaceAsker, input: NewWorkspace) => Promise<{ id: string }>
  /** CTL-5: which repositories a person may read, asked at the Git hosts before a thread begins in their name. */
  rights: Pick<RepositoryRights, 'beforeWork' | 'shown'>
  /** Has a workspace looked at now, after the commit. */
  kick: (orgId: string, workspaceId: string) => Promise<void>
}

let active: CoworkThreadsEnv | null = null

export function configureCoworkThreads(env: CoworkThreadsEnv | null): void {
  active = env
}

export const configuredThreadsEnv = (): CoworkThreadsEnv | null => active

export function threadsEnv(): CoworkThreadsEnv {
  if (!active) throw new Error('threads from outside are not configured (configureCoworkThreads)')
  return active
}

/** Jobs are enqueued only in the transaction of the change that needs them, so this queue never connects itself. */
export const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('threads from outside enqueue their jobs in the transaction of the change only')
    },
  }),
)

// ── who calls, and what they give ───────────────────────────────────────────

/** Who stands at a door. The door has checked who they are; what they may do is checked here. */
export interface DoorCaller {
  orgId: string
  /** The person it is done for. */
  userId: string
  door: CoworkThreadDoor
  /** The API token of the call. */
  tokenId?: string
  /** A token of the organisation, not one of a person. */
  isService?: boolean
  /**
   * The member whose words a message holds, when `userId` stands for them: somebody who may give the agent work at the door, and does not
   * work in its workspace. The thread goes on with the rights of `userId`, and the audit log names the one who wrote.
   */
  writer?: string
  /** The token, channel or tool, as its people know it, and a page to go back to. */
  fromName?: string
  fromUrl?: string
  /** The only workspaces that the caller may use; absent: all of the person's. */
  workspaces?: readonly string[]
  request?: { requestId?: string | null; ip?: string | null; userAgent?: string | null }
}

export interface OutsideFileInput {
  name: string
  mediaType: string
  bytes: Uint8Array
}

export interface StartThreadInput {
  /** The door's key of this start, such as the channel and the message: the same key again starts nothing. */
  key: string
  task: string
  title?: string
  workspaceId?: string
  /** Its id, or `owner/name`. */
  repository?: string
  baseBranch?: string
  /**
   * DOR-9: `baseBranch` is the branch of an open pull request, and its commits go onto it, never by force. Only for a door that asked the code host
   * whether anything protects that branch: no route offers it.
   */
  ontoBase?: boolean
  budgetUsd?: number
  permissionMode?: CoworkThreadPermissionMode
  openPullRequest?: boolean
  /** The only sources that the thread may use. */
  sources?: readonly string[]
  /** What the work is about, written by anybody: it is shown to the agent as data and asks for nothing. */
  context?: ReadonlyArray<{ title: string; text: string }>
  files?: readonly OutsideFileInput[]
  /** The time zone of a workspace that is made for it. */
  timeZone?: string
  /** How deep it is when a thread starts it, and that thread (DOR-3). Absent: it comes from outside, which is the first level. */
  level?: number
  startedIn?: string
  /** AUT-6: it begins because of an alarm, and gets no more than this. */
  alarmRules?: AlarmRules
  /** SCN-5: its repair is proved by numbers: it gets the tool `measure`, and the thread holds what was counted. */
  tellsMeasured?: boolean
  /** CLI-2: what the person had not pushed. The thread's folder begins with it. */
  changes?: SentChanges
}

export interface StartedThread {
  thread: CoworkThread
  /** False: this key started it before. */
  created: boolean
  /** How the workspace was found, and the person's others that hold the repository too. */
  workspace: { id: string; name: string; choice: Chosen['choice']; others: Array<{ id: string; name: string }> }
}

export interface SendMessageInput {
  /** The door's key of this message: the same key again sends nothing. */
  key: string
  text: string
  /** It answers the thread's question: refused with 409 `no_question` when nothing is asked, so that it never counts for the next one. */
  isAnswer?: boolean
  files?: readonly OutsideFileInput[]
}

export interface SentMessage {
  thread: CoworkThread
  message: { id: string; state: MessageRow['state']; createdAt: string }
  created: boolean
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
/** Text as Postgres and the runner take it. */
const clean = (text: string): string => text.replaceAll('\u0000', '').toWellFormed()
const oneLine = (text: string): string => clean(text).replace(/[\s\p{Cc}]+/gu, ' ').trim()

function checkedText(path: string, value: unknown, max: number): string {
  const text = typeof value === 'string' ? clean(value).trim() : ''
  if (!text) throw invalid(path, 'must have words')
  if (text.length > max) throw invalid(path, `must be at most ${max} characters, and has ${text.length}`)
  return text
}

function checkedKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > L.key || /\p{Cc}/u.test(value)) throw invalid('key', `must be 1 to ${L.key} characters`)
  return value.toWellFormed()
}

/** Pictures by their first bytes, so that a name says nothing about what a file is. */
const PICTURES: Readonly<Record<string, (b: Uint8Array) => boolean>> = {
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/gif': (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  'image/webp': (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
}
const isText = (mediaType: string): boolean => mediaType.startsWith('text/') || mediaType === 'application/json'
const mb = (bytes: number): string => `${bytes / 1024 / 1024} MB`

/** The files as they are kept, or why they are not taken. */
export function checkedFiles(files: readonly OutsideFileInput[] | undefined): ThreadFile[] {
  const list = files ?? []
  if (list.length > L.files) throw invalid('files', `must be at most ${L.files}`)
  let all = 0
  return list.map((file, i) => {
    const path = `files[${i}]`
    const name = oneLine(String(file.name ?? '')).split(/[\\/]/).pop()!.slice(-200)
    if (!name || name === '.' || name === '..') throw invalid(`${path}.name`, 'must be the name of a file')
    const mediaType = String(file.mediaType ?? '').split(';')[0]!.trim().toLowerCase()
    if (!(file.bytes instanceof Uint8Array) || file.bytes.length === 0) throw invalid(path, 'is empty')
    if (file.bytes.length > L.fileBytes) throw new ApiError('payload_too_large', `${name} is too large: a file may have at most ${mb(L.fileBytes)}.`, { details: { path, maxBytes: L.fileBytes } })
    all += file.bytes.length
    if (all > L.filesBytes) throw new ApiError('payload_too_large', `The files are too large together: at most ${mb(L.filesBytes)}.`, { details: { path: 'files', maxBytes: L.filesBytes } })
    const isPicture = PICTURES[mediaType]
    if (isPicture ? !isPicture(file.bytes) : mediaType === 'application/pdf' ? file.bytes[0] !== 0x25 || file.bytes[1] !== 0x50 : !isText(mediaType)) {
      throw invalid(`${path}.mediaType`, 'must be a PNG, JPEG, GIF or WebP picture, a PDF or a text file, and what the file is')
    }
    return { name, mediaType, bytes: file.bytes }
  })
}

function checkedContext(context: StartThreadInput['context']): Array<{ title: string; text: string }> {
  const list = (context ?? []).flatMap((c) => {
    const text = clean(String(c.text ?? '')).trim()
    return text ? [{ title: oneLine(String(c.title ?? '')).slice(0, L.contextTitle) || 'Text', text }] : []
  })
  if (list.length > L.contextItems) throw invalid('context', `must be at most ${L.contextItems} texts`)
  if (list.reduce((n, c) => n + c.text.length, 0) > L.context) throw invalid('context', `must be at most ${L.context} characters together`)
  return list
}

/** What `git diff --binary` wrote; whether it fits the commit is seen where the repository is. */
function checkedChanges(changes: SentChanges | undefined): SentChanges | null {
  if (!changes) return null
  const { baseCommit, patch } = changes
  if (patch.length > APIS.changesBytes) {
    throw new ApiError('payload_too_large', `The changes are too large: they may have at most ${mb(APIS.changesBytes)}. Push them, and start from their branch.`, { details: { path: 'changes.patch', maxBytes: APIS.changesBytes } })
  }
  if (!Buffer.from(patch.subarray(0, 11)).equals(Buffer.from('diff --git '))) throw invalid('changes.patch', 'must be what `git diff --binary --full-index` writes, from its first line to its last')
  return { baseCommit, patch }
}

function checkedUrl(url: string | undefined): string | null {
  if (!url || url.length > L.url) return null
  try {
    const { protocol, href } = new URL(url)
    return protocol === 'https:' || protocol === 'http:' ? href.slice(0, L.url) : null
  } catch {
    return null
  }
}

const fromNameOf = (caller: DoorCaller): string | null => (caller.fromName ? oneLine(caller.fromName).slice(0, L.from) || null : null)

export function checkSwitch(env: CoworkThreadsEnv, caller: DoorCaller): void {
  if (!COWORK_THREAD_DOORS.includes(caller.door)) throw new TypeError(`unknown door ${String(caller.door)}`)
  for (const flag of [START_OUTSIDE_FLAG, 'cloud.tasks.start'] as const) {
    if (!env.flagEnabled(flag, { orgId: caller.orgId, userId: caller.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag } })
  }
}

// ── the record ──────────────────────────────────────────────────────────────

const roundUsd = (n: number): number => Math.round(n * 10_000) / 10_000

export function auditDetails(row: ThreadRow): AuditDetailsOf<'cowork_thread.requested'> {
  return {
    door: row.door,
    workspaceId: row.workspaceId,
    state: row.state,
    ...(row.isService ? { service: true } : {}),
    ...(row.errorCode && hasEnded(row) ? { errorCode: row.errorCode } : {}),
    ...(row.spentUsd > 0 ? { spentUsd: roundUsd(row.spentUsd) } : {}),
  }
}

export async function recordCall(env: CoworkThreadsEnv, tx: OrgTx, caller: DoorCaller, action: 'cowork_thread.requested' | 'cowork_thread.message_sent' | 'cowork_thread.stop_requested' | 'cowork_thread.approval_answered', row: ThreadRow, extra: Partial<AuditDetailsOf<'cowork_thread.requested'>> = {}): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: caller.tokenId ? { type: 'api_token', id: caller.tokenId } : { type: 'user', id: caller.writer ?? caller.userId },
      target: { type: 'cowork_thread', id: row.id },
      outcome: 'success',
      details: { ...auditDetails(row), door: caller.door, ...(caller.writer && caller.writer !== caller.userId ? { inTheNameOf: caller.userId } : {}), ...extra },
      requestId: caller.request?.requestId ?? null,
      ip: caller.request?.ip ?? null,
      userAgent: caller.request?.userAgent ?? null,
    },
    tx,
  )
}

/** Somebody was refused at a door before anything was asked of this service. */
export const refusedAtDoor = (tx: OrgTx, what: RefusedAtDoor): Promise<void> => recordRefused(threadsEnv().audit, tx, what)

/** Whoever is refused is in the record too, in a transaction of its own: that of the refusal is rolled back. */
export async function orRecorded<T>(env: CoworkThreadsEnv, caller: DoorCaller, about: Pick<RefusedAtDoor, 'asked' | 'threadId' | 'workspaceId' | 'repositoryId'>, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const why = whyRefused(error)
    if (why) {
      const { door, tokenId, writer, userId, isService, request, orgId } = caller
      const refused: RefusedAtDoor = { ...about, door, reason: why, isService, request, actor: tokenId ? { type: 'api_token', id: tokenId } : { type: 'user', id: writer ?? userId }, inTheNameOf: writer !== userId && writer !== undefined ? userId : undefined }
      try {
        await env.db.withOrg(orgId, async (tx) => recordRefused(env.audit, tx, { ...refused, reason: await whatIsMissing(tx, userId, why) }), { name: 'cowork.threads.refused' })
      } catch (failed) {
        // the refusal stands; that it is not in the record is an error of ours
        env.logger.error('A refusal at a door was not recorded', { event: 'cowork_threads.refusal_not_recorded', org_id: orgId, door, asked: about.asked, reason: why, err: failed })
      }
    }
    throw error
  }
}

// ── changes ─────────────────────────────────────────────────────────────────

/** `before` is null for a new thread. */
export type ThreadListener = (tx: OrgTx, change: { before: ThreadRow | null; after: ThreadRow }) => Promise<void>
const listeners = new Map<string, ThreadListener>()

/** Tells `listener` of each change of a thread that a caller can see, and when nothing more comes of it, in its transaction. Once for each name; the answer takes it away. */
export function onThreadChange(name: string, listener: ThreadListener): () => void {
  if (listeners.has(name)) throw new Error(`onThreadChange: ${name} listens already`)
  listeners.set(name, listener)
  return () => void listeners.delete(name)
}

/** It holds one of the places that the threads and runs of an organisation share. */
export const takesPlace = (row: Pick<ThreadRow, 'state' | 'waitsFor'>): boolean => (row.state === 'queued' || row.state === 'starting' || row.state === 'working') && row.waitsFor !== 'active_runs'

const isAtWork = (row: Pick<ThreadRow, 'state'>): boolean => row.state === 'working' || row.state === 'needs_you'

/**
 * Changes a locked row, and does what belongs to the change: a place that is free again, the end in the record, the listeners.
 * Every change of a thread goes through here.
 */
export async function changeThread(env: CoworkThreadsEnv, tx: OrgTx, before: ThreadRow, patch: ThreadPatch): Promise<ThreadRow> {
  const at = new Date(env.now())
  const after = await saveThread(tx, before, patch, at)
  if (takesPlace(before) && !takesPlace(after)) {
    await leaveLine(tx, outsideSubject(after.id), at)
    await roomFreed(tx, `thread:${after.id}:${after.version}`)
  }
  if (!hasEnded(before) && hasEnded(after)) {
    if (!after.runnerThreadId) await forgetTask(tx, after.id)
    await env.audit.record(
      { action: 'cowork_thread.ended', orgId: tx.orgId, actor: { type: 'system', id: COWORK_DOORS_SERVICE }, target: { type: 'cowork_thread', id: after.id }, outcome: 'success', details: auditDetails(after) },
      tx,
    )
    env.metrics.ended.inc({ door: after.door, outcome: after.state, error_code: after.errorCode ?? 'none' })
    env.logger.info('A thread from outside ended', { event: 'cowork_threads.ended', thread_id: after.id, org_id: after.orgId, workspace_id: after.workspaceId, door: after.door, state: after.state, error_code: after.errorCode, spent_usd: after.spentUsd })
  }
  if (isAtWork(after) && !isAtWork(before)) await enqueueResync(env, tx, after)
  if (after.version !== before.version || after.isSettled !== before.isSettled) for (const listener of [...listeners.values()]) await listener(tx, { before, after })
  return after
}

export interface EndInput {
  state: Extract<CoworkThreadState, 'failed' | 'stopped'>
  code: CoworkThreadError
  message: string
}

/** Ends a thread from this side; what still waits for it is given back. */
export async function endThread(env: CoworkThreadsEnv, tx: OrgTx, row: ThreadRow, end: EndInput, more: ThreadPatch = {}): Promise<ThreadRow> {
  await refuseWaiting(env, tx, row.id, end.code)
  return changeThread(env, tx, row, { state: end.state, errorCode: end.code, errorMessage: oneLine(end.message).slice(0, 2_000), waitsFor: null, pause: null, question: null, workJob: null, workJobAt: null, ...more })
}

export async function refuseWaiting(env: CoworkThreadsEnv, tx: OrgTx, threadId: string, code: CoworkThreadError): Promise<void> {
  for (const m of await waitingMessages(tx, threadId)) await settleMessage(tx, m.id, { state: 'refused', errorCode: code }, new Date(env.now()))
}

/** Whom a call to the runner acts for; the thread itself once its person is gone. */
export const actingFor = (row: Pick<ThreadRow, 'id' | 'actsFor'>, userId: string | null = row.actsFor): PlatformCallActingFor => (userId ? { userId } : { automation: row.id })

// ── jobs, in the transaction of the change ──────────────────────────────────

/** So long a thread has until it works, from its place in the line. */
export const startDeadlineMs = (env: Pick<CoworkThreadsEnv, 'startTimeoutSeconds'>): number => env.startTimeoutSeconds * 1000 + CLONE_MS + START_GRACE_MS

const workKey = (threadId: string, why: string): string => `cowork-thread:${threadId}:${why}`
const messageWork = (threadId: string, messages: ReadonlyArray<{ id: string }>): string[] => messages.map(({ id }) => workKey(threadId, `message:${id}`))

/** The caller holds the thread's row. `waiting`: messages that wait for it already. A job of one of them that has not begun works through all that waits. */
export async function enqueueWork(tx: OrgTx, threadId: string, why: string, runAt?: Date, waiting: readonly MessageRow[] = []): Promise<void> {
  if (!runAt && waiting.length > 0 && (await IN_TX.isDue([workKey(threadId, 'start'), ...messageWork(threadId, waiting)], tx))) return
  await IN_TX.enqueue({ kind: WORK_JOB, payload: { threadId }, dedupeKey: workKey(threadId, why), maxAttempts: WORK_ATTEMPTS, ...(runAt ? { runAt } : { isSoon: true }) }, tx)
}

/** The thread has this message, by the job of another one: its own has nothing left to do. */
export const settleWork = (tx: OrgTx, threadId: string, messageId: string): Promise<number> => IN_TX.settle(messageWork(threadId, [{ id: messageId }]), tx)

/** `after`: the job that looked too early and asks for the next look, which the key of the first must not swallow. */
export async function enqueueWatchdog(tx: OrgTx, threadId: string, deadline: number, after = ''): Promise<void> {
  await IN_TX.enqueue({ kind: WATCHDOG_JOB, payload: { threadId, deadline }, dedupeKey: `cowork-thread-watchdog:${threadId}:${deadline}:${after}`, maxAttempts: 3, runAt: new Date(deadline) }, tx)
}

export async function enqueueStop(env: CoworkThreadsEnv, tx: OrgTx, threadId: string): Promise<void> {
  // one for each second at most, however often the runner says that the thread still works
  await IN_TX.enqueue({ kind: STOP_JOB, payload: { threadId }, dedupeKey: `cowork-thread-stop:${threadId}:${Math.floor(env.now() / 1000)}`, maxAttempts: 5, isSoon: true }, tx)
}

/**
 * The next look at a thread at its runner. Two that would come in the same span of time are one, however often the thread began to work.
 * `last` is the span of the look that asks for the next one: a clock that is a little behind does not end the chain.
 */
export async function enqueueResync(env: CoworkThreadsEnv, tx: OrgTx, row: Pick<ThreadRow, 'id' | 'state'>, last?: { every: number; n: number }): Promise<void> {
  const every = row.state === 'needs_you' ? RESYNC_WAITING_MS : RESYNC_WORKING_MS
  const at = env.now() + every
  const n = Math.max(Math.floor(at / every), last?.every === every ? last.n + 1 : 0)
  await IN_TX.enqueue({ kind: RESYNC_JOB, payload: { threadId: row.id, every, n }, dedupeKey: `cowork-thread-resync:${row.id}:${every}:${n}`, maxAttempts: 3, runAt: new Date(at) }, tx)
}

/** The owner of a workspace trusted a repository: what waits for that begins. `event`: the runner's event, or whatever else it was heard from. */
export async function enqueueTrusted(tx: OrgTx, workspaceId: string, repository: string, event: string): Promise<void> {
  await IN_TX.enqueue({ kind: TRUSTED_JOB, payload: { workspaceId, repository }, dedupeKey: `cowork-threads-trusted:${workspaceId}:${event}`, maxAttempts: 5, isSoon: true }, tx)
}

/** One look that does not ask when the thread said something last, also at one that ended here. */
export async function enqueueReadOnce(env: CoworkThreadsEnv, tx: OrgTx, threadId: string, inMs: number): Promise<void> {
  await IN_TX.enqueue({ kind: RESYNC_JOB, payload: { threadId, once: true }, dedupeKey: `cowork-thread-resync:${threadId}:once:${env.now()}`, maxAttempts: 3, runAt: new Date(env.now() + inMs) }, tx)
}

export async function enqueueRoomLook(env: CoworkThreadsEnv, tx: OrgTx, threadId: string, n: number): Promise<void> {
  await IN_TX.enqueue({ kind: ROOM_JOB, payload: { orgId: tx.orgId, threadId, n }, dedupeKey: `cowork-threads-room:${threadId}:${env.now()}:${n}`, maxAttempts: 3, runAt: new Date(env.now() + ROOM_EVERY_MS) }, tx)
}

/** It has its place: its jobs begin. */
export async function goOn(env: CoworkThreadsEnv, tx: OrgTx, row: ThreadRow, why: string, waiting: readonly MessageRow[] = []): Promise<void> {
  await enqueueWork(tx, row.id, why, undefined, waiting)
  await enqueueWatchdog(tx, row.id, env.now() + startDeadlineMs(env))
}

// ── limits ──────────────────────────────────────────────────────────────────

function refusedAt(env: CoworkThreadsEnv, orgId: string, limit: string): void {
  env.metrics.refusals.inc({ limit })
  env.logger.info('A thread from outside was refused at a limit', { event: 'cowork_threads.refused', org_id: orgId, limit })
}

/** What a thread needs of the day's budget when it goes on: less what is counted already. */
export function holdsMore(row: Pick<ThreadRow, 'state' | 'stateAt' | 'endedAt' | 'budgetUsd' | 'spentUsd'>, nowMs: number): number {
  const today = utcDay(nowMs).start.getTime()
  if (row.state === 'needs_you' && row.stateAt.getTime() >= today) return 0
  const counted = row.endedAt && row.endedAt.getTime() >= today ? row.spentUsd : 0
  return Math.max(0, row.budgetUsd - counted)
}

/** Null: it may work now. A limit of the threads at once: it waits. The budget of the day: 402. The caller holds the organisation's lock. */
async function roomOrWait(env: CoworkThreadsEnv, tx: OrgTx, config: HandoffConfig, budgetUsd: number): Promise<'active_runs' | null> {
  const room = await noRoomFor(config, tx, budgetUsd, env.now())
  if (!room) return null
  if (room.heldBy === 'daily_budget') throw dayIsSpent(env, tx.orgId, room)
  const waiting = await runsWaiting(tx)
  if (waiting >= L.waitingPerOrg) {
    refusedAt(env, tx.orgId, 'waiting_runs')
    throw new ApiError('quota_exceeded', 'As many threads and cloud runs of the organisation wait as may: stop one, or wait until one starts.', { details: { limitKey: 'cowork_threads.waiting', limit: L.waitingPerOrg, used: waiting } })
  }
  return 'active_runs'
}

function dayIsSpent(env: CoworkThreadsEnv, orgId: string, room: NoRoom): ApiError {
  refusedAt(env, orgId, 'daily_budget')
  return new ApiError('quota_exceeded', "The organisation's threads and cloud runs reached the budget of today.", {
    details: { limitKey: 'cowork_threads.daily_budget', limit: room.limit, used: roundUsd(room.used), resetsAt: room.resetsAt!.toISOString() },
  })
}

async function checkPersonRate(env: CoworkThreadsEnv, tx: OrgTx, userId: string): Promise<void> {
  const rate = personRateDecision(await personRunsLastHour(tx, userId, env.now()), env.now(), env.config.personRunsPerHour)
  if (rate.allowed) return
  refusedAt(env, tx.orgId, 'person_rate')
  const limit = env.config.personRunsPerHour
  throw new ApiError('rate_limited', `One person may start ${limit} threads and cloud runs in an hour. The next one can start in ${Math.ceil(rate.retryAfterSeconds / 60)} min.`, {
    headers: { 'Retry-After': String(rate.retryAfterSeconds) },
    details: { limitKey: 'cowork_threads.person_hour', limit, retryAfterSeconds: rate.retryAfterSeconds, resetsAt: new Date(env.now() + rate.retryAfterSeconds * 1000).toISOString() },
  })
}

/** Of one token, whoever it works for: a script that went wrong does not start threads all day. The caller holds the organisation's lock. */
async function checkTokenRate(env: CoworkThreadsEnv, tx: OrgTx, tokenId: string): Promise<void> {
  const { perHour, perDay } = env.tokenLimits
  const at = await startsOfToken(tx, tokenId, new Date(env.now() - DAY_MS), perDay)
  const full = (limit: number, spanMs: number) => {
    // the one that has to be so old before the next may start
    const last = at[limit - 1]
    return last && last.getTime() > env.now() - spanMs ? last.getTime() + spanMs : null
  }
  const [hour, day] = [full(perHour, HOUR_MS), full(perDay, DAY_MS)]
  const until = Math.max(hour ?? 0, day ?? 0)
  if (!until) return
  const isDay = until === day
  refusedAt(env, tx.orgId, isDay ? 'token_day' : 'token_hour')
  const seconds = Math.max(1, Math.ceil((until - env.now()) / 1000))
  throw new ApiError('rate_limited', `One API token may start ${isDay ? `${perDay} threads in a day` : `${perHour} threads in an hour`}. The next one can start in ${seconds > 5400 ? `${Math.ceil(seconds / 3600)} h` : `${Math.ceil(seconds / 60)} min`}.`, {
    headers: { 'Retry-After': String(seconds) },
    details: { limitKey: isDay ? 'cowork_threads.token_day' : 'cowork_threads.token_hour', limit: isDay ? perDay : perHour, retryAfterSeconds: seconds, resetsAt: new Date(until).toISOString() },
  })
}

// ── start ───────────────────────────────────────────────────────────────────

/** `within` writes what a door keeps about the thread, in the same transaction; a second call with the same key does not get there. */
export async function startThread(caller: DoorCaller, input: StartThreadInput, within?: (tx: OrgTx, thread: ThreadRow) => Promise<void>): Promise<StartedThread> {
  const env = threadsEnv()
  return orRecorded(env, caller, { asked: 'start', workspaceId: input.workspaceId, repositoryId: input.repository }, () => start(env, caller, input, within))
}

async function start(env: CoworkThreadsEnv, caller: DoorCaller, input: StartThreadInput, within?: (tx: OrgTx, thread: ThreadRow) => Promise<void>): Promise<StartedThread> {
  checkSwitch(env, caller)
  const key = checkedKey(input.key)
  const task = checkedText('task', input.task, L.task)
  const title = outsideThreadTitle(input.title === undefined ? undefined : oneLine(input.title), task)
  const context = checkedContext(input.context)
  const changes = checkedChanges(input.changes)
  const files = checkedFiles(input.files)
  const permissionMode = input.permissionMode ?? 'guarded'
  if (!COWORK_THREAD_PERMISSION_MODES.includes(permissionMode)) throw invalid('permissionMode', `must be one of ${COWORK_THREAD_PERMISSION_MODES.join(', ')}`)
  const baseBranch = input.baseBranch?.trim() || null
  if (baseBranch && !BranchName.safeParse(baseBranch).success) throw invalid('baseBranch', 'is not a branch name')
  const ontoBase = input.ontoBase === true && permissionMode !== 'safe' && input.openPullRequest !== false
  if (ontoBase && !baseBranch) throw invalid('baseBranch', 'must name the branch that the commits go onto')
  const sources = sourceSlugs(input.sources)
  const level = input.level ?? 1
  if (level > L.levels) throw tooDeep()

  // the workspace, or the repository, is one that they may read (CTL-5): whichever door the thread comes through
  await env.rights.beforeWork({ orgId: caller.orgId, userId: caller.userId }, { workspaceId: input.workspaceId, repository: input.repository })
  const made = await orgTurns.take(caller.orgId, () => env.db.withOrg(
    caller.orgId,
    async (tx) => {
      await lockKey(tx, caller.door, key)
      const before = await threadOfKey(tx, caller.door, key)
      if (before) return { row: await sameCaller(tx, caller, before), created: false as const, others: [] }
      await mustNotBeHalted(tx)
      await requireOpenDoor(tx, caller.door)
      await lockOrgHandoff(tx)
      await requireBudget(tx, { userId: caller.userId, work: 'thread' })
      const config = await handoffConfigOf(tx, env.config)
      const budgetUsd = runBudget(budgetBounds(config), input.budgetUsd)
      if (!caller.isService) await checkPersonRate(env, tx, caller.userId)
      if (caller.tokenId) await checkTokenRate(env, tx, caller.tokenId)
      const waitsFor = await roomOrWait(env, tx, config, budgetUsd)
      const chosen = await env.rights.shown(tx, caller.userId, () => chooseWorkspace(
        tx,
        { userId: caller.userId, only: caller.workspaces?.map((id) => id.toLowerCase()) ?? null, readOnly: permissionMode === 'safe', ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }), ...(input.repository === undefined ? {} : { repository: input.repository.trim() }) },
        async (repository, name) => {
          if (!env.flagEnabled(NEW_WORKSPACES, { orgId: tx.orgId, userId: caller.userId })) throw new ApiError('feature_disabled', NO_NEW_WORKSPACE, { details: { flag: NEW_WORKSPACES } })
          const { id } = await env.createWorkspace(tx, askerOf(caller), { personal: false, name, repositoryIds: [repository.id], resourceClass: 'small', idleStopMinutes: 30, timeZone: input.timeZone ?? 'UTC' })
          return id
        },
      ))
      // the same as with a chat that moves here from a computer: files come into the workspace
      if (changes && !mayThere(await placeFor(tx, chosen.id, caller.userId), 'cowork.files.change')) throw new ApiError('forbidden', 'You may not bring files into a workspace. Push the changes, and start from their branch.')
      const at = new Date(env.now())
      const row = await insertThread(
        tx,
        {
          id: Bun.randomUUIDv7(), workspaceId: chosen.id, repositoryId: chosen.repository.id, actsFor: caller.userId, door: caller.door, doorKey: key, isService: caller.isService === true, tokenId: caller.tokenId ?? null,
          fromName: fromNameOf(caller), fromUrl: checkedUrl(caller.fromUrl), title, task, context, changes, workspaceChoice: chosen.choice, permissionMode,
          // one that only reads changes nothing that a pull request could hold
          openPullRequest: permissionMode === 'safe' ? false : (input.openPullRequest ?? true),
          baseBranch, ontoBase, sources, budgetUsd, level, startedIn: input.startedIn ?? null, alarmRules: input.alarmRules ?? null, measured: input.tellsMeasured ? [] : null, waitsFor,
        },
        at,
      )
      await insertFiles(tx, row.id, null, files, at)
      if (waitsFor) await enqueueRoomLook(env, tx, row.id, 1)
      else await goOn(env, tx, row, 'start')
      await recordCall(env, tx, caller, 'cowork_thread.requested', row, { repositoryId: chosen.repository.id, budgetUsd, permissionMode, workspaceChoice: chosen.choice, ...(changes ? { changesBytes: changes.patch.length } : {}) })
      await within?.(tx, row)
      for (const listener of [...listeners.values()]) await listener(tx, { before: null, after: row })
      return { row, created: true as const, others: chosen.others }
    },
    { name: 'cowork.threads.start' },
  ), () => refusedAt(env, caller.orgId, 'turns'))
  const { row } = made
  if (made.created) {
    env.logger.info('A thread was asked for from outside', { event: 'cowork_threads.requested', thread_id: row.id, org_id: row.orgId, workspace_id: row.workspaceId, workspace_choice: row.workspaceChoice, door: row.door, service: row.isService, budget_usd: row.budgetUsd, waits_for: row.waitsFor })
    if (row.workspaceChoice === 'made') await env.kick(row.orgId, row.workspaceId)
  }
  return { thread: threadJson(row, env.publicUrl), created: made.created, workspace: { id: row.workspaceId, name: row.workspaceName, choice: row.workspaceChoice, others: made.others } }
}

/** Work that multiplies by itself: each thread that starts others, which start others. */
const tooDeep = (): ApiError =>
  refusal('too_deep', `A thread that was started from outside may start others, and those may start none: ${L.levels} levels are the most, so that work does not multiply by itself. Do the work here, or ask the person to start it.`, { limit: L.levels })

/** A key is one of its door, not of a person: who may not see the thread that it started learns only that it is taken. */
async function sameCaller(tx: OrgTx, caller: DoorCaller, row: ThreadRow): Promise<ThreadRow> {
  if ((await placeOf(tx, caller, row)) === null) throw new ApiError('conflict', 'This key was used before.', { details: { reason: 'key_in_use' } })
  return row
}

const askerOf = (caller: DoorCaller): WorkspaceAsker => ({
  userId: caller.userId,
  audit: caller.tokenId ? { type: 'api_token', id: caller.tokenId } : { type: 'user', id: caller.userId },
  isServiceToken: caller.isService === true,
  requestId: caller.request?.requestId ?? null,
  ip: caller.request?.ip ?? null,
  userAgent: caller.request?.userAgent ?? null,
})

// ── rights on a thread ──────────────────────────────────────────────────────

async function placeOf(tx: OrgTx, caller: DoorCaller, row: ThreadRow) {
  if (caller.workspaces && !caller.workspaces.some((id) => id.toLowerCase() === row.workspaceId)) return null
  return placeFor(tx, row.workspaceId, caller.userId)
}

/** The thread for somebody who may open its workspace now (404), and for a change also work in it (403). */
async function threadFor(tx: OrgTx, caller: DoorCaller, threadId: string, need: 'read' | 'change'): Promise<ThreadRow> {
  const row = await readThreadRow(tx, threadId, { lock: need === 'change' })
  const place = row ? await placeOf(tx, caller, row) : null
  if (!row || !place) throw new ApiError('not_found', 'This thread was not found.')
  if (need === 'change' && !mayThere(place, 'cowork.threads.start')) throw mayNotThere(place, 'cowork.threads.start', "Only the workspace's owner and its editors can write in this thread or stop it.")
  return row
}

/** Whether somebody may let work be done in a workspace at this moment. */
export async function mayWork(tx: OrgTx, workspaceId: string, userId: string): Promise<boolean> {
  return mayThere(await placeFor(tx, workspaceId, userId), 'cowork.threads.start')
}

// ── send ────────────────────────────────────────────────────────────────────

/** What a message can answer; the rest is decided in the app. */
const asksInWords = (row: ThreadRow): boolean => row.state === 'needs_you' && (row.question?.needs === 'question' || row.question?.needs === 'blocked')
const noQuestion = (row: ThreadRow): string =>
  row.state === 'needs_you' ? 'This thread waits for something that a person decides in the app, not for an answer in words.' : `This thread asks nothing now: it is ${row.state}. Send text to give it more to do.`

const refusal = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

export async function sendMessage(caller: DoorCaller, threadId: string, input: SendMessageInput, within?: (tx: OrgTx, thread: ThreadRow, messageId: string) => Promise<void>): Promise<SentMessage> {
  const env = threadsEnv()
  return orRecorded(env, caller, { asked: 'message', threadId }, () => send(env, caller, threadId, input, within))
}

async function send(env: CoworkThreadsEnv, caller: DoorCaller, threadId: string, input: SendMessageInput, within?: (tx: OrgTx, thread: ThreadRow, messageId: string) => Promise<void>): Promise<SentMessage> {
  checkSwitch(env, caller)
  const key = checkedKey(input.key)
  const text = checkedText('text', input.text, L.message)
  const files = checkedFiles(input.files)
  return orgTurns.take(caller.orgId, () => env.db.withOrg(
    caller.orgId,
    async (tx) => {
      await lockOrgHandoff(tx)
      const row = await threadFor(tx, caller, threadId, 'change')
      const again = await messageOfKey(tx, row.id, caller.door, key)
      if (again) return sent(env, row, again, false)
      await mustNotBeHalted(tx)
      await requireOpenDoor(tx, caller.door)
      if (!row.isFollowed) throw refusal('access_lost', 'The person whom this thread worked for may no longer work in its workspace. Start a new thread.')
      if (hasEnded(row) && !row.runnerThreadId) throw refusal('never_started', 'This thread never started. Start a new one.')
      if (input.isAnswer && !asksInWords(row)) throw refusal('no_question', noQuestion(row), { state: row.state, ...(row.question ? { needs: row.question.needs } : {}) })
      await requireBudget(tx, { userId: row.actsFor, work: 'thread' })
      const waiting = await waitingMessages(tx, row.id)
      if (waiting.length >= L.waitingMessages) throw refusal('too_many_waiting', `${waiting.length} messages wait for this thread already. Send the next one when it has them.`, { limit: L.waitingMessages })
      const rests = hasEnded(row) || row.state === 'needs_you'
      const waitsFor = rests ? await roomOrWait(env, tx, await handoffConfigOf(tx, env.config), holdsMore(row, env.now())) : row.waitsFor
      const at = new Date(env.now())
      const message = await insertMessage(tx, { id: Bun.randomUUIDv7(), threadId: row.id, door: caller.door, key, sentBy: caller.userId, isService: caller.isService === true, tokenId: caller.tokenId ?? null, fromName: fromNameOf(caller), text }, at)
      await insertFiles(tx, row.id, message.id, files, at)
      const after = rests ? await changeThread(env, tx, row, { state: 'queued', waitsFor, question: null, pause: null, errorCode: null, errorMessage: null, stoppedBy: null, stopAskedAt: null }) : row
      if (rests && waitsFor) await enqueueRoomLook(env, tx, row.id, 1)
      else if (rests) await goOn(env, tx, after, `message:${message.id}`, waiting)
      // one that has no place yet gets its messages with its start
      else if (row.waitsFor !== 'active_runs') await enqueueWork(tx, row.id, `message:${message.id}`, undefined, waiting)
      await recordCall(env, tx, caller, 'cowork_thread.message_sent', after)
      await within?.(tx, after, message.id)
      env.logger.info('A message came from outside for a thread', { event: 'cowork_threads.message', thread_id: row.id, message_id: message.id, org_id: row.orgId, door: caller.door, state: row.state, waits_for: after.waitsFor })
      return sent(env, after, message, true)
    },
    { name: 'cowork.threads.send' },
  ), () => refusedAt(env, caller.orgId, 'turns'))
}

const sent = (env: CoworkThreadsEnv, row: ThreadRow, m: MessageRow, created: boolean): SentMessage => ({ thread: threadJson(row, env.publicUrl), message: { id: m.id, state: m.state, createdAt: new Date(m.createdAt).toISOString() }, created })

// ── stop, read, list ────────────────────────────────────────────────────────

/** Stops it now for everybody who follows it, and tells its runner. One that ended is answered as it is. */
export async function stopThread(caller: DoorCaller, threadId: string): Promise<{ thread: CoworkThread; stopped: boolean }> {
  const env = threadsEnv()
  const stop = () => env.db.withOrg(
    caller.orgId,
    async (tx) => {
      const row = await threadFor(tx, caller, threadId, 'change')
      if (hasEnded(row)) return { thread: threadJson(row, env.publicUrl), stopped: false }
      const after = await endThread(env, tx, row, { state: 'stopped', code: 'stopped_by_person', message: 'A person stopped it.' }, { stoppedBy: caller.userId, stopAskedAt: new Date(env.now()) })
      if (after.runnerThreadId) await enqueueStop(env, tx, row.id)
      await recordCall(env, tx, caller, 'cowork_thread.stop_requested', after)
      return { thread: threadJson(after, env.publicUrl), stopped: true }
    },
    { name: 'cowork.threads.stop' },
  )
  return orRecorded(env, caller, { asked: 'stop', threadId }, stop)
}

/**
 * Stops a thread because of what happened at its door, such as a ticket that was taken away from the agent. `by`: the member who did that
 * there, or the program that told it. The door has checked that it may; the row is locked by the caller.
 */
export async function stopAtDoor(tx: OrgTx, row: ThreadRow, by: { userId: string } | { webhook: string }, message: string): Promise<ThreadRow> {
  const env = threadsEnv()
  if (hasEnded(row)) return row
  const userId = 'userId' in by ? by.userId : null
  const after = await endThread(env, tx, row, { state: 'stopped', code: 'stopped_by_person', message }, { stoppedBy: userId, stopAskedAt: new Date(env.now()) })
  if (after.runnerThreadId) await enqueueStop(env, tx, row.id)
  await env.audit.record(
    {
      action: 'cowork_thread.stop_requested',
      orgId: tx.orgId,
      actor: 'userId' in by ? { type: 'user', id: by.userId } : { type: 'webhook', id: by.webhook },
      target: { type: 'cowork_thread', id: row.id },
      outcome: 'success',
      details: auditDetails(after),
    },
    tx,
  )
  return after
}

export async function readThread(caller: DoorCaller, threadId: string): Promise<CoworkThread> {
  return (await readThreadWithRow(caller, threadId)).thread
}

/** With what a caller does not get: where the thread is on its runner. */
export async function readThreadWithRow(caller: DoorCaller, threadId: string): Promise<{ thread: CoworkThread; row: ThreadRow }> {
  const env = threadsEnv()
  const row = await env.db.withOrg(caller.orgId, (tx) => threadFor(tx, caller, threadId, 'read'), { name: 'cowork.threads.read' })
  return { thread: threadJson(row, env.publicUrl), row }
}

/** Each state that it was in, with its time. */
export async function threadStates(caller: DoorCaller, threadId: string): Promise<ThreadStateChange[]> {
  return threadsEnv().db.withOrg(caller.orgId, async (tx) => statesOf(tx, (await threadFor(tx, caller, threadId, 'read')).id), { name: 'cowork.threads.states' })
}

export interface ListInput extends Omit<ThreadFilter, 'limit' | 'after'> {
  /** 1 to 100. */
  limit?: number
  /** `next` of the page before. */
  cursor?: string
}

/** The threads in the workspaces that the person may open now, the newest first. */
export async function listThreads(caller: DoorCaller, input: ListInput = {}): Promise<{ threads: CoworkThread[]; next: string | null }> {
  const env = threadsEnv()
  const { cursor, limit: asked, ...filter } = input
  const limit = Math.max(1, Math.min(L.page, Math.trunc(asked ?? 25)))
  const after = cursor === undefined ? undefined : cursorOf(cursor)
  const rows = await env.db.withOrg(caller.orgId, (tx) => listThreadRows(tx, caller.userId, { ...filter, ...(after ? { after } : {}), limit: limit + 1 }, caller.workspaces ?? null), { name: 'cowork.threads.list' })
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { threads: page.map((row) => threadJson(row, env.publicUrl)), next: rows.length > limit && last ? Buffer.from(JSON.stringify([new Date(last.createdAt).toISOString(), last.id])).toString('base64url') : null }
}

function cursorOf(cursor: string): { createdAt: Date; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as [string, string]
    if (isMoment(at) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return { createdAt: new Date(at), id }
  } catch {
    // no cursor of ours
  }
  throw invalid('cursor', 'is not the cursor of a page of threads')
}

// ── a person who may no longer ──────────────────────────────────────────────

/** Whose rights ended: the thread stops at its next step, and what goes on in it later is not told outside. */
export async function loseAccess(env: CoworkThreadsEnv, tx: OrgTx, row: ThreadRow): Promise<ThreadRow> {
  const code = row.actsFor ? 'access_lost' : 'person_gone'
  const message = row.actsFor ? 'The person whom it worked for may no longer work in this workspace.' : 'The account of the person whom it worked for was deleted.'
  if (hasEnded(row)) return row.isFollowed ? changeThread(env, tx, row, { isFollowed: false }) : row
  const after = await endThread(env, tx, row, { state: 'stopped', code, message }, { isFollowed: false, stopAskedAt: new Date(env.now()) })
  if (after.runnerThreadId) await enqueueStop(env, tx, row.id)
  return after
}

/** A workspace is to be deleted: what works in it ends, in the transaction that asks for it. */
export async function workspaceDeleted(tx: OrgTx, workspaceId: string): Promise<void> {
  const env = configuredThreadsEnv()
  if (!env) return
  for (const id of await openThreadsIn(tx, workspaceId)) {
    const row = await readThreadRow(tx, id, { lock: true })
    if (row && !hasEnded(row)) await endThread(env, tx, row, { state: 'failed', code: 'workspace_gone', message: 'Its workspace was deleted.' })
  }
}

/** These lost a workspace, or may only read in it now: in the transaction that took it from them. */
export async function accessEnded(tx: OrgTx, those: readonly InWorkspace[]): Promise<void> {
  const env = configuredThreadsEnv()
  if (!env) return
  for (const one of await followedAt(tx, those)) await endedFor(env, tx, one)
}

async function endedFor(env: CoworkThreadsEnv, tx: OrgTx, { userId, workspaceId }: InWorkspace): Promise<void> {
  for (const id of await openThreadsOf(tx, userId, workspaceId)) {
    const row = await readThreadRow(tx, id, { lock: true })
    if (row && !hasEnded(row)) await loseAccess(env, tx, row)
  }
  await leaveEnded(tx, userId, workspaceId)
}

/** These people have fewer rights in the organisation than before: their threads end where they may not work any more. */
export async function rightsEnded(tx: OrgTx, userIds: readonly string[]): Promise<void> {
  const env = configuredThreadsEnv()
  if (!env) return
  for (const one of await thoseWithout(tx, await followedOf(tx, userIds), 'cowork.threads.start')) await endedFor(env, tx, one)
}
