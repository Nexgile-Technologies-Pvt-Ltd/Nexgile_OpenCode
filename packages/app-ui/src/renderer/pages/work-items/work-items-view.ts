/**
 * The Work items view's words and rules (HND-03, #435), kept apart from React so they can be tested: the i18n keys of
 * statuses, priorities and types (shared with the web app under `specs.workItems.*`), how a cloud problem is worded and
 * what the view offers for it, and the list's filters.
 */
import type {
  CloudSpecProject,
  CloudWorkItemDetail,
  CloudWorkItemPriority,
  CloudWorkItemStatus,
  CloudWorkItemType,
  WorkItemsListFilter,
  WorkItemsProblem,
  WorkItemStartRefusal,
} from '@nexgile/shared/cloud/work-items'
import { CLOUD_WORK_ITEM_STATUSES, isOpenWorkItem } from '@nexgile/shared/cloud/work-items'

/** The list reloads this often while it is shown (never while the window is hidden). */
export const WORK_ITEMS_REFRESH_MS = 2 * 60_000

export const STATUS_LABEL_KEYS: Record<CloudWorkItemStatus, string> = {
  backlog: 'specs.workItems.status.backlog',
  ready: 'specs.workItems.status.ready',
  blocked: 'specs.workItems.status.blocked',
  in_progress: 'specs.workItems.status.inProgress',
  in_review: 'specs.workItems.status.inReview',
  done: 'specs.workItems.status.done',
  canceled: 'specs.workItems.status.canceled',
}

export const PRIORITY_LABEL_KEYS: Record<CloudWorkItemPriority, string> = {
  urgent: 'specs.workItems.priority.urgent',
  high: 'specs.workItems.priority.high',
  medium: 'specs.workItems.priority.medium',
  low: 'specs.workItems.priority.low',
  none: 'specs.workItems.priority.none',
}

export const TYPE_LABEL_KEYS: Record<CloudWorkItemType, string> = {
  feature: 'specs.workItems.type.feature',
  bug: 'specs.workItems.type.bug',
  chore: 'specs.workItems.type.chore',
  test: 'specs.workItems.type.test',
  docs: 'specs.workItems.type.docs',
}

/** The status filter: HND-01's default (not done or canceled, as the web app's list), one status, or all of them. */
export type StatusFilterValue = 'open' | 'all' | CloudWorkItemStatus

export function statusesOf(value: StatusFilterValue): WorkItemsListFilter['status'] {
  if (value === 'open') return undefined
  if (value === 'all') return [...CLOUD_WORK_ITEM_STATUSES]
  return [value]
}

/** A project filter value: `<organisation>/<id>`, or `all`. */
export function projectFilterValue(project: Pick<CloudSpecProject, 'organisation' | 'id'>): string {
  return `${project.organisation}/${project.id}`
}

export function projectOfFilter(value: string): { organisation: string; project: string } | null {
  const slash = value.indexOf('/')
  return value === 'all' || slash < 0 ? null : { organisation: value.slice(0, slash), project: value.slice(slash + 1) }
}

/** The project of an item, by its key's prefix within its organisation. */
export function projectOfItem(projects: readonly CloudSpecProject[], item: { organisation: string; key: string }): CloudSpecProject | undefined {
  const prefix = item.key.slice(0, item.key.lastIndexOf('-'))
  return projects.find(project => project.organisation === item.organisation && project.key === prefix)
}

/** The items under the epic (spec) they are for, in the order of the list; those of none stand last (`title` null). */
export function byEpic<T extends { organisation: string; key: string; spec: { slug: string; title: string } | null }>(items: readonly T[]): Array<{ id: string; title: string | null; items: T[] }> {
  const groups = new Map<string, { id: string; title: string | null; items: T[] }>()
  const none: { id: string; title: null; items: T[] } = { id: 'none', title: null, items: [] }
  for (const item of items) {
    if (!item.spec) {
      none.items.push(item)
      continue
    }
    const id = `${item.organisation}/${item.key.slice(0, item.key.lastIndexOf('-'))}/${item.spec.slug}`
    const group = groups.get(id) ?? { id, title: item.spec.title, items: [] }
    group.items.push(item)
    groups.set(id, group)
  }
  return [...groups.values(), ...(none.items.length > 0 ? [none] : [])]
}

/**
 * The tasks that a start of the item's whole story does, when that is a choice: the item is one of several that are left.
 * `suggested`: nobody but the item's own person has one of them.
 */
export function storyChoice(item: Pick<CloudWorkItemDetail, 'key' | 'status' | 'assignee' | 'story'>): { keys: string[]; suggested: boolean } | null {
  const left = (item.story?.tasks ?? []).filter(isOpenWorkItem)
  if (left.length < 2 || !left.some(task => task.key === item.key)) return null
  return { keys: left.map(task => task.key), suggested: left.every(task => !task.assignee || task.assignee.id === item.assignee?.id) }
}

/** What the agent in the cloud does with the item now. */
export function cloudRunWord(run: NonNullable<CloudWorkItemDetail['cloudRun']>): { key: string; values?: { keys: string[] } } {
  if (run.status === 'needs_you') return { key: 'specs.plan.run.asks' }
  if (run.status === 'running') return { key: 'specs.plan.run.works' }
  return run.waitsFor.length > 0 ? { key: 'specs.plan.run.waits', values: { keys: run.waitsFor } } : { key: 'specs.plan.run.starts' }
}

/**
 * What the view shows for a problem: the i18n key and its values, and what it offers.
 * - `signIn`: the empty state with **Sign in to Nexgile Cloud** (opens Settings → Account);
 * - `openTerms`: **Open in browser** on the web app (`url`);
 * - `retry`: **Retry** (and, for `rate_limited`, an automatic retry after `retryAfterSeconds`);
 * - `takeOver`: **Take over** (an item someone else works on).
 */
export interface ProblemView {
  key: string
  values?: Record<string, string | number>
  offer?: 'signIn' | 'openTerms' | 'retry' | 'takeOver'
  url?: string
  retryAfterSeconds?: number
}

/** The person another person's claim names (`assigned_to_other` and `run_active` carry `details.assignee`). */
export function claimantName(problem: WorkItemsProblem): string | null {
  if (problem.code !== 'tool') return null
  const assignee = problem.details?.assignee as { name?: unknown } | undefined
  return typeof assignee?.name === 'string' && assignee.name.trim() ? assignee.name.trim() : null
}

export function problemView(problem: WorkItemsProblem): ProblemView {
  switch (problem.code) {
    case 'not_signed_in':
      return { key: 'specs.workItems.desktop.signInDescription', offer: 'signIn' }
    case 'needs_sign_in':
      return { key: 'specs.workItems.desktop.signInAgain', offer: 'signIn' }
    case 'blocked':
      return { key: 'specs.workItems.desktop.blocked' }
    case 'disabled':
      return { key: 'specs.workItems.desktop.disabled', offer: 'retry' }
    case 'legal_not_accepted':
      return { key: 'specs.workItems.desktop.legal', offer: 'openTerms', url: problem.url }
    case 'rate_limited':
      return { key: 'specs.workItems.desktop.rateLimited', values: { seconds: problem.retryAfterSeconds }, offer: 'retry', retryAfterSeconds: problem.retryAfterSeconds }
    case 'unreachable':
      return { key: 'specs.workItems.desktop.unreachable', offer: 'retry' }
    case 'invalid_answer':
      return { key: 'specs.workItems.desktop.invalidAnswer', offer: 'retry' }
    case 'tool': {
      const name = claimantName(problem)
      if (problem.toolCode === 'assigned_to_other') {
        return name ? { key: 'specs.workItems.desktop.workingOnIt', values: { name }, offer: 'takeOver' } : { key: 'specs.workItems.desktop.someoneWorkingOnIt', offer: 'takeOver' }
      }
      if (problem.toolCode === 'run_active') {
        return name ? { key: 'specs.workItems.desktop.workingOnIt', values: { name } } : { key: 'specs.workItems.desktop.someoneWorkingOnIt' }
      }
      if (problem.toolCode === 'not_found' || problem.toolCode === 'forbidden') return { key: 'specs.workItems.desktop.notFound' }
      if (problem.toolCode === 'version_conflict') return { key: 'specs.workItems.errors.versionConflict', offer: 'retry' }
      if (problem.toolCode === 'needs_person') return { key: 'specs.workItems.errors.needsPerson' }
      return { key: 'specs.workItems.desktop.refused', values: { message: problem.message } }
    }
  }
}

/**
 * A brief as a person reads it. The agent gets other people's words inside `<untrusted_…>` with a line before them that
 * says how to treat them; on the page both only stand in the way of the words.
 */
export function briefForReading(brief: string): string {
  return brief.replace(/^([^\n]+)\n\n<untrusted_(\w+)>\n([\s\S]*?)\n?<\/untrusted_\2>$/gm, (_all, note: string, _name, words: string) => {
    const older = /\d+ older \w+ \w+ not here/.exec(note)
    return older ? `${older[0]}.\n\n${words}` : words
  })
}

/** True when the problem means the cloud has no sign-in for this workspace (the view shows its empty state). */
export function isSignInProblem(problem: WorkItemsProblem): boolean {
  return problem.code === 'not_signed_in' || problem.code === 'needs_sign_in'
}

/** Only web addresses open in the browser (an item's URL comes from the cloud). */
export function isOpenableUrl(url: string | null | undefined): url is string {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/** The refusals of **Start** the view words itself; any other shows the service's message. */
const START_REFUSAL_KEYS: Record<string, string> = {
  no_target: 'specs.workItems.desktop.refusal.noTarget',
  several_targets: 'specs.workItems.desktop.refusal.severalTargets',
  not_a_target: 'specs.workItems.desktop.refusal.severalTargets',
  not_trusted: 'specs.workItems.desktop.refusal.notTrusted',
  folder_not_trusted: 'specs.workItems.desktop.refusal.notTrusted',
  no_spec_task: 'specs.workItems.desktop.refusal.noSpecTask',
  already_running: 'specs.workItems.desktop.refusal.alreadyRunning',
  task_running: 'specs.workItems.desktop.refusal.taskRunning',
  story_done: 'specs.workItems.desktop.refusal.storyDone',
  threads_off: 'specs.workItems.desktop.refusal.threadsOff',
}

/** A refusal of **Start** in the view's words: its key and values (a folder by its name). */
export function startRefusalView(refusal: WorkItemStartRefusal): { key: string; values?: Record<string, string> } {
  const key = START_REFUSAL_KEYS[refusal.code]
  if (!key) return { key: 'specs.workItems.desktop.refusal.other', values: { message: refusal.message } }
  if (refusal.key) return { key, values: { key: refusal.key } }
  if (refusal.folder) return { key, values: { folder: refusal.folder.split(/[\\/]/).filter(Boolean).pop() ?? refusal.folder } }
  return { key }
}

/** The refusal codes the view words (for the en.json check). */
export const START_REFUSAL_CODES = Object.keys(START_REFUSAL_KEYS)
