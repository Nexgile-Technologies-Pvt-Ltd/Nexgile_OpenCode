/**
 * Stories in the cloud (HND-02, docs/specs/work-items.md "Hand stories to an agent"): a requirement of a spec is done as one
 * run, so its tasks come back as one pull request, and several stories are handed over at once.
 *
 * - `createStoryRuns` makes a run for each story, all of them or none, with the tasks that are left of it. A story whose tasks
 *   wait for tasks outside its run (those of the story before it, or of somebody else) is `queued` with their keys in
 *   `waits_for` and has no dispatch job. Two that wait for each other would never start: the later one starts, and its task
 *   says what may be missing (`forced_waits`).
 * - `lookAgain` reads what a queued run waits for now. When nothing is left the run gets its dispatch and watchdog jobs, so the
 *   next story starts from a branch that has the merged work of the one before. It ends the run when somebody finished the
 *   story meanwhile (`nothing_left`) and after `WAITING_MAX_MS` (`waited_too_long`).
 * - A run for which a limit of the organisation leaves no room (limits.ts: the runs at once, the day's budget) is `queued` with
 *   the limit in `held_by`, whether it is a story or a single item. `lookAgain` starts it when there is room. `startHeld` looks at
 *   all of them, oldest first: the job `handoff.room`, when a run ended or began to wait for a person, or when a limit was
 *   changed. A run whose budget does not fit into what is left of the day lets a smaller one pass.
 * - Who looks: the activity subscriber `handoff.waiting` when an item is finished, canceled or deleted, and the job
 *   `handoff.waiting` every ten minutes for what is no change of an item (a dependency that was taken away, a request to another
 *   project, a new day's budget).
 * - `storyBriefOf` is what the brief says of the story (brief.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { StoryRunOptions, WorkItemCriterion } from '@nexgile/platform-client'
import { requirementItemsOf } from '@nexgile/spec-model/requirement-changes'
import { handoffConfigOf } from '../agent-limits/limits.ts'
import { ApiError } from '../http/errors.ts'
import type { JobContext } from '../jobs/registry.ts'
import { onSpecsActivity } from '../specs/activity.ts'
import type { StoryBrief } from '../specs/work-items/brief.ts'
import { criteriaText, itemJson, itemViews, readItemsByIds, type SpecInfo, type WorkItemRow } from '../specs/work-items/records.ts'
import { readWorkPlan } from '../specs/work-items/plan.ts'
import { textArray, uuidArray } from '../specs/work-items/rules.ts'
import { budgetBounds, configuredHandoffEnv, createCloudRun, enqueueRunJobs, enqueueWaitingCheck, finishRun, handoffEnv, observeFinished, openWaitsOf, type CreateCloudRunInput, type HandoffEnv } from './service.ts'
import { lockOrgHandoff, noRoomFor } from './limits.ts'
import { withoutPriceFor } from './models.ts'
import { heldRuns, isUuid, itemIdsOf, itemKeyOf, readRun, roundAskedAt, waitingRuns, type RunRow } from './store.ts'
import { archivedRepositories, mostRecentlyUsed, projectRepositories, runnableWorkspaces, usualRepository } from './workspaces.ts'
import { budgetEnded } from '../modules/usage/budget-gate.ts'

/** A run that waited this long for other work ends: nobody expects it any more. */
export const WAITING_MAX_MS = 30 * 86_400_000

export interface CreateStoryRunsInput extends Omit<CreateCloudRunInput, 'key' | 'story' | 'wait' | 'requestId' | 'rateChecked' | 'force' | 'source' | 'automationRunId' | 'enabledSourceSlugs'> {
  specId: string
  /** The requirements, in the order they should start in. */
  stories: readonly string[]
  /** SCP-11: whether "not now" keeps a requirement out. */
  scope: boolean
}

/** See the file comment. Refusals are those of `createCloudRun`, with the story they are about. */
export async function createStoryRuns(env: HandoffEnv, tx: OrgTx, input: CreateStoryRunsInput): Promise<RunRow[]> {
  const { specId, stories, scope, ...common } = input
  const plan = await readWorkPlan(tx, specId, { scope })
  if (!plan) throw new ApiError('not_found')
  const wanted = [...new Set(stories)].map((id) => {
    const story = plan.stories.find((s) => s.id === id)
    if (!story) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.stories', message: `"${id}" is no story of this spec` }] })
    const items = story.tasks.flatMap((task) => (task.item && task.item.status !== 'done' ? [task.item] : []))
    const [first, ...others] = items
    if (!first) {
      const why = story.tasks.some((task) => task.item) ? 'is done already' : 'has no work items yet'
      throw new ApiError('item_closed', `Story ${id} ${why}: there is nothing to run.`, { details: { story: id, status: story.tasks.some((task) => task.item) ? 'done' : 'none' } })
    }
    return { id, title: story.title || first.title, first, others }
  })
  // every item before the hand-off lock and in one order, as a run of a single item takes them
  const ids = wanted.flatMap((story) => [story.first.id, ...story.others.map((item) => item.id)])
  await tx.named('handoff.stories.lock_items')`select id from work_items where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by id for no key update`
  const runs: RunRow[] = []
  const requestId = Bun.randomUUIDv7()
  for (const story of wanted) {
    runs.push(await createCloudRun(env, tx, { ...common, requestId, rateChecked: runs.length > 0, source: 'person', key: story.first.key, story: { id: story.id, title: story.title, itemIds: story.others.map((item) => item.id) }, wait: true }))
  }
  return runs
}

/** What the card "Who builds these stories?" offers `userId` for the spec. */
export async function storyRunOptions(tx: OrgTx, env: Pick<HandoffEnv, 'config' | 'flagEnabled'>, specId: string, userId: string): Promise<StoryRunOptions & { projectId: string }> {
  const [spec] = await tx.named('handoff.stories.spec')<{ projectId: string }>`select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
  if (!spec) throw new ApiError('not_found')
  const repos = await projectRepositories(tx, spec.projectId)
  const archived = await archivedRepositories(tx, spec.projectId)
  const repositoryIds = repos.map((r) => r.id)
  const usable = await runnableWorkspaces(tx, userId, repositoryIds)
  return {
    projectId: spec.projectId,
    workspaces: usable.map((w) => ({ id: w.id, name: w.name, state: w.state as StoryRunOptions['workspaces'][number]['state'], repositories: w.repositories })),
    defaultWorkspaceId: mostRecentlyUsed(usable)?.id ?? null,
    repositories: repos.map((r) => ({ id: r.id, fullName: r.fullName, defaultBranch: r.defaultBranch })),
    ...(archived.length > 0 ? { archivedRepositories: archived } : {}),
    defaultRepositoryId: await usualRepository(tx, { id: specId, projectId: spec.projectId, specId }, repositoryIds),
    ...budgetBounds(await handoffConfigOf(tx, env.config)),
    ...(await withoutPriceFor(env, tx, userId)),
  }
}

/** The story as the brief of its run says it. `item` is the first of `items` that is left. */
export async function storyBriefOf(tx: OrgTx, spec: SpecInfo | null, story: { id: string; title: string }, item: WorkItemRow, items: readonly WorkItemRow[]): Promise<StoryBrief> {
  const left = items.filter((row) => row.status !== 'canceled')
  const ids = left.map((row) => row.id)
  const tasks = await itemViews(tx, spec, ids, ids)
  const requirement = (spec?.documents ?? []).flatMap((d) => (d.kind === 'requirements' || d.kind === 'bugfix' ? requirementItemsOf(d.markdown, d.kind) : [])).find((r) => r.id === story.id)
  const criteria = new Map<string, WorkItemCriterion>(tasks.flatMap((task) => task.criteria.map((c) => [c.id, c] as const)))
  // one that no task names is the story's all the same; a requirement without criteria (a line of a bug report) is its own
  const own = requirement ? (requirement.criteria.length > 0 ? requirement.criteria.map((c) => c.id) : [requirement.id]) : []
  const named = own.filter((id) => !criteria.has(id) && !(spec && criteria.has(`${spec.slug}:${id}`)))
  for (const c of criteriaText(spec, named)) if (c.text) criteria.set(c.id, c)
  return { id: story.id, title: story.title, criteria: [...criteria.values()], tasks, others: left.filter((row) => row.id !== item.id && row.status !== 'done').map(itemJson) }
}

const waits = (run: RunRow): boolean => run.status === 'queued' && (run.waitsFor.length > 0 || run.heldBy !== null)

/** See the file comment. The run as it is now when it waited, and whether this ended it; null: it did not wait. */
export async function lookAgain(env: HandoffEnv, tx: OrgTx, runId: string): Promise<{ run: RunRow; ended: boolean } | null> {
  const run = await readRun(tx, runId, { lock: true })
  if (!run || !waits(run)) return null
  const nowMs = env.now()
  const items = (await readItemsByIds(tx, itemIdsOf(run))).filter((row) => row.status !== 'done' && row.status !== 'canceled')
  if (items.length === 0) return { run: await finishRun(env, tx, run, { status: 'stopped', errorCode: 'nothing_left' }), ended: true }
  if (nowMs - roundAskedAt(run).getTime() >= WAITING_MAX_MS) return { run: await finishRun(env, tx, run, { status: 'stopped', errorCode: 'waited_too_long' }), ended: true }
  // a change that a person asked for waits for room only: what the work waited for was there when it was done the first time
  const open = run.round > 1 ? [] : (await openWaitsOf(tx, items)).filter((key) => !run.forcedWaits.includes(key)).slice(0, 1000)
  const at = new Date(nowMs)
  if (open.length === 0) await lockOrgHandoff(tx)
  const config = await handoffConfigOf(tx, env.config)
  // an administrator may have lowered the limits since: a budget above a whole day's would wait for ever
  const budgetUsd = Math.min(run.budgetUsd, budgetBounds(config).maxBudgetUsd)
  // CTL-1: at the end of the person's own budget, or of the organisation's, it waits as for the budget of a new day
  const isOver = open.length === 0 && (await budgetEnded(tx, { userId: run.requestedBy, work: 'cloud_run' })) !== null
  const heldBy = open.length > 0 ? null : isOver ? 'daily_budget' : ((await noRoomFor(config, tx, budgetUsd, nowMs))?.heldBy ?? null)
  const starts = open.length === 0 && heldBy === null
  await tx.named('handoff.runs.waits_for')`
    update work_item_runs set waits_for = ${textArray(open)}::text[], held_by = ${heldBy}, budget_usd = ${budgetUsd}, released_at = ${starts ? at : null}, updated_at = ${at} where id = ${run.id} and org_id = ${tx.orgId}`
  if (!starts) return { run: { ...run, waitsFor: open, heldBy, budgetUsd }, ended: false }
  await enqueueRunJobs(env, tx, run.id, nowMs, run.round)
  env.logger.info('Cloud run: what it waited for is done', { event: 'handoff.run_released', run_id: run.id, org_id: run.orgId, item: itemKeyOf(run), waited_ms: nowMs - roundAskedAt(run).getTime() })
  return { run: { ...run, waitsFor: [], heldBy: null, budgetUsd, releasedAt: at }, ended: false }
}

/** The job `handoff.waiting`: one look, and the next one in ten minutes while the run waits. */
export async function waitingJob(payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  const env = handoffEnv()
  const runId = String(payload.runId ?? '')
  const n = Number.isInteger(payload.n) ? Number(payload.n) : 1
  if (!ctx.orgId || !isUuid(runId)) return
  const out = await env.db.withOrg(
    ctx.orgId,
    async (tx) => {
      const looked = await lookAgain(env, tx, runId)
      if (looked && waits(looked.run)) await enqueueWaitingCheck(tx, runId, n + 1, env.now(), looked.run.round)
      return looked
    },
    { name: 'handoff.waiting' },
  )
  if (out?.ended) observeFinished(env, out.run)
}

/** The most held runs that one look goes through; the ones behind them have their own look every ten minutes. */
const HELD_AT_ONCE = 200

/** Starts the runs of an organisation that a limit held, oldest first, as far as there is room. Each has its own transaction. */
export async function startHeld(env: HandoffEnv, orgId: string): Promise<void> {
  const ids = await env.db.withOrg(orgId, (tx) => heldRuns(tx, HELD_AT_ONCE), { name: 'handoff.held_runs' })
  for (const id of ids) {
    const out = await env.db.withOrg(orgId, (tx) => lookAgain(env, tx, id), { name: 'handoff.room' })
    if (out?.ended) observeFinished(env, out.run)
    if (out?.run.heldBy === 'active_runs') return
  }
}

/** The job `handoff.room`. */
export async function roomJob(_payload: Record<string, unknown>, ctx: JobContext): Promise<void> {
  if (ctx.orgId) await startHeld(handoffEnv(), ctx.orgId)
}

/** Looks at the waiting runs of a project as soon as one of its items is finished, canceled or deleted (main.ts, once per process). */
export function watchWaitingRuns(): () => void {
  return onSpecsActivity('handoff.waiting', ['specs.work_item.updated', 'specs.work_item.canceled', 'specs.work_item.deleted'], async (entry) => {
    const env = configuredHandoffEnv()
    if (!env || (entry.verb === 'specs.work_item.updated' && entry.data.statusTo !== 'done')) return
    const waiting = await env.db.withOrg(entry.orgId, (tx) => waitingRuns(tx, entry.projectId), { name: 'handoff.waiting_runs' })
    const ended: RunRow[] = []
    for (const { id } of waiting) {
      const out = await env.db.withOrg(entry.orgId, (tx) => lookAgain(env, tx, id), { name: 'handoff.waiting' })
      if (out?.ended) ended.push(out.run)
    }
    for (const run of ended) observeFinished(env, run)
  })
}

