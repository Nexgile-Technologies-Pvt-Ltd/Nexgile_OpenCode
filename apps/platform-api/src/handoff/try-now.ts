/**
 * **Try now** (QAL-1): a run whose AI model did not answer waits, and asks again by itself: after a quarter of a minute, a minute and
 * four, or, at a limit of the provider, after up to an hour. Whoever knows that the bill is paid or that the limit is over does not
 * wait for that: the thread is told to go on now, as somebody does who writes to it in the workspace, and a message of a person ends
 * the wait there (`threads:sendToThread`).
 *
 * Who: whoever may change the work item and work in the run's workspace, as for `askForChange`. Nothing of the run is written here:
 * what the thread does next comes back as its own report (sync.ts). It wakes no workspace, since one that waits is awake.
 */
import type { OrgTx } from '@nexgile/db'
import { cloudRunAiWait } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { workspaceRoleFor } from '../modules/runners/access.ts'
import { runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'
import { checkWorkspace, HANDOFF_SERVICE, type HandoffEnv } from './service.ts'
import { readRun, type RunRow } from './store.ts'

/** What the thread reads: true for one that waits, and harmless for one that began again a moment before. */
export const TRY_NOW_WORDS = 'Go on now: somebody who follows this run says that the AI model can be asked again.'

const CALL_TIMEOUT_MS = 10_000

/** One whose budget is used up asks by itself when somebody raises it, and its workspace may sleep until then. */
const waits = (run: RunRow): boolean => !['ai_budget', null].includes(cloudRunAiWait(run)) && run.threadId !== null && run.runnerProjectId !== null

/** Whether `userId`, who may change the item, can have the model asked now. */
export async function mayTryNow(tx: OrgTx, run: RunRow, userId: string): Promise<boolean> {
  if (!waits(run)) return false
  const role = await workspaceRoleFor(tx, run.workspaceId, userId)
  return role === 'owner' || role === 'editor'
}

/** The run, for somebody who may have its model asked; one that waits no more is there for whoever may change its item. */
export async function runToTryNow(tx: OrgTx, runId: string, userId: string): Promise<RunRow> {
  const run = await readRun(tx, runId)
  if (!run) throw new ApiError('not_found')
  if (waits(run)) await checkWorkspace(tx, run.workspaceId, userId)
  return run
}

/** Tells the thread to go on. False: the run waits no more, and nothing was told. */
export async function tellToTryNow(env: HandoffEnv, run: RunRow, userId: string): Promise<boolean> {
  if (!waits(run)) return false
  const target = { orgId: run.orgId, workspaceId: run.workspaceId }
  const opts = { service: HANDOFF_SERVICE, actingFor: { userId }, wake: false, timeoutMs: CALL_TIMEOUT_MS }
  try {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
    await env.runnerCalls.callRunner(target, 'threads:sendToThread', [ws.id, run.runnerProjectId, run.threadId, TRY_NOW_WORDS], opts)
  } catch (err) {
    const reason = (err as { reason?: string }).reason ?? 'error'
    env.logger.info('Cloud run: the thread was not told to try again now', { event: 'handoff.try_now_unsent', run_id: run.id, org_id: run.orgId, reason })
    throw new ApiError('unavailable', 'The workspace of this run did not answer. The run tries again by itself.', { details: { reason }, cause: err })
  }
  env.logger.info('Cloud run: a person had its AI model asked again', { event: 'handoff.try_now', run_id: run.id, org_id: run.orgId, wait: run.errorCode })
  return true
}
