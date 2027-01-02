/**
 * The steps of a cloud run that builds a work item (CWK-2): plan, build, a second agent checks, tests, tries it out, pull request.
 *
 * - `makeSteps` writes the rows of a round when a run is made (while `specs.run_steps` is on) or a person asks for a change. A
 *   step of the second agent while `specs.run_check` is off (CWK-3) says so and is not shown; a run that opens no pull request says that
 *   too. A later round has no plan: the change is what is asked. A workspace that does not do a step reports none of that name, and the
 *   step is not shown either: one without a browser, or whose program is older, does not try the application out (tries.ts).
 * - `applyRunSteps` takes the runner's report (`work_item_thread.steps`), for a run of the workspace of the runner's own
 *   credential and the round it is in. The runner counts files and tests itself; `believed` looks again at what a step must have to
 *   be done, so a report that only says so does not make it so: files that changed, a second agent that read them and left nothing that
 *   stops, tests that all passed, two readers that answered, "Done when" lines that hold in the running application (and none that the
 *   last try found not to), and a pull request that this run has. A pull request the runner found a moment before its change arrives makes the step wait
 *   for it (`awaits_pull_request`), and `pullRequestCame` finishes the step. The last report of a round may come after somebody asked for the
 *   next one: it still says how the steps ended that were open then (`endedBefore`), and nothing else.
 * - Which model did a step, with what it cost, is told with it (CWK-7) by a workspace that was asked for it (`models` of its request).
 * - The plan is a comment on the item, once (`posted_at`).
 * - What the checks of the second agent left for the person comes when the thread has reported (`left_over`): the run's page lists it, and its
 *   pull request says it (`pull-request-text.ts`).
 * - A run that was stopped or failed keeps its steps as they were then; what was at work is `stopped` or `failed` (`closeSteps`), and later reports
 *   only bring what it cost and counted. Work that goes on after its workspace came back is active again, and so are its steps.
 *
 * Summaries are masked for secret shapes here too; they are never logged.
 */
import type { OrgTx } from '@nexgile/db'
import { CLOUD_RUN_LEFT_LIMITS, CLOUD_RUN_STEP_LIMITS, CLOUD_RUN_STEP_REASONS, CLOUD_RUN_STEPS, CloudRunStepNumbers, type CloudRunLeft, type CloudRunStatus, type CloudRunStepName, type CloudRunStepReason, type CloudRunStepState } from '@nexgile/platform-client'
import type { WorkItemThreadStepsData } from '@nexgile/platform-client/internal'
import { workItemSyncText } from '@nexgile/shared/threads/work-items'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { textArray } from '../specs/work-items/rules.ts'
import { addComment } from '../specs/work-items/service.ts'
import type { HandoffEnv } from './service.ts'
import { secondsUntil } from './steps-shown.ts'
import { closedToRuns, isFinal, isUuid, readRun, runActor, stepsOfRound, tryOfRound, type RunRow, type StepModel, type StepRow } from './store.ts'

export type RunStepsInput = z.infer<typeof WorkItemThreadStepsData>
export type RunStepsResult = 'applied' | 'unknown_run' | 'wrong_workspace' | 'duplicate' | 'no_steps'

/** Steps that some workspaces do not do. */
const WHERE_IT_CAN = ['check', 'try'] as const satisfies readonly CloudRunStepName[]

/** A second agent checks the round that `userId` asks for (CWK-3). */
const isChecked = (env: Pick<HandoffEnv, 'flagEnabled'>, orgId: string, userId: string): boolean => env.flagEnabled('specs.run_check', { orgId, userId })

/** The workspace is asked to have the change of this round checked by a second agent. */
export const asksForCheck = (run: Pick<RunRow, 'round' | 'steps'>): boolean => stepsOfRound(run).some((row) => row.step === 'check' && row.reason !== 'not_set_up')

/** The rows of a round that `userId` asked for, as they are before anything worked. */
export async function makeSteps(env: Pick<HandoffEnv, 'flagEnabled'>, tx: OrgTx, run: { id: string; openPullRequest: boolean }, round: number, userId: string, at: Date): Promise<void> {
  const checked = isChecked(env, tx.orgId, userId)
  const rows = CLOUD_RUN_STEPS.filter((step) => round === 1 || step !== 'plan').map((step) => {
    const reason: CloudRunStepReason | null = step === 'check' && !checked ? 'not_set_up' : step === 'pull_request' && !run.openPullRequest ? 'not_wanted' : null
    return { step, state: reason ? 'not_possible' : 'waits', reason }
  })
  await tx.named('handoff.steps.make')`
    insert into work_item_run_steps (org_id, run_id, round, step, state, reason, updated_at)
    select ${tx.orgId}, ${run.id}, ${round}, x.step, x.state, x.reason, ${at} from jsonb_to_recordset(${rows}::jsonb) as x(step text, state text, reason text)`
}

/** Takes the steps of a run away again: its workspace's program is older and reports none, so the run is shown as before. */
export async function dropSteps(tx: OrgTx, runId: string): Promise<void> {
  await tx.named('handoff.steps.drop')`delete from work_item_run_steps where org_id = ${tx.orgId} and run_id = ${runId}`
}

interface Told {
  state: CloudRunStepState
  reason: CloudRunStepReason | null
}

/** What a step that is said to be done is: done only with what shows it. */
export function believed(step: CloudRunStepName, told: Told, numbers: CloudRunStepNumbers, run: Pick<RunRow, 'prUrl' | 'round' | 'tries'>): Told {
  if (told.state !== 'done') return told
  switch (step) {
    case 'plan':
      return (numbers.readers ?? 0) >= 2 ? told : { state: 'not_possible', reason: 'no_plan' }
    case 'build':
      return (numbers.files ?? 0) > 0 ? told : { state: 'not_possible', reason: 'nothing_changed' }
    case 'check':
      if (!numbers.rounds) return { state: 'not_possible', reason: 'not_checked' }
      return numbers.left ? { state: 'failed', reason: 'findings_left' } : told
    case 'tests':
      if (!numbers.total) return { state: 'not_possible', reason: 'no_tests' }
      return (numbers.failed ?? 0) === 0 && (numbers.passed ?? 0) + (numbers.skipped ?? 0) === numbers.total && (numbers.passed ?? 0) > 0 ? told : { state: 'failed', reason: 'tests_failed' }
    case 'try':
      if (tryOfRound(run)?.lines.some((line) => line.result === 'does_not_hold')) return { state: 'failed', reason: 'does_not_hold' }
      return (numbers.held ?? 0) > 0 ? told : { state: 'not_possible', reason: 'not_tried' }
    case 'pull_request':
      return run.prUrl ? told : { state: 'running', reason: 'awaits_pull_request' }
    default:
      return told
  }
}

/** Which model did the step, as it is kept; null: the workspace does not say (it is an older one). */
const modelsTold = (models: RunStepsInput['steps'][number]['models']): StepModel[] | null =>
  models?.map(({ role, kind, model, costUsd, insteadOf }) => ({ role, kind: kind ?? null, model, costUsd: usd4(costUsd), insteadOf: insteadOf ?? null })) ?? null

const usd4 = (n: number): number => Math.round(Math.max(0, n) * 10_000) / 10_000
const when = (at: string | undefined): Date | null => {
  const ms = at ? Date.parse(at) : Number.NaN
  return Number.isFinite(ms) ? new Date(ms) : null
}
/** A step's summary as it is kept: one line, masked, within its length. */
export function stepText(text: string | null | undefined): string | null {
  const line = text?.replace(/\s+/g, ' ').trim()
  return line ? workItemSyncText(line, CLOUD_RUN_STEP_LIMITS.summaryChars) : null
}
/** What the checks left, as it is kept: masked, each of its texts one line. */
function keptLeft({ at, notChecked, lines, more }: NonNullable<RunStepsInput['left']>): CloudRunLeft {
  const text = (words: string | undefined, max: number) => (words ? workItemSyncText(words.replace(/\s+/g, ' ').trim(), max) : '')
  return {
    at,
    ...(notChecked ? { notChecked } : {}),
    lines: lines.map((line) => {
      const [rule, place] = [text(line.rule, CLOUD_RUN_LEFT_LIMITS.ruleChars), text(line.place, CLOUD_RUN_LEFT_LIMITS.placeChars)]
      return {
        weight: line.weight,
        ...(line.criterion ? { criterion: line.criterion } : {}),
        ...(rule ? { rule } : {}),
        ...(place ? { place } : {}),
        text: text(line.text, CLOUD_RUN_LEFT_LIMITS.textChars) || '…',
      }
    }),
    ...(more ? { more } : {}),
  }
}
const reasonOf = (code: string | undefined): CloudRunStepReason | null => ((CLOUD_RUN_STEP_REASONS as readonly string[]).includes(code ?? '') ? (code as CloudRunStepReason) : null)

/** The plan as a comment on the item, in the name of the run. False when the item did not take it (it looks like a secret, or the discussion is full). */
async function postPlan(env: HandoffEnv, tx: OrgTx, run: RunRow, plan: string): Promise<boolean> {
  const actor = runActor(run)
  const text = plan.trim()
  if (!actor || !run.workItemId || !text || (await closedToRuns(tx, run.projectId))) return false
  try {
    await addComment(tx, env.work, actor, run.workItemId, { body: `**Plan of the cloud run**\n\n${workItemSyncText(text, CLOUD_RUN_STEP_LIMITS.planChars)}` })
    return true
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    env.logger.info('Cloud run: the plan was not put on the item', { event: 'handoff.plan_refused', run_id: run.id, org_id: run.orgId, code: err.code })
    return false
  }
}

/** Applies the runner's report of a run's steps in `tx` (a transaction of the run's organisation), for the runner of `workspaceId`. */
export async function applyRunSteps(env: HandoffEnv, tx: OrgTx, workspaceId: string, input: RunStepsInput): Promise<{ result: RunStepsResult; run: RunRow | null }> {
  if (!isUuid(input.runId)) return { result: 'unknown_run', run: null }
  const run = await readRun(tx, input.runId, { lock: true })
  if (!run) return { result: 'unknown_run', run: null }
  if (run.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) return { result: 'wrong_workspace', run }
  if ((run.threadId && run.threadId !== input.threadId) || input.round > run.round) return { result: 'unknown_run', run }
  if (run.steps.length === 0) return { result: 'no_steps', run }
  const at = when(input.at) ?? new Date(env.now())
  if (input.round < run.round) return { result: (await endedBefore(env, tx, run, input, at)) ? 'applied' : 'duplicate', run }
  if (run.stepsAt && at.getTime() < run.stepsAt.getTime()) return { result: 'duplicate', run }
  const now = new Date(env.now())
  // a run that a person or its budget stopped keeps the steps it had then: only what it cost and counted is still taken
  const closed = isFinal(run.status) && run.status !== 'finished'
  const rows = new Map(stepsOfRound(run).map((row) => [row.step, row]))
  for (const told of input.steps) {
    const row = rows.get(told.step)
    if (!row || (told.step === 'check' && !asksForCheck(run)) || row.reason === 'not_wanted') continue
    const numbers = CloudRunStepNumbers.parse({ ...row.numbers, ...told.numbers })
    const is = closed ? { state: row.state, reason: row.reason } : believed(told.step, { state: told.state, reason: reasonOf(told.reason) }, numbers, run)
    const works = is.state === 'running'
    await tx.named('handoff.steps.apply')`
      update work_item_run_steps set
        state = ${is.state}, reason = ${is.reason}, numbers = ${numbers}::jsonb, cost_usd = ${usd4(told.costUsd)}, models = coalesce(${modelsTold(told.models)}::jsonb, models), summary = coalesce(${stepText(told.summary)}, summary),
        started_at = ${closed ? when(row.startedAt ?? undefined) : is.state === 'waits' ? null : (when(told.startedAt) ?? when(row.startedAt ?? undefined))},
        ended_at = ${closed ? when(row.endedAt ?? undefined) : works || is.state === 'waits' ? null : (when(told.endedAt) ?? at)},
        active_since = ${works ? when(told.activeSince) : null},
        seconds = ${closed ? row.seconds : told.seconds}, updated_at = ${now}
      where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and step = ${told.step}`
    if (told.step === 'plan' && !closed && is.state === 'done' && !row.posted && input.plan) {
      // said once, also when the item refuses it: the next report would only be refused again
      await postPlan(env, tx, run, input.plan)
      await tx.named('handoff.steps.posted')`update work_item_run_steps set posted_at = ${now} where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and step = 'plan'`
    }
  }
  // also of a run that was stopped: what stands open is what somebody has to look at then
  const row = rows.get('check')
  if (input.left && row && asksForCheck(run)) await tx.named('handoff.steps.left')`
    update work_item_run_steps set left_over = ${keptLeft(input.left)}::jsonb, updated_at = ${now} where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and step = 'check'`
  await tx.named('handoff.steps.not_here')`
    update work_item_run_steps set state = 'not_possible', reason = 'not_set_up', updated_at = ${now}
    where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and state = 'waits' and step = any(${textArray(WHERE_IT_CAN.filter((name) => !input.steps.some((told) => told.step === name)))}::text[])`
  // the thread's own change brings it too; whichever comes last knows more
  await tx.named('handoff.steps.reported')`
    update work_item_runs set steps_at = ${at}, spent_usd = greatest(coalesce(spent_usd, 0), ${usd4(input.spentUsd)}::numeric), updated_at = ${now} where id = ${run.id} and org_id = ${tx.orgId}`
  return { result: 'applied', run: await readRun(tx, run.id) }
}

const isOpen = ({ state }: { state: CloudRunStepState }): boolean => state === 'running' || state === 'waits'

/** The last word of a round that came after somebody asked for the next one: how the steps ended that were still open then. */
async function endedBefore(env: HandoffEnv, tx: OrgTx, run: RunRow, input: RunStepsInput, at: Date): Promise<boolean> {
  let changed = false
  for (const row of run.steps) {
    const told = row.round === input.round && isOpen(row) ? input.steps.find((one) => one.step === row.step) : undefined
    if (!told || isOpen(told)) continue
    const numbers = CloudRunStepNumbers.parse({ ...row.numbers, ...told.numbers })
    const is = believed(told.step, { state: told.state, reason: reasonOf(told.reason) }, numbers, { ...run, round: input.round })
    if (isOpen(is)) continue
    await tx.named('handoff.steps.ended_before')`
      update work_item_run_steps set state = ${is.state}, reason = ${is.reason}, numbers = ${numbers}::jsonb, summary = coalesce(${stepText(told.summary)}, summary),
        started_at = ${when(told.startedAt) ?? when(row.startedAt ?? undefined)}, ended_at = ${when(told.endedAt) ?? at}, active_since = null, seconds = ${told.seconds}, updated_at = ${new Date(env.now())}
      where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${input.round} and step = ${row.step}`
    changed = true
  }
  return changed
}

/** What was at work when a run was stopped or failed; a run that finished says itself how its steps ended. */
export async function closeSteps(tx: OrgTx, run: Pick<RunRow, 'id' | 'round' | 'steps'>, status: CloudRunStatus, at: Date): Promise<void> {
  if (status === 'finished') return
  const state: CloudRunStepState = status === 'failed' ? 'failed' : 'stopped'
  for (const row of stepsOfRound(run)) {
    if (row.state !== 'running') continue
    await tx.named('handoff.steps.close')`
      update work_item_run_steps set state = ${state}, reason = null, ended_at = ${at}, active_since = null, seconds = ${secondsUntil(row, at.getTime())}, updated_at = ${at}
      where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and step = ${row.step}`
  }
}

const pullRequestStep = (run: Pick<RunRow, 'round' | 'steps'>): StepRow | undefined => stepsOfRound(run).find((row) => row.step === 'pull_request')

/** The run has its pull request now: a step that was said to be done before it is. */
export async function pullRequestCame(tx: OrgTx, run: Pick<RunRow, 'id' | 'round' | 'steps' | 'prUrl'>, at: Date): Promise<void> {
  const row = pullRequestStep(run)
  if (!run.prUrl || !row || row.reason !== 'awaits_pull_request') return
  await tx.named('handoff.steps.pull_request_came')`
    update work_item_run_steps set state = 'done', reason = null, ended_at = ${at}, active_since = null, seconds = ${secondsUntil(row, at.getTime())}, updated_at = ${at}
    where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and step = 'pull_request'`
}

/** The run ended and no pull request came (`commentFinishedWithoutPr`): the step says so. */
export async function noPullRequestCame(tx: OrgTx, run: Pick<RunRow, 'id' | 'round' | 'steps' | 'prUrl'>, at: Date): Promise<void> {
  const row = pullRequestStep(run)
  if (run.prUrl || !row || (row.state !== 'running' && row.state !== 'waits')) return
  await tx.named('handoff.steps.no_pull_request')`
    update work_item_run_steps set state = 'failed', reason = 'no_pull_request', ended_at = ${at}, active_since = null, seconds = ${secondsUntil(row, at.getTime())}, updated_at = ${at}
    where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and step = 'pull_request'`
}
