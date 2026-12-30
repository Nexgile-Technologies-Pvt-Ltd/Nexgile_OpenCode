/**
 * Who builds the stories of a plan (docs/specs/work-items.md, "Hand stories to an agent"), without React: which stories can
 * be handed over, what a run says about its story, the limits to choose from, and what is kept while the person confirms
 * the repository of a new workspace. `BuildCard` and `WorkPlanTree` draw it.
 */
import type { CreateStoryRunsBody, ModelWord, SpecWorkPlan, StoryRunOptions, WorkPlanItem, WorkPlanRun, WorkPlanStory } from '@nexgile/platform-client'
import { workspacesFor } from '../items/cloud-run-model'
import { keepStart, keptStart } from '../new-workspace'
import { specPlanPath } from '../paths'

/** Who can build a story: an agent in the cloud, one on the person's computer, their own coding agent, somebody else. */
export const BUILDERS = ['cloud', 'computer', 'agent', 'colleague'] as const
export type Builder = (typeof BUILDERS)[number]
/** In a personal space nobody else is there; where no AI is used the people build, and each can take the tasks too. */
export const buildersOf = (alone: boolean, usesAi = true): readonly Builder[] => (!usesAi ? ['colleague'] : alone ? BUILDERS.filter(builder => builder !== 'colleague') : BUILDERS)

/** Who can be given tasks here: with an agent there is a way of one's own for "I build it", and without one a person takes them like anybody else. */
export const buildingPeople = <P extends { userId: string; onPart?: true }>(people: readonly P[], me: string, usesAi: boolean): P[] => people.filter(p => (p.userId !== me || !usesAi) && !p.onPart)

/** The items of a story that are left. */
export const leftOf = (story: Pick<WorkPlanStory, 'tasks'>): WorkPlanItem[] =>
  story.tasks.flatMap(({ item }) => (item && item.status !== 'done' && item.status !== 'canceled' ? [item] : []))

/** The run that does the story or one of its tasks, or null. */
export function runOf(plan: Pick<SpecWorkPlan, 'runs'>, story: WorkPlanStory): WorkPlanRun | null {
  const keys = new Set(story.tasks.flatMap(({ item }) => (item ? [item.key] : [])))
  return plan.runs.find(run => run.storyId === story.id) ?? plan.runs.find(run => run.itemKeys.some(key => keys.has(key))) ?? null
}

/** What an agent does with a story now. */
export function runWord(run: Pick<WorkPlanRun, 'status' | 'waitsFor' | 'heldBy'>): 'waits' | 'heldByRuns' | 'heldByBudget' | 'starts' | 'works' | 'asks' {
  if (run.status === 'needs_you') return 'asks'
  if (run.status === 'running') return 'works'
  if (run.heldBy) return run.heldBy === 'active_runs' ? 'heldByRuns' : 'heldByBudget'
  return run.waitsFor.length > 0 ? 'waits' : 'starts'
}

/** An agent works on the plan, starts, or asks: its end is no event of the project, so who shows the plan reads it again by itself. */
export const isBeingBuilt = (plan: Pick<SpecWorkPlan, 'runs'>): boolean => plan.runs.some(run => ['starts', 'works', 'asks'].includes(runWord(run)))

/** Everything that is left of the story is built and waits for a person to look at it. */
export const waitsForReview = (story: Pick<WorkPlanStory, 'tasks'>): boolean => {
  const left = leftOf(story)
  return left.length > 0 && left.every(item => item.status === 'in_review')
}

/** The stories somebody can be asked to build: with something left to build, and no agent on it. */
export const choosable = (plan: Pick<SpecWorkPlan, 'stories' | 'runs'>): WorkPlanStory[] =>
  plan.stories.filter(story => !story.notNow && leftOf(story).length > 0 && !waitsForReview(story) && !runOf(plan, story))

/** The story that is chosen when the page opens: the next one nobody has begun, else the next one with work left. */
export function firstChosen(plan: Pick<SpecWorkPlan, 'stories' | 'runs'>): string[] {
  const all = choosable(plan)
  const next = all.find(story => leftOf(story).every(item => item.status === 'ready' || item.status === 'backlog')) ?? all[0]
  return next ? [next.id] : []
}

/** What the tasks of `stories` wait for that is in none of them: these stories start when it is done. */
export function waitsOutside(stories: readonly WorkPlanStory[]): string[] {
  const own = new Set(stories.flatMap(leftOf).map(item => item.key))
  return [...new Set(stories.flatMap(leftOf).flatMap(item => item.waitsFor))].filter(key => !own.has(key))
}

/**
 * The tasks among `keys` that stand under "Tasks without a requirement" and that nobody builds: not begun, and no agent has
 * them. They belong to no story, so no story's run does them and this page hands them to nobody: what waits for them would
 * wait for good (#1834). Their own page hands them over.
 */
export function nobodyBuilds(plan: Pick<SpecWorkPlan, 'others' | 'runs'>, keys: readonly string[]): WorkPlanItem[] {
  const waited = new Set(keys)
  const built = new Set(plan.runs.flatMap(run => run.itemKeys))
  return plan.others.flatMap(({ item }) => (item && waited.has(item.key) && !built.has(item.key) && (item.status === 'ready' || item.status === 'backlog') ? [item] : []))
}

/**
 * The tasks left of these stories whose ticket sets `field` (docs/specs/jira.md, "Who sets which field"), with the tracker of the
 * first: nothing here moves them then. A run and a merged pull request leave their status, and a take-over leaves them with
 * their person, so what waits for them starts only when their tickets are done there.
 */
export function setByTicket(stories: readonly WorkPlanStory[], field: 'status' | 'assignee'): { kind: string; keys: string[] } | null {
  const items = stories.flatMap(leftOf).filter(item => item.ticket?.sets.includes(field))
  return items[0]?.ticket ? { kind: items[0].ticket.kind, keys: items.map(item => item.key) } : null
}

/** Who has tasks of these stories now, besides `me`. */
export function holders(stories: readonly WorkPlanStory[], me: string): Array<{ id: string; name: string | null }> {
  const found = new Map<string, string | null>()
  for (const item of stories.flatMap(leftOf)) if (item.assigneeId && item.assigneeId !== me) found.set(item.assigneeId, item.assigneeName)
  return [...found].map(([id, name]) => ({ id, name }))
}

/** The person of `ids` who has done or has most of the spec's tasks, with how many; null when none of them has one. */
export function knowsBest(plan: Pick<SpecWorkPlan, 'stories' | 'others'>, ids: ReadonlySet<string>): { id: string; tasks: number } | null {
  const tasks = new Map<string, number>()
  for (const { item } of [...plan.stories.flatMap(story => story.tasks), ...plan.others]) if (item?.assigneeId && ids.has(item.assigneeId)) tasks.set(item.assigneeId, (tasks.get(item.assigneeId) ?? 0) + 1)
  const [best] = [...tasks].sort((a, b) => b[1] - a[1])
  return best ? { id: best[0], tasks: best[1] } : null
}

/** US dollars a story: three to choose from, and the usual one of this installation when it is another. */
export function limitChoices({ defaultBudgetUsd, maxBudgetUsd }: Pick<StoryRunOptions, 'defaultBudgetUsd' | 'maxBudgetUsd'>): number[] {
  return [...new Set([2, 5, 10].filter(usd => usd <= maxBudgetUsd).concat(defaultBudgetUsd))].sort((a, b) => a - b)
}

/** The choices of the cloud: what the request takes, and `workspaceId` empty for a new workspace. */
export interface CloudChoice {
  repositoryId: string
  workspaceId: string
  baseBranch: string
  budgetUsd: number
  /** CWK-7: one word for all of them; without it each story goes by what its tasks say. */
  model?: ModelWord | null
}

/** The first choice: where the spec's work went so far, else the repository of a workspace that is there, else the first. */
export function firstCloudChoice(options: StoryRunOptions): CloudChoice {
  const held = options.repositories.find(r => workspacesFor(options, r.id).some(w => w.id === options.defaultWorkspaceId))
  const repositoryId = options.defaultRepositoryId ?? held?.id ?? options.repositories[0]?.id ?? ''
  return { repositoryId, workspaceId: usualWorkspace(options, repositoryId), baseBranch: '', budgetUsd: options.defaultBudgetUsd }
}

/** The workspace for a repository: the one used last, else the first that holds it, else empty for a new one. */
export function usualWorkspace(options: StoryRunOptions, repositoryId: string): string {
  const holding = workspacesFor(options, repositoryId)
  return (holding.find(w => w.id === options.defaultWorkspaceId) ?? holding[0])?.id ?? ''
}

export function storyRunsBody(stories: readonly Pick<WorkPlanStory, 'id'>[], choice: CloudChoice, takeOver: boolean): CreateStoryRunsBody {
  const base = choice.baseBranch.trim()
  return {
    stories: stories.map(story => story.id),
    workspaceId: choice.workspaceId,
    repositoryId: choice.repositoryId,
    ...(base ? { baseBranch: base } : {}),
    budgetUsd: choice.budgetUsd,
    ...(choice.model ? { model: choice.model } : {}),
    ...(takeOver ? { takeOver: true } : {}),
  }
}

/* While a new workspace gets ready, its owner confirms what the repository brings along (RUN-05), and comes back to the plan.
 * What they pressed Start building for is kept in this tab only: an address alone starts nothing that costs money. */

const KEPT = 'nexgile.build-stories'
/** The plan's query with the workspace that was made for it. */
export const BUILD_IN_PARAM = 'workspace'

export interface KeptBuild {
  specId: string
  body: CreateStoryRunsBody
  idempotencyKey: string
}

export const keepBuild = (storage: Pick<Storage, 'setItem'> | null, build: KeptBuild, now: number): void => keepStart(storage, KEPT, build, now)

/** What was kept for this spec and workspace; null when it is somebody else's address, or an old one. */
export function keptBuild(storage: Pick<Storage, 'getItem'> | null, specId: string, workspaceId: string, now: number): KeptBuild | null {
  const kept = keptStart(storage, KEPT, now) as Partial<KeptBuild> | null
  if (!kept?.idempotencyKey || kept.specId !== specId || kept.body?.workspaceId !== workspaceId || !Array.isArray(kept.body.stories)) return null
  return { specId, body: kept.body, idempotencyKey: kept.idempotencyKey }
}

/** It is asked for once: whoever loads the page again starts nothing a second time. */
export const forgetBuild = (storage: Pick<Storage, 'removeItem'> | null): void => storage?.removeItem(KEPT)

/** Where the person goes on after they confirmed the repository of `workspaceId`. */
export const planWithWorkspace = (orgSlug: string, projectKey: string, specSlug: string, workspaceId: string): string =>
  `${specPlanPath(orgSlug, projectKey, specSlug)}?${new URLSearchParams({ [BUILD_IN_PARAM]: workspaceId }).toString()}`

/** Names stories that stand chosen when the Plan page opens (`&build=2`; the API's `planUrl` writes it for the desktop app). It starts nothing. */
export const PLAN_BUILD_PARAM = 'build'

/** The stories that an address of the Plan page names. */
export const askedStories = (search: string): string[] => [...new Set(new URLSearchParams(search).getAll(PLAN_BUILD_PARAM).filter(Boolean))]

/** The desktop app's page of a work item (`routes.view.workItems`); it opens the app and starts nothing. */
export const desktopItemHref = (orgSlug: string, key: string): string => `nexgilecode://work-items/item/${encodeURIComponent(orgSlug)}/${encodeURIComponent(key)}`
