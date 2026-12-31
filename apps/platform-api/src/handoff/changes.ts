/**
 * **Ask for a change** (CWK-2): a person who read what a run made writes what should be different, and the run goes on. It is the
 * same run, in the same thread, on the same branch and pull request; the change begins its next round, with steps of its own.
 *
 * `askForChange` in one transaction, under the organisation's hand-off lock: the kill switches, who may (the item's editors who may
 * work in the run's workspace, because the thread works there as the person who started it), whether the run takes a change
 * (`changeRefusal`), that no other run of its items is going, then the round, its steps, the words, and the dispatch job, as for a
 * new run. So it waits for room as one does, wakes a workspace that sleeps, is tried again when the workspace does not answer, and
 * ends with the same words when it cannot start. `dispatcher.ts` gives the thread the words instead of a task.
 *
 * The words look like a comment and are treated as one: refused when they look like they hold a credential, and
 * under the organisation's rule for personal data.
 */
import type { OrgTx } from '@nexgile/db'
import { sqlState } from '@nexgile/db'
import { CLOUD_RUN_STEP_LIMITS } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { handoffConfigOf } from '../agent-limits/limits.ts'
import { ApiError } from '../http/errors.ts'
import { enforceText } from '../knowledge/personal-data/texts.ts'
import { workspaceRoleFor } from '../modules/runners/access.ts'
import type { SpecsRequestMeta } from '../specs/activity.ts'
import { readItemsByIds } from '../specs/work-items/records.ts'
import { lockOrgHandoff, noRoomFor } from './limits.ts'
import { checkMayWait, checkWorkspace, enqueueRunJobs, enqueueWaitingCheck, runActive, runAuditDetails, runTarget, type HandoffEnv } from './service.ts'
import { makeSteps } from './steps.ts'
import { activeRunOfItem, isFinal, itemIdsOf, itemKeyOf, readRun, type RunRow } from './store.ts'
import { requireBudget } from '../modules/usage/budget-gate.ts'

/** Why a run takes no change: it has no steps (an old one, or one that only reads), its thread is gone, its pull request is merged, or it had as many rounds as may be. */
export type ChangeRefusal = 'no_steps' | 'no_thread' | 'merged' | 'rounds'

/** The state of the run's pull request as its thread last said it (`changeKey` of sync.ts). */
const pullRequestState = (run: Pick<RunRow, 'syncKey'>): string => run.syncKey?.split('|')[2] ?? ''

export function changeRefusal(run: Pick<RunRow, 'steps' | 'threadId' | 'runnerProjectId' | 'workspaceName' | 'syncKey' | 'round' | 'requestedBy' | 'errorCode'>): ChangeRefusal | null {
  if (run.steps.length === 0) return 'no_steps'
  if (!run.threadId || !run.runnerProjectId || run.workspaceName === null || !run.requestedBy || run.errorCode === 'thread_gone') return 'no_thread'
  if (pullRequestState(run) === 'merged') return 'merged'
  return run.round >= CLOUD_RUN_STEP_LIMITS.rounds ? 'rounds' : null
}

const CLOSED = new Set(['done', 'canceled'])

/** Whether `userId`, who may change the item, can ask for a change now. The route says why when they cannot. */
export async function mayAskForChange(tx: OrgTx, run: RunRow, userId: string): Promise<boolean> {
  if (!isFinal(run.status) || changeRefusal(run) !== null || (run.moreItems.length === 0 && CLOSED.has(run.itemStatus ?? 'done'))) return false
  const role = await workspaceRoleFor(tx, run.workspaceId, userId)
  return role === 'owner' || role === 'editor'
}

const REFUSED: Readonly<Record<ChangeRefusal, string>> = {
  no_steps: 'This run takes no changes: start a new one.',
  no_thread: 'The conversation of this run is no longer in the workspace: start a new one.',
  merged: "This run's pull request is merged: start a new run for what is still to change.",
  rounds: `This run was asked for ${CLOUD_RUN_STEP_LIMITS.rounds - 1} changes, which is the most: start a new one.`,
}

export interface AskForChangeInput {
  runId: string
  text: string
  userId: string
  meta?: SpecsRequestMeta
}

export async function askForChange(env: HandoffEnv, tx: OrgTx, input: AskForChangeInput): Promise<RunRow> {
  for (const flag of ['specs.run_in_cloud', 'specs.run_steps'] as const) {
    if (!env.flagEnabled(flag, { orgId: tx.orgId, userId: input.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag } })
  }
  const written = input.text.trim()
  const secret = findSecretsInContent(written)[0]
  if (secret) throw new ApiError('secret_in_comment', `The change looks like it holds a credential (${secret.label}); it was not sent.`, { details: { rule: secret.rule } })
  // the run before the organisation's hand-off lock, as `lookAgain` of stories.ts takes them
  const run = await readRun(tx, input.runId, { lock: true })
  if (!run) throw new ApiError('not_found')
  if (!isFinal(run.status)) throw runActive(run)
  const refusal = changeRefusal(run)
  if (refusal) throw new ApiError('run_takes_no_change', REFUSED[refusal], { details: { reason: refusal } })
  await checkWorkspace(tx, run.workspaceId, input.userId)
  const items = await readItemsByIds(tx, itemIdsOf(run))
  if (!items.some((row) => !CLOSED.has(row.status))) {
    throw new ApiError('item_closed', `${itemKeyOf(run)} is ${run.itemStatus === 'canceled' ? 'canceled' : 'done'}: its run takes no more changes.`, { details: { status: run.itemStatus ?? 'done' } })
  }
  await requireBudget(tx, { userId: input.userId, work: 'cloud_run' })
  await lockOrgHandoff(tx)
  for (const id of itemIdsOf(run)) {
    const other = await activeRunOfItem(tx, id)
    if (other) throw runActive(other)
  }
  const text = await enforceText(tx, written, CLOUD_RUN_STEP_LIMITS.changeChars)
  const nowMs = env.now()
  const at = new Date(nowMs)
  const config = await handoffConfigOf(tx, env.config)
  const room = await noRoomFor(config, tx, Math.min(run.budgetUsd, config.orgDailyBudgetUsd), nowMs)
  if (room) await checkMayWait(env, tx)
  const round = run.round + 1
  try {
    // the status is the item's to follow again: a person who moved it since did so for the round that is over
    await tx.named('handoff.runs.next_round')`
      update work_item_runs set status = 'queued', round = ${round}, status_sync = 'on', error_code = null, error_message = null, finished_at = null,
        waits_for = '{}', released_at = null, held_by = ${room?.heldBy ?? null}, sync_key = null, thread_state = null, updated_at = ${at}
      where id = ${run.id} and org_id = ${tx.orgId}`
  } catch (err) {
    // a run that was inserted outside the lock (work_item_runs_one_active)
    if (sqlState(err) === '23505') throw new ApiError('run_active', 'This item has a cloud run that has not ended.')
    throw err
  }
  await tx.named('handoff.changes.insert')`
    insert into work_item_run_changes (org_id, run_id, round, text, asked_by, created_at) values (${tx.orgId}, ${run.id}, ${round}, ${text}, ${input.userId}, ${at})`
  await makeSteps(env, tx, { id: run.id, openPullRequest: run.openPullRequest }, round, input.userId, at)
  if (room) await enqueueWaitingCheck(tx, run.id, 1, nowMs, round)
  else await enqueueRunJobs(env, tx, run.id, nowMs, round)
  const row = (await readRun(tx, run.id)) as RunRow
  await env.audit.record(
    {
      action: 'work_item.cloud_run_change_requested',
      orgId: tx.orgId,
      actor: { type: 'user', id: input.userId },
      ...runTarget(row),
      outcome: 'success',
      details: { ...runAuditDetails(row), round },
      requestId: input.meta?.requestId ?? null,
      ip: input.meta?.ip ?? null,
      userAgent: input.meta?.userAgent ?? null,
    },
    tx,
  )
  env.logger.info('Cloud run: a change was asked for', { event: 'handoff.change_requested', run_id: row.id, org_id: row.orgId, item: itemKeyOf(row), round, held_by: room?.heldBy ?? null })
  return row
}
