/**
 * The jobs of the threads from outside (DOR-1), in the worker role. Their payloads hold ids only.
 *
 * - `cowork_threads.work` (`{ threadId }`) takes one step after the other at the thread's runner: it starts the thread
 *   (`threads:startOutsideThread`), then gives it the messages that wait, in their order (`threads:sendToOutsideThread`). Before each
 *   step it looks at everything again under the row's lock: the switch, the person's right, the workspace, the repository. One job is
 *   at the runner for a thread at a time (`work_job`); one that was cut off is run again by the queue, or by the next one after
 *   `HOLD_MS`. The runner knows a start by the thread's id and a message by its id, so a step that is done again is done once.
 *   A workspace that sleeps is woken, and with all of them busy the thread waits in line (`waits_for = 'workspace'`). While its
 *   repositories are cloned for the first time the job comes back every few seconds instead of holding a place of the worker.
 * - `cowork_threads.stop` tells the runner that a thread was stopped here, without waking it.
 * - `cowork_threads.watchdog` ends a thread that did not begin in time (`runner_unavailable`).
 * - `cowork_threads.resync` reads the thread at its runner again when it said nothing for a while: what was lost on the way is taken
 *   then, and a thread whose runner is gone ends (`silent`, `workspace_gone`, `thread_gone`).
 * - `cowork_threads.room` starts the threads that wait for a place, the oldest first.
 * - `cowork_threads.trusted` starts the threads that waited until the owner of their workspace trusted its repository (RUN-05). Nobody
 *   else can give that trust, and no door asks for it: the thread waits with `question.needs` `trust` and holds no place meanwhile.
 *
 * What a door gets to see of a failure are the codes and sentences here; what the runner said word for word is in the log.
 */
import type { OrgTx } from '@nexgile/db'
import type { CoworkThreadDoor, CoworkThreadError } from '@nexgile/platform-client'
import { OutsideThreadChangedData } from '@nexgile/platform-client/internal'
import {
  OUTSIDE_THREAD_REFUSALS,
  outsideThreadChange,
  type OutsideOrigin,
  type OutsideThreadRefusal,
  type SendToOutsideThreadRequest,
  type SendToOutsideThreadResult,
  type StartOutsideThreadRequest,
  type StartOutsideThreadResult,
} from '@nexgile/shared/threads/outside'
import { handoffConfigOf } from '../../agent-limits/limits.ts'
import { lockOrgHandoff, noRoomFor } from '../../handoff/limits.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext, JobPlaces, JobRegistry } from '../../jobs/registry.ts'
import { RunnerCallError, type RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { repositoryFolder } from '../../modules/runners/repository-folders.ts'
import { WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import { outsideSubject, placeOrRest, timeSinceLine, type Place } from '../../modules/runners/line/work.ts'
import { BUDGET_ENDED } from '../../modules/usage/runner-spending.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import {
  actingFor,
  auditDetails,
  changeThread,
  COWORK_DOORS_SERVICE,
  endThread,
  enqueueReadOnce,
  enqueueResync,
  enqueueRoomLook,
  enqueueStop,
  enqueueTrusted,
  enqueueWatchdog,
  enqueueWork,
  goOn,
  HELD_MAX_MS,
  holdsMore,
  loseAccess,
  mayWork,
  RESYNC_JOB,
  RESYNC_WORKING_MS,
  rightsEnded,
  settleWork,
  START_OUTSIDE_FLAG,
  startDeadlineMs,
  STOP_JOB,
  TRUSTED_JOB,
  threadsEnv,
  WATCHDOG_JOB,
  WORK_ATTEMPTS,
  WORK_JOB,
  type CoworkThreadsEnv,
  type EndInput,
} from './service.ts'
import { forgetTask, hasEnded, heldThreads, isTokenRevoked, isUuid, readFiles, readTask, readThreadRow, ROOM_JOB, settleMessage, threadsWaitingForTrust, waitingMessages, waitsForTrust, wasTrusted, type MessageRow, type ThreadFile, type ThreadRow } from './store.ts'
import { PERSON_OFF_JOB } from './person-off.ts'
import { applyChange, type OutsideChange } from './sync.ts'

export const RUNNER_CALL_TIMEOUT_MS = 30_000
/** A job that says nothing for this long is not at the runner any more: the next one goes on. */
export const HOLD_MS = 15 * 60_000
/** Between two looks whether the repositories are there, or whether the runner has heard of a switch. */
const AGAIN_EVERY_MS = 5_000
/** A runner has heard of a switch after this long (it asks every 30 seconds): what it says then is so. */
export const SWITCH_HEARD_MS = 120_000
/** A thread that should work, on a runner that says nothing, ends after this long. */
export const SILENT_MS = 30 * 60_000
/** Messages that one job gives before it lets others work. */
const STEPS_PER_JOB = 50
/** Doors that show people the plan of a thread while it works: its runner tells the steps, which others would not read. */
export const PLAN_DOORS: ReadonlySet<CoworkThreadDoor> = new Set<CoworkThreadDoor>(['ticket', 'slack', 'teams'])

const detailOf = (err: unknown): string => {
  if (err instanceof RunnerCallError) return `${err.reason}${err.detail ? `:${err.detail}` : ''}`.slice(0, 200)
  if (err instanceof ApiError) return err.code
  return err instanceof Error ? err.name : 'error'
}

const inOrg = <T>(env: CoworkThreadsEnv, orgId: string, name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, fn, { name })

// ── what comes next ─────────────────────────────────────────────────────────

type Step = { kind: 'none' } | { kind: 'start'; row: ThreadRow; request: StartOutsideThreadRequest } | { kind: 'send'; row: ThreadRow; message: MessageRow; request: SendToOutsideThreadRequest }

const originOf = (row: Pick<ThreadRow, 'door'>, person: { id: string; name: string | null }, from: string | null, isService: boolean, url: string | null): OutsideOrigin => ({
  door: row.door,
  person: { id: person.id, name: person.name?.trim() || 'A person' },
  ...(from ? { from } : {}),
  ...(url ? { url } : {}),
  ...(isService ? { service: true } : {}),
})

const filesOf = (files: readonly ThreadFile[]) => (files.length > 0 ? { files: files.map((f) => ({ name: f.name, mediaType: f.mediaType, data: Buffer.from(f.bytes).toString('base64') })) } : {})

/** Looks at the thread again under its lock, and takes it for this job; `none`: there is nothing to do, or somebody else does it. */
async function nextStep(env: CoworkThreadsEnv, tx: OrgTx, threadId: string, jobId: string): Promise<Step> {
  let row = await readThreadRow(tx, threadId, { lock: true })
  if (!row || row.waitsFor === 'active_runs' || waitsForTrust(row)) return { kind: 'none' }
  if (row.workJob && row.workJob !== jobId && row.workJobAt && row.workJobAt.getTime() > env.now() - HOLD_MS) return { kind: 'none' }
  const rest = async (): Promise<Step> => {
    if (row!.workJob) await changeThread(env, tx, row!, { workJob: null, workJobAt: null })
    return { kind: 'none' }
  }
  if (hasEnded(row)) return rest()
  const end = async (input: EndInput): Promise<Step> => {
    await endThread(env, tx, row!, input)
    return { kind: 'none' }
  }
  const isNew = row.runnerThreadId === null
  const [message] = isNew ? [] : await waitingMessages(tx, row.id)
  if (!isNew && !message) {
    // it was to go on with a message that nobody may give any more: its runner knows how it stands
    if (row.state === 'queued' && row.waitsFor === null) await enqueueReadOnce(env, tx, row.id, 0)
    return rest()
  }
  if (row.workspaceGone) return end({ state: 'failed', code: 'workspace_gone', message: 'Its workspace was deleted.' })
  if (!row.actsFor || !(await mayWork(tx, row.workspaceId, row.actsFor))) {
    await loseAccess(env, tx, row)
    return { kind: 'none' }
  }
  if (isNew && (await isTokenRevoked(tx, row.tokenId))) return end({ state: 'stopped', code: 'access_lost', message: 'The API token that asked for it was revoked before it began.' })
  const flag = ([START_OUTSIDE_FLAG, 'cloud.tasks.start'] as const).find((key) => !env.flagEnabled(key, { orgId: tx.orgId, userId: row!.actsFor! }))
  if (flag) return end({ state: 'failed', code: 'feature_disabled', message: 'Work from outside the app is switched off.' })
  const held = { workJob: jobId, workJobAt: new Date(env.now()) }
  if (message) {
    if (!message.sentBy || !(await mayWork(tx, row.workspaceId, message.sentBy)) || (await isTokenRevoked(tx, message.tokenId))) {
      await settleMessage(tx, message.id, { state: 'refused', errorCode: 'access_lost' }, new Date(env.now()))
      return nextStep(env, tx, threadId, jobId)
    }
    const files = await readFiles(tx, row.id, message.id)
    row = await changeThread(env, tx, row, { ...held, waitsFor: null })
    return {
      kind: 'send',
      row,
      message,
      request: { ...originOf(message, { id: message.sentBy, name: message.sentByName }, message.fromName, message.isService, null), id: row.id, messageId: message.id, text: message.text!, ...filesOf(files) },
    }
  }
  if (!row.repository) return end({ state: 'failed', code: 'repository_gone', message: 'The repository is no longer connected to the organisation.' })
  const asked = await readTask(tx, row.id)
  if (!asked) return end({ state: 'failed', code: 'start_failed', message: 'It did not start.' })
  const files = await readFiles(tx, row.id, null)
  row = await changeThread(env, tx, row, { ...held, state: 'starting', waitsFor: null })
  return {
    kind: 'start',
    row,
    request: {
      ...originOf(row, { id: row.actsFor!, name: row.actsForName }, row.fromName, row.isService, row.fromUrl),
      id: row.id,
      title: row.title,
      task: asked.task,
      ...(asked.context.length > 0 ? { context: asked.context } : {}),
      ...filesOf(files),
      ...(asked.changes ? { changes: { baseCommit: asked.changes.baseCommit, patch: Buffer.from(asked.changes.patch).toString('base64') } } : {}),
      folder: await repositoryFolder(tx, row.workspaceId, { id: row.repositoryId!, fullName: row.repository! }),
      repository: row.repository!,
      ...(row.baseBranch ? { baseBranch: row.baseBranch, ...(row.ontoBase ? { ontoBase: true } : {}) } : {}),
      budgetUsd: row.budgetUsd,
      permissionMode: row.permissionMode,
      openPullRequest: row.openPullRequest,
      ...(row.sources ? { sources: row.sources } : {}),
      ...(PLAN_DOORS.has(row.door) ? { tellPlan: true } : {}),
      ...(row.measured ? { tellMeasured: true } : {}),
      // AUT-6: no secret besides these, and no command besides these and those that every thread that only reads may run
      ...(row.alarmRules ? { secrets: row.alarmRules.secrets, ...(row.alarmRules.looks ? { tellIncident: true, readCommands: row.alarmRules.readCommands } : {}) } : {}),
    },
  }
}

async function work(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = threadsEnv()
  const threadId = String(payload.threadId ?? '')
  const { orgId } = ctx
  if (!orgId || !isUuid(threadId)) return
  for (let n = 0; n < STEPS_PER_JOB && !ctx.signal.aborted; n++) {
    const step = await inOrg(env, orgId, 'cowork.threads.next_step', (tx) => nextStep(env, tx, threadId, ctx.jobId))
    if (step.kind === 'none' || !(await atRunner(env, ctx, step))) return
  }
  // there is more than one job should do at once
  await inOrg(env, orgId, 'cowork.threads.more', (tx) => letGo(env, tx, threadId, ctx.jobId, async () => enqueueWork(tx, threadId, `more:${Bun.randomUUIDv7()}`)))
}

/** The job is not at the runner any more, whatever comes of the thread. */
async function letGo(env: CoworkThreadsEnv, tx: OrgTx, threadId: string, jobId: string, then: (row: ThreadRow) => Promise<unknown>): Promise<void> {
  const row = await readThreadRow(tx, threadId, { lock: true })
  if (!row || row.workJob !== jobId) return
  await then(await changeThread(env, tx, row, { workJob: null, workJobAt: null }))
}

// ── at the runner ───────────────────────────────────────────────────────────

type AtRunner = Exclude<Step, { kind: 'none' }>

/** A place for the workspace; null: the thread waits in line, and a new job goes on with it. */
async function placeFor(env: CoworkThreadsEnv, ctx: JobContext, row: ThreadRow): Promise<Place | null> {
  try {
    return await placeOrRest(
      { db: env.db, now: env.now, logger: env.logger, line: env.line },
      row.orgId,
      row.workspaceId,
      {
        subject: outsideSubject(row.id),
        kind: 'cloud',
        rank: 2,
        userId: row.actsFor,
        resume: { kind: WORK_JOB, payload: { threadId: row.id }, maxAttempts: WORK_ATTEMPTS },
        reason: 'platform_call',
        actor: { type: 'system', id: `platform:${COWORK_DOORS_SERVICE}` },
      },
      async (tx) => {
        const current = await readThreadRow(tx, row.id, { lock: true })
        if (!current || hasEnded(current) || current.workJob !== ctx.jobId) return false
        await changeThread(env, tx, current, { state: 'queued', waitsFor: 'workspace', workJob: null, workJobAt: null })
        return true
      },
    )
  } catch (err) {
    if (err instanceof WorkspaceUnavailableError) throw new RunnerCallError('workspace_unavailable', `The workspace's runner is not available: ${err.reason}`, err.reason, { cause: err })
    throw err
  }
}

/** One step at the runner. True: look for the next one; false: this job is over. */
async function atRunner(env: CoworkThreadsEnv, ctx: JobContext, step: AtRunner): Promise<boolean> {
  let place: Place | null = null
  try {
    place = await placeFor(env, ctx, step.row)
    if (!place) return false
    const askedAt = performance.now()
    const answer = await call(env, step)
    // switched on here a moment ago: the runner hears of it with its next heartbeat
    const askedFor = step.kind === 'start' ? step.row.createdAt : step.message.createdAt
    if ((answer as { code?: unknown } | null)?.code === 'feature_disabled' && env.now() - askedFor.getTime() < SWITCH_HEARD_MS) {
      await comeBack(env, ctx, step, 'switch')
      ctx.log.info('The runner of a thread from outside does not know yet that such work is switched on', { event: 'cowork_threads.switch', thread_id: step.row.id, org_id: step.row.orgId, workspace_id: step.row.workspaceId, step: step.kind })
      return false
    }
    await (step.kind === 'start' ? started(env, ctx, step, answer as StartOutsideThreadResult, performance.now() - askedAt) : delivered(env, ctx, step, answer as SendToOutsideThreadResult))
    await place.began()
    return true
  } catch (err) {
    if (!(err instanceof RunnerCallError) && !(err instanceof ApiError)) throw err
    return callFailed(env, ctx, step, err)
  } finally {
    place?.stop()
  }
}

async function call(env: CoworkThreadsEnv, step: AtRunner): Promise<unknown> {
  const { row } = step
  const target: RunnerCallTarget = { orgId: row.orgId, workspaceId: row.workspaceId }
  const opts = { service: COWORK_DOORS_SERVICE, actingFor: actingFor(row, step.kind === 'send' ? step.message.sentBy : row.actsFor), timeoutMs: RUNNER_CALL_TIMEOUT_MS }
  const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
  try {
    return await env.runnerCalls.callRunner(target, step.kind === 'start' ? 'threads:startOutsideThread' : 'threads:sendToOutsideThread', [ws.id, step.request], opts)
  } catch (err) {
    if (err instanceof RunnerCallError && err.reason === 'runner_error' && /workspace not found/i.test(err.message)) forgetRunnerWorkspace(row.workspaceId)
    throw err
  }
}

const isRefusal = (code: unknown): code is OutsideThreadRefusal => typeof code === 'string' && (OUTSIDE_THREAD_REFUSALS as readonly string[]).includes(code)
const refusedWith = (answer: unknown): { code: CoworkThreadError; message: string } => {
  const { code, message } = (answer ?? {}) as { code?: unknown; message?: unknown }
  return { code: isRefusal(code) ? code : 'start_failed', message: typeof message === 'string' && message.trim() ? message : 'The runner did not take it.' }
}

/** How the thread stands, as the runner answered it. Null for an answer that this platform cannot read. */
function nowOf(answer: unknown): OutsideChange | null {
  const { success, data } = OutsideThreadChangedData.safeParse((answer as { now?: unknown } | null)?.now)
  return success ? data : null
}

async function started(env: CoworkThreadsEnv, ctx: JobContext, step: Extract<AtRunner, { kind: 'start' }>, answer: StartOutsideThreadResult, tookMs: number): Promise<void> {
  const { row } = step
  const now = nowOf(answer)
  if (!answer?.ok && refusedWith(answer).code === 'folder_not_trusted') return waitForTrust(env, ctx, row, tookMs)
  await inOrg(env, row.orgId, 'cowork.threads.started', async (tx) => {
    const current = await readThreadRow(tx, row.id, { lock: true })
    if (!current) return
    if (!answer?.ok || !now) {
      if (hasEnded(current)) return
      const { code, message } = refusedWith(answer)
      await endThread(env, tx, current, { state: 'failed', code, message })
      ctx.log.info('A thread from outside was refused by its runner', { event: 'cowork_threads.start_refused', thread_id: row.id, org_id: row.orgId, code })
      return
    }
    await forgetTask(tx, row.id)
    // a runner of before AUT-6 gave it every secret of the workspace; one of before CLI-2 lets it work without the changes that came along
    if ((row.alarmRules && !answer.keepsLimits) || (step.request.changes && !answer.hasChanges)) {
      const ended = await endThread(env, tx, current, { state: 'failed', code: 'workspace_too_old', message: 'Its workspace runs an older version. Restart the workspace, and start it again.' }, { runnerThreadId: now.threadId, runnerProjectId: now.projectId, runnerProjectSlug: now.projectSlug, stopAskedAt: new Date(env.now()) })
      return enqueueStop(env, tx, ended.id)
    }
    // applyChange also stops a thread that was stopped here, or whose person lost their right, while the runner was being reached
    const { row: after } = await applyChange(env, tx, row.workspaceId, now, { asAnswer: true })
    if (!after || hasEnded(current)) return
    await env.audit.record({ action: 'cowork_thread.started', orgId: tx.orgId, actor: { type: 'system', id: COWORK_DOORS_SERVICE }, target: { type: 'cowork_thread', id: row.id }, outcome: 'success', details: auditDetails(after) }, tx)
    const seconds = Math.max(0, env.now() - current.createdAt.getTime()) / 1000
    env.metrics.startSeconds.observe({}, seconds)
    ctx.log.info('A thread from outside works', { event: 'cowork_threads.started', thread_id: row.id, org_id: row.orgId, workspace_id: row.workspaceId, door: row.door, attempt: ctx.attempt, seconds })
  })
}

/** The runner may not work with the repository before the workspace's owner has looked at what it brings. */
async function waitForTrust(env: CoworkThreadsEnv, ctx: JobContext, { id, orgId, workspaceId, repository }: ThreadRow, tookMs: number): Promise<void> {
  const waits = await inOrg(env, orgId, 'cowork.threads.needs_trust', async (tx) => {
    const row = await readThreadRow(tx, id, { lock: true })
    if (!row || hasEnded(row) || row.workJob !== ctx.jobId) return false
    const text = `The workspace “${row.workspaceName}” has not worked with ${repository} yet. Its owner opens the workspace, looks at what the repository would run there, and trusts it. Then this thread starts by itself.`
    await changeThread(env, tx, row, { state: 'needs_you', question: { needs: 'trust', text, choices: [] }, waitsFor: null, pause: null, workJob: null, workJobAt: null })
    return true
  })
  if (!waits) return
  ctx.log.info('A thread from outside waits until its repository is trusted', { event: 'cowork_threads.needs_trust', thread_id: id, org_id: orgId, workspace_id: workspaceId })
  // trusted while the runner was being asked: whoever heard that found no thread that waits
  await inOrg(env, orgId, 'cowork.threads.trusted_meanwhile', async (tx) => {
    if (await wasTrusted(tx, workspaceId, repository!, tookMs + 1_000)) await enqueueTrusted(tx, workspaceId, repository!, `${id}:${ctx.jobId}`)
  })
}

/** Somebody's account was switched off: what works for them here ends, unless they are back by now. */
async function personOff(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const { userId } = payload as { userId?: string }
  if (!ctx.orgId || typeof userId !== 'string' || !isUuid(userId)) return
  await inOrg(threadsEnv(), ctx.orgId, 'cowork.threads.person_off', (tx) => rightsEnded(tx, [userId]))
}

async function trusted(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = threadsEnv()
  const { orgId } = ctx
  const { workspaceId, repository } = payload as { workspaceId?: string; repository?: string }
  if (!orgId || typeof workspaceId !== 'string' || !isUuid(workspaceId) || typeof repository !== 'string') return
  for (const id of await inOrg(env, orgId, 'cowork.threads.waiting_for_trust', (tx) => threadsWaitingForTrust(tx, workspaceId, repository))) {
    await inOrg(env, orgId, 'cowork.threads.goes_on', async (tx) => {
      await lockOrgHandoff(tx)
      const row = await readThreadRow(tx, id, { lock: true })
      if (!row || !waitsForTrust(row)) return
      if (!row.actsFor || !(await mayWork(tx, row.workspaceId, row.actsFor))) return void (await loseAccess(env, tx, row))
      const nowMs = env.now()
      // others may have taken its place, or the day's budget, while it waited
      const none = await noRoomFor(await handoffConfigOf(tx, env.config), tx, holdsMore(row, nowMs), nowMs)
      const after = await changeThread(env, tx, row, { state: 'queued', waitsFor: none ? 'active_runs' : null, question: null })
      await (none ? enqueueRoomLook(env, tx, id, 1) : goOn(env, tx, after, `trusted:${ctx.jobId}`))
      env.logger.info('A thread from outside goes on: its repository is trusted', { event: 'cowork_threads.trusted', thread_id: id, org_id: orgId, workspace_id: workspaceId, waited_ms: nowMs - row.stateAt.getTime() })
    })
  }
}

async function delivered(env: CoworkThreadsEnv, ctx: JobContext, step: Extract<AtRunner, { kind: 'send' }>, answer: SendToOutsideThreadResult): Promise<void> {
  const { row, message } = step
  const now = nowOf(answer)
  await inOrg(env, row.orgId, 'cowork.threads.delivered', async (tx) => {
    const current = await readThreadRow(tx, row.id, { lock: true })
    if (!current) return
    const at = new Date(env.now())
    if (!answer?.ok || !now) {
      const { code, message: why } = refusedWith(answer)
      await settleMessage(tx, message.id, { state: 'refused', errorCode: code }, at)
      if (!hasEnded(current)) await endThread(env, tx, current, { state: 'failed', code, message: why })
      ctx.log.info('A message from outside was refused by the runner', { event: 'cowork_threads.message_refused', thread_id: row.id, message_id: message.id, org_id: row.orgId, code })
      return
    }
    await settleMessage(tx, message.id, { state: 'taken', how: answer.how }, at)
    await settleWork(tx, row.id, message.id)
    await applyChange(env, tx, row.workspaceId, now, { asAnswer: true, goesOn: answer.how !== 'budget' && answer.how !== 'again' })
    ctx.log.info('A message from outside was given to its thread', { event: 'cowork_threads.message_taken', thread_id: row.id, message_id: message.id, org_id: row.orgId, how: answer.how })
  })
}

/** PLT-07's reasons for which a workspace does not start for good. */
const WAKE_REFUSED: Readonly<Record<string, string>> = {
  owner_left: 'The owner of the workspace left the organisation: an admin has to transfer it.',
  suspended: 'The organisation is suspended.',
  feature_disabled: 'Starting workspaces is switched off.',
  no_provider: 'This installation runs no workspaces.',
}

/** How a failed call ends the thread, or null when it is tried again. */
export function endForCallError(err: unknown): EndInput | null {
  if (err instanceof ApiError) return { state: 'failed', code: 'runner_unavailable', message: 'The workspace could not be started.' }
  if (!(err instanceof RunnerCallError)) return null
  if (err.reason === 'workspace_unavailable') {
    if (err.detail === 'quota') return { state: 'failed', code: 'quota_exceeded', message: 'The plan of the organisation does not allow another workspace to run now.' }
    if (err.detail === 'deleted' || err.detail === 'not_found') return { state: 'failed', code: 'workspace_gone', message: 'Its workspace was deleted.' }
    const why = err.detail ? WAKE_REFUSED[err.detail] : undefined
    return why ? { state: 'failed', code: 'workspace_unavailable', message: why } : null
  }
  if (err.detail === BUDGET_ENDED) return { state: 'failed', code: 'quota_exceeded', message: 'A budget in money is used up: that of the organisation, or that of the person whom it works for.' }
  // an image from before this part: it goes once the workspace was stopped and started
  if (err.reason === 'refused' || /unknown channel|no handler/i.test(err.message)) return { state: 'failed', code: 'workspace_too_old', message: 'The workspace runs an older version that cannot do this yet. Stop it, start it, and try again.' }
  if (err.reason === 'runner_error') return { state: 'failed', code: 'start_failed', message: 'The workspace answered with an error.' }
  return null
}

/** The thread is looked at again in some seconds, without using up the attempts of this job. */
const comeBack = (env: CoworkThreadsEnv, ctx: JobContext, { row }: AtRunner, why: 'cloning' | 'switch') =>
  inOrg(env, row.orgId, `cowork.threads.${why}`, (tx) => letGo(env, tx, row.id, ctx.jobId, () => enqueueWork(tx, row.id, `${why}:${Bun.randomUUIDv7()}`, new Date(env.now() + AGAIN_EVERY_MS))))

async function callFailed(env: CoworkThreadsEnv, ctx: JobContext, step: AtRunner, err: unknown): Promise<false> {
  const { row } = step
  const detail = detailOf(err)
  const line = { thread_id: row.id, org_id: row.orgId, workspace_id: row.workspaceId, step: step.kind, attempt: ctx.attempt, detail }
  if (err instanceof RunnerCallError && err.detail === 'starting') {
    await comeBack(env, ctx, step, 'cloning')
    ctx.log.info('A thread from outside waits for the first clone of its workspace', { event: 'cowork_threads.cloning', ...line })
    return false
  }
  const end = endForCallError(err) ?? (ctx.attempt >= ctx.maxAttempts ? { state: 'failed' as const, code: 'runner_unavailable' as const, message: 'The workspace did not start or answer in time.' } : null)
  if (!end) {
    ctx.log.info('The runner of a thread from outside could not be reached, trying again', { event: 'cowork_threads.retry', ...line })
    throw err
  }
  await inOrg(env, row.orgId, 'cowork.threads.call_failed', async (tx) => {
    const current = await readThreadRow(tx, row.id, { lock: true })
    if (!current || hasEnded(current) || current.workJob !== ctx.jobId) return
    const after = await endThread(env, tx, current, end)
    // it may be there all the same, with more to tell than that a message did not arrive
    if (after.runnerThreadId) await enqueueReadOnce(env, tx, after.id, RESYNC_WORKING_MS)
  })
  ctx.log.warn('The runner of a thread from outside could not be reached', { event: 'cowork_threads.unavailable', ...line, error_code: end.code })
  return false
}

// ── stop ────────────────────────────────────────────────────────────────────

async function stop(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = threadsEnv()
  const threadId = String(payload.threadId ?? '')
  const { orgId } = ctx
  if (!orgId || !isUuid(threadId)) return
  const row = await inOrg(env, orgId, 'cowork.threads.stop_read', (tx) => readThreadRow(tx, threadId))
  if (!row?.stopAskedAt || !row.runnerThreadId || !row.runnerProjectId || row.workspaceGone) return
  const target = { orgId, workspaceId: row.workspaceId }
  const opts = { service: COWORK_DOORS_SERVICE, actingFor: actingFor(row, row.stoppedBy ?? row.actsFor), wake: false, timeoutMs: RUNNER_CALL_TIMEOUT_MS }
  try {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
    await env.runnerCalls.callRunner(target, 'threads:stopThread', [ws.id, row.runnerProjectId, row.runnerThreadId], opts)
  } catch (err) {
    ctx.log.info('A runner was not told to stop a thread from outside', { event: 'cowork_threads.stop_unsent', thread_id: row.id, org_id: orgId, attempt: ctx.attempt, detail: detailOf(err) })
    // a runner that sleeps runs no thread: when it wakes and goes on with this one, its event has it stopped
    if (err instanceof RunnerCallError && (err.reason === 'workspace_unavailable' || err.reason === 'refused' || err.reason === 'runner_error')) return
    throw err
  }
  await inOrg(env, orgId, 'cowork.threads.stopped', async (tx) => {
    const current = await readThreadRow(tx, threadId, { lock: true })
    // asked again meanwhile: that one has its own job
    if (current?.stopAskedAt?.getTime() === row.stopAskedAt!.getTime()) await changeThread(env, tx, current, { stopAskedAt: null })
  })
}

// ── watchdog ────────────────────────────────────────────────────────────────

async function watchdog(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = threadsEnv()
  const threadId = String(payload.threadId ?? '')
  const { orgId } = ctx
  if (!orgId || !isUuid(threadId)) return
  await inOrg(env, orgId, 'cowork.threads.watchdog', async (tx) => {
    const row = await readThreadRow(tx, threadId, { lock: true })
    if (!row || row.waitsFor === 'active_runs' || !(row.state === 'starting' || (row.state === 'queued' && row.waitsFor !== 'threads'))) return
    // the time counts from its last place: in the line it does not run
    const since = Math.max((await timeSinceLine(tx, outsideSubject(threadId), new Date(env.now())))?.getTime() ?? 0, row.stateAt.getTime())
    if (since + startDeadlineMs(env) > env.now()) return enqueueWatchdog(tx, threadId, since + startDeadlineMs(env), ctx.jobId)
    // what the runner may have begun all the same is stopped when it says so; one that only did not get a message stays as it is
    await endThread(env, tx, row, { state: 'failed', code: 'runner_unavailable', message: 'The workspace did not start or answer in time.' }, row.runnerThreadId ? {} : { stopAskedAt: new Date(env.now()) })
    ctx.log.warn('A thread from outside did not start in time', { event: 'cowork_threads.start_timeout', thread_id: threadId, org_id: orgId })
  })
}

// ── resync ──────────────────────────────────────────────────────────────────

/** The thread in what `threads:getProject` answered; null: the project is there, and the thread is not. */
function changeIn(project: unknown, threadId: string, at: Date): OutsideChange | null {
  const p = project as { id?: unknown; slug?: unknown; config?: { id?: unknown; slug?: unknown }; threads?: unknown } | null
  const id = p?.id ?? p?.config?.id
  const slug = p?.slug ?? p?.config?.slug
  const thread = Array.isArray(p?.threads) ? p.threads.find((t) => (t as { id?: unknown } | null)?.id === threadId) : undefined
  if (!thread || typeof id !== 'string' || typeof slug !== 'string') return null
  const { success, data } = OutsideThreadChangedData.safeParse(outsideThreadChange({ id, slug }, thread as Parameters<typeof outsideThreadChange>[1], at))
  return success ? data : null
}

async function resync(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = threadsEnv()
  const threadId = String(payload.threadId ?? '')
  const isOnce = payload.once === true
  const { orgId } = ctx
  if (!orgId || !isUuid(threadId)) return
  const row = await inOrg(env, orgId, 'cowork.threads.resync_read', async (tx) => {
    const found = await readThreadRow(tx, threadId, { lock: true })
    if (!found || !found.isFollowed || (hasEnded(found) && !isOnce)) return null
    if (found.workspaceGone) {
      if (!hasEnded(found)) await endThread(env, tx, found, { state: 'failed', code: 'workspace_gone', message: 'Its workspace was deleted.' })
      return null
    }
    if (!found.actsFor || !(await mayWork(tx, found.workspaceId, found.actsFor))) {
      await loseAccess(env, tx, found)
      return null
    }
    return found
  })
  if (!row) return
  const quietSince = Math.max((row.heardAt ?? row.startedAt ?? row.createdAt).getTime(), row.stateAt.getTime())
  if (row.runnerThreadId && row.runnerProjectId && (isOnce || env.now() - quietSince >= RESYNC_WORKING_MS)) {
    const target = { orgId, workspaceId: row.workspaceId }
    const opts = { service: COWORK_DOORS_SERVICE, actingFor: actingFor(row), wake: false, timeoutMs: RUNNER_CALL_TIMEOUT_MS }
    try {
      const at = new Date(env.now())
      const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
      const project = await env.runnerCalls.callRunner(target, 'threads:getProject', [ws.id, row.runnerProjectId], opts)
      const change = changeIn(project, row.runnerThreadId, at)
      await inOrg(env, orgId, 'cowork.threads.resync_apply', async (tx) => {
        if (change) return void (await applyChange(env, tx, row.workspaceId, change, { readAfter: row.lastEventAt }))
        const current = await readThreadRow(tx, threadId, { lock: true })
        if (current && !hasEnded(current)) await endThread(env, tx, current, { state: 'failed', code: 'thread_gone', message: 'The thread was deleted in the app.' })
      })
      ctx.log.info('A thread from outside was read again', { event: 'cowork_threads.resynced', thread_id: threadId, org_id: orgId, found: change !== null })
    } catch (err) {
      ctx.log.info('A thread from outside could not be read again', { event: 'cowork_threads.resync_failed', thread_id: threadId, org_id: orgId, detail: detailOf(err) })
      // one that waits for a person, or for money, needs no runner; one that should work does nothing without it
      if (row.pause !== 'ai_budget' && env.now() - quietSince >= SILENT_MS) {
        await inOrg(env, orgId, 'cowork.threads.silent', async (tx) => {
          const current = await readThreadRow(tx, threadId, { lock: true })
          if (!current || !(current.state === 'working' || current.waitsFor === 'threads') || current.heardAt?.getTime() !== row.heardAt?.getTime()) return
          await endThread(env, tx, current, { state: 'failed', code: 'silent', message: 'Its workspace stopped answering. Send a message to go on with it.' })
        })
      }
    }
  }
  if (isOnce) return
  await inOrg(env, orgId, 'cowork.threads.resync_next', async (tx) => {
    const current = await readThreadRow(tx, threadId)
    if (current && !hasEnded(current) && current.isFollowed) await enqueueResync(env, tx, current, { every: Number(payload.every) || 0, n: Number(payload.n) || 0 })
  })
}

// ── a place ─────────────────────────────────────────────────────────────────

/** The most held threads that one look goes through; the ones behind them have their own look every ten minutes. */
const HELD_AT_ONCE = 200

async function room(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = threadsEnv()
  const { orgId } = ctx
  if (!orgId) return
  const ids = await inOrg(env, orgId, 'cowork.threads.held', (tx) => heldThreads(tx, HELD_AT_ONCE))
  for (const id of ids) {
    const isFull = await inOrg(env, orgId, 'cowork.threads.room', async (tx) => {
      await lockOrgHandoff(tx)
      const row = await readThreadRow(tx, id, { lock: true })
      if (row?.state !== 'queued' || row.waitsFor !== 'active_runs') return false
      const nowMs = env.now()
      if (nowMs - row.stateAt.getTime() >= HELD_MAX_MS) {
        await endThread(env, tx, row, { state: 'failed', code: 'quota_exceeded', message: 'It found no place among the threads of the organisation for seven days.' })
        return false
      }
      const none = await noRoomFor(await handoffConfigOf(tx, env.config), tx, holdsMore(row, nowMs), nowMs)
      if (none) return none.heldBy === 'active_runs'
      await goOn(env, tx, await changeThread(env, tx, row, { waitsFor: null }), `room:${nowMs}`)
      env.logger.info('A thread from outside got its place', { event: 'cowork_threads.got_place', thread_id: id, org_id: orgId, waited_ms: nowMs - row.stateAt.getTime() })
      return false
    })
    if (isFull) break
  }
  const { threadId, n } = payload
  if (typeof threadId !== 'string' || !isUuid(threadId)) return
  await inOrg(env, orgId, 'cowork.threads.room_next', async (tx) => {
    const row = await readThreadRow(tx, threadId)
    if (row?.state === 'queued' && row.waitsFor === 'active_runs') await enqueueRoomLook(env, tx, threadId, (Number.isInteger(n) ? Number(n) : 1) + 1)
  })
}

/** Reaching a runner may take minutes: these jobs leave half of the worker to the others. */
const AT_RUNNERS: JobPlaces = { most: (concurrency) => Math.max(1, Math.ceil(concurrency / 2)), isInTurn: true, isWaiting: true }

export function registerCoworkThreadJobs(registry: JobRegistry): void {
  const sample = '01a2273d-97a2-7000-9e62-918f72541c99'
  const add = (kind: string, samplePayload: Record<string, unknown>, maxAttempts: number, handler: typeof work, places?: JobPlaces) => {
    if (!registry.has(kind)) registry.register(kind, { samplePayload, maxAttempts, handler, ...(places ? { places } : {}) })
  }
  add(WORK_JOB, { threadId: sample }, WORK_ATTEMPTS, work, AT_RUNNERS)
  add(STOP_JOB, { threadId: sample }, 5, stop)
  add(WATCHDOG_JOB, { threadId: sample, deadline: 1_764_000_000_000 }, 3, watchdog)
  add(TRUSTED_JOB, { workspaceId: sample, repository: 'acme/shop' }, 5, trusted)
  add(PERSON_OFF_JOB, { userId: sample }, 5, personOff)
  add(RESYNC_JOB, { threadId: sample, every: 600_000, n: 2_940_000 }, 3, resync)
  add(ROOM_JOB, { orgId: sample, threadId: sample, n: 1 }, 3, room)
}
