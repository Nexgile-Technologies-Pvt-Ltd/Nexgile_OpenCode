/**
 * How a thread from outside stands, as its runner tells it (DOR-1): the event `outside_thread.changed`, the answer to a start or
 * a message, and what is read again when nothing came for a while. All three go through `applyChange`.
 *
 * - The organisation and the workspace are those of the runner's credential, never the event's: a thread of another workspace is
 *   ignored and logged.
 * - An older change than the last one that was taken says nothing any more: both have the runner's time. What was read again has none of
 *   its own, and counts unless an event came while it was read.
 * - With each change the person's right is looked at again: a thread whose person may no longer work there is stopped.
 * - A thread that was stopped here goes on being stopped until its runner heard of it. After that somebody in the app may go on with
 *   it: then it is working again, for everybody who follows it.
 * - While a message is on its way, the end or the question of before is no news. A thread that ends before a message reached it that was
 *   sent while it worked goes on with it; when a person stopped it, the message is given back.
 */
import type { OrgTx } from '@nexgile/db'
import type { CoworkThreadError, CoworkThreadState } from '@nexgile/platform-client'
import type { OutsideThreadChangedData } from '@nexgile/platform-client/internal'
import { isWorkItemWaitReason } from '@nexgile/shared/threads/work-items'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { redactSecretsInMarkdown } from '@nexgile/shared/utils/redaction-in-markdown'
import type { z } from 'zod'
import { shownReport } from '../../incidents/clean.ts'
import { registerRunnerEventSink } from '../../modules/runners/event-sinks.ts'
import { changeThread, configuredThreadsEnv, enqueueStop, enqueueTrusted, goOn, loseAccess, mayWork, refuseWaiting, type CoworkThreadsEnv } from './service.ts'
import { hasEnded, isUuid, readThreadRow, waitingMessages, type ThreadPatch, type ThreadRow } from './store.ts'

export type OutsideChange = z.infer<typeof OutsideThreadChangedData>
export type ApplyResult = 'applied' | 'unknown_thread' | 'wrong_workspace' | 'older' | 'not_followed' | 'stopped_here'

/** The states of a thread in its workspace, as the platform and its doors call them. */
export const STATES: Readonly<Record<OutsideChange['state'], CoworkThreadState>> = {
  queued: 'queued',
  working: 'working',
  needs_you: 'needs_you',
  blocked: 'needs_you',
  finished: 'finished',
  resolved: 'finished',
  failed: 'failed',
  stopped: 'stopped',
}

const STOPPED: Readonly<Record<string, { code: CoworkThreadError; message: string }>> = {
  person: { code: 'stopped_by_person', message: 'A person stopped it in the app.' },
  cost_limit: { code: 'budget_reached', message: 'It reached its budget.' },
  app_closed: { code: 'thread_stopped', message: 'Its workspace stopped. It goes on when the workspace starts again.' },
  coordinator: { code: 'thread_stopped', message: 'The coordinator of its workstream stopped it.' },
}

/** Why a thread has this end; null for one that finished. */
function errorOf(state: CoworkThreadState, change: OutsideChange): { code: CoworkThreadError; message: string } | null {
  if (state === 'failed') return { code: 'thread_failed', message: 'It failed. Its last report and its page say more.' }
  if (state === 'stopped') return STOPPED[change.stopReason ?? ''] ?? { code: 'thread_stopped', message: 'It was stopped.' }
  return null
}

const text = (value: string | undefined): string | null => (value ? redactSecretsInMarkdown(value) : null)
const words = (value: string | null): string | null => (value === null ? null : redactSecretsInText(value))

export interface ApplyOptions {
  /** The runner's answer to a call of this moment, and not something that came by itself. */
  asAnswer?: boolean
  /** It took a message and goes on, also when its state does not say so yet. */
  goesOn?: boolean
  /** It was read again: the `lastEventAt` of the thread before that. The time in `change` is this server's, and not the runner's. */
  readAfter?: Date | null
}

export async function applyChange(env: CoworkThreadsEnv, tx: OrgTx, workspaceId: string, change: OutsideChange, opts: ApplyOptions = {}): Promise<{ result: ApplyResult; row: ThreadRow | null }> {
  const row = isUuid(change.outsideId) ? await readThreadRow(tx, change.outsideId, { lock: true }) : null
  if (!row) return { result: 'unknown_thread', row: null }
  if (row.workspaceId !== workspaceId.toLowerCase()) return { result: 'wrong_workspace', row: null }
  if (row.runnerThreadId && row.runnerThreadId !== change.threadId) return { result: 'unknown_thread', row }
  const isRead = opts.readAfter !== undefined
  const at = isRead ? row.lastEventAt : new Date(change.at)
  if (isRead ? row.lastEventAt?.getTime() !== opts.readAfter?.getTime() : row.lastEventAt !== null && at!.getTime() < row.lastEventAt.getTime()) return { result: 'older', row }
  const known: ThreadPatch = {
    runnerThreadId: change.threadId,
    runnerProjectId: change.projectId,
    runnerProjectSlug: change.projectSlug,
    lastEventAt: at,
    heardAt: new Date(env.now()),
    spentUsd: Math.max(0, Math.round(change.spentUsd * 10_000) / 10_000),
    costKnown: change.withoutPrice !== true,
    // it grows with the approval of a person in the app, and never here
    ...(change.budgetUsd !== undefined && change.budgetUsd > row.budgetUsd ? { budgetUsd: Math.min(Math.round(change.budgetUsd * 100) / 100, 99_999_999) } : {}),
    ...(change.branch ? { branch: change.branch } : {}),
    ...(change.pr ? { pullRequest: change.pr } : {}),
    // only onto the branch that it was sent to
    ...(change.landed && row.ontoBase && change.landed.branch === row.baseBranch ? { landedCommit: change.landed.commit } : {}),
    ...(change.report ? { report: text(change.report) } : {}),
    ...(change.plan ? { plan: change.plan.map((step) => ({ ...step, text: redactSecretsInMarkdown(step.text) })) } : {}),
    // AUT-6: only of one that was started to look into an alarm
    ...(change.incident && row.alarmRules?.looks ? { incident: shownReport(change.incident) } : {}),
    // SCN-5: only of one that was asked for the numbers of its repair
    ...(change.measured && row.measured ? { measured: change.measured.map((one) => ({ ...one, of: words(one.of), by: words(one.by), missing: words(one.missing) })) } : {}),
  }
  if (!row.isFollowed) {
    // nobody hears of it any more; one that was to be stopped and works all the same is told again
    if (row.stopAskedAt && isRunning(change.state)) await tellAgain(env, tx, row, change)
    return { result: 'not_followed', row }
  }
  if (!row.actsFor || !(await mayWork(tx, row.workspaceId, row.actsFor))) return { result: 'applied', row: await loseAccess(env, tx, await changeThread(env, tx, row, known)) }
  if (row.stopAskedAt) {
    const after = await changeThread(env, tx, row, isRunning(change.state) ? known : { ...known, stopAskedAt: null })
    if (isRunning(change.state)) await enqueueStop(env, tx, row.id)
    return { result: 'stopped_here', row: after }
  }

  let state = STATES[change.state]
  if (opts.goesOn && (state === 'finished' || state === 'failed' || state === 'stopped' || state === 'needs_you') && !stillAsks(change)) state = 'working'
  const isOnItsWay = !opts.asAnswer && row.state === 'queued' && row.waitsFor !== 'threads' && row.runnerThreadId !== null && state !== 'working' && (await waitingMessages(tx, row.id)).length > 0
  // one that waits for a place here goes on only when it has one, or when somebody goes on with it in the app
  if (isOnItsWay || (row.waitsFor === 'active_runs' && state !== 'working')) return { result: 'applied', row: await changeThread(env, tx, row, known) }
  const error = errorOf(state, change)
  const waiting = state === 'finished' || state === 'failed' || state === 'stopped' ? await waitingMessages(tx, row.id) : []
  if (waiting.length > 0) {
    if (error?.code === 'stopped_by_person') await refuseWaiting(env, tx, row.id, error.code)
    else {
      const after = await changeThread(env, tx, row, { ...known, state: 'queued', waitsFor: null, pause: null, question: null })
      await goOn(env, tx, after, `ended:${change.at}`, waiting)
      return { result: 'applied', row: after }
    }
  }
  const pause = state === 'working' && isWorkItemWaitReason(change.stopReason) ? change.stopReason : null
  const after = await changeThread(env, tx, row, {
    ...known,
    state,
    isSettled: change.state === 'resolved' || change.changedNothing === true,
    waitsFor: state === 'queued' ? 'threads' : null,
    pause,
    question: state === 'needs_you' ? { needs: change.question?.needs ?? 'approval', text: text(change.question?.text) ?? 'It waits for a person in the app.', choices: (change.question?.choices ?? []).map(redactSecretsInMarkdown) } : null,
    errorCode: error?.code ?? null,
    errorMessage: error?.message ?? null,
    // who pressed Stop in the app is said there
    ...(state === 'stopped' ? {} : { stoppedBy: null }),
    ...(state === 'working' || state === 'needs_you' || state === 'finished' ? { startedAt: row.startedAt ?? new Date(env.now()) } : {}),
  })
  return { result: 'applied', row: after }
}

const isRunning = (state: OutsideChange['state']): boolean => state === 'working' || state === 'queued' || state === 'needs_you' || state === 'blocked'
/** It took the message, and still needs a person in the app for something else. */
const stillAsks = (change: OutsideChange): boolean => change.state === 'needs_you' && change.question !== undefined && change.question.needs !== 'question' && change.question.needs !== 'blocked'

/** A thread that was stopped for good, and whose runner did not hear of it. */
async function tellAgain(env: CoworkThreadsEnv, tx: OrgTx, row: ThreadRow, change: OutsideChange): Promise<void> {
  if (!hasEnded(row)) return
  await changeThread(env, tx, row, { runnerThreadId: change.threadId, runnerProjectId: change.projectId, runnerProjectSlug: change.projectSlug })
  await enqueueStop(env, tx, row.id)
}

/** The sinks of `outside_thread.changed` and `repository.trusted` (main.ts, once per process). Without a configured environment events are only stored. */
export function registerCoworkThreadsEventSink(): () => void {
  const trusted = registerRunnerEventSink(['repository.trusted'], async (event, ctx) => {
    if (configuredThreadsEnv()) await enqueueTrusted(ctx.tx, ctx.workspaceId, String(event.data.repository), event.id)
  })
  const changed = registerRunnerEventSink(['outside_thread.changed'], async (event, ctx) => {
    const env = configuredThreadsEnv()
    if (!env) return
    const change = event.data as unknown as OutsideChange
    const { result } = await applyChange(env, ctx.tx, ctx.workspaceId, change)
    env.metrics.events.inc({ result })
    if (result === 'applied') return
    env.logger.info('An event of a thread from outside changed nothing', { event: 'cowork_threads.event_ignored', reason: result, event_id: event.id, org_id: ctx.orgId, workspace_id: ctx.workspaceId, thread_id: isUuid(change.outsideId) ? change.outsideId : null })
  })
  return () => {
    trusted()
    changed()
  }
}
