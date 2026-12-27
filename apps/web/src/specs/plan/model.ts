/**
 * What the plan of a spec comes to (docs/specs/work-items.md, "Epic, story and task"): how many stories and tasks it has,
 * which of them have no work item yet, and how far each story is.
 */
import type { SpecWorkPlan, WorkPlanStory, WorkPlanTask } from '@nexgile/platform-client'
import { progressOf, type PlanProgress } from '@nexgile/spec-model/work-plan'

export interface Progress {
  state: PlanProgress
  done: number
  of: number
}

const itemsOf = (tasks: readonly WorkPlanTask[]) => tasks.flatMap(task => (task.item ? [task.item] : []))

/** How far a story is, by the items of its tasks; null while none of them has one. */
export function storyProgress(story: Pick<WorkPlanStory, 'tasks'>): Progress | null {
  const items = itemsOf(story.tasks)
  return items.length === 0 ? null : progressOf(items.map(item => item.status))
}

export interface PlanTotals {
  /** Those that are not "not now". */
  stories: number
  /** The tasks to do: not those that are only for a story that is "not now", unless they have an item. */
  tasks: number
  /** Of them, those without a work item. */
  withoutItem: number
  progress: Progress | null
  /** Stories that nobody planned a task for. */
  empty: number
}

export function totalsOf(plan: Pick<SpecWorkPlan, 'stories' | 'others'>): PlanTotals {
  const wanted = plan.stories.filter(story => !story.notNow)
  const tasks = [...plan.stories.flatMap(story => story.tasks.filter(task => !story.notNow || task.item)), ...plan.others]
  const items = itemsOf(tasks)
  return {
    stories: wanted.length,
    tasks: tasks.length,
    withoutItem: tasks.length - items.length,
    progress: items.length === 0 ? null : progressOf(items.map(item => item.status)),
    empty: wanted.filter(story => story.tasks.length === 0).length,
  }
}

/** The stories that are open when the tree is shown first: those with something left to do; all while nothing has begun. */
export function openAtFirst(plan: Pick<SpecWorkPlan, 'stories'>): Set<string> {
  const left = plan.stories.filter(story => storyProgress(story)?.state !== 'done' && !story.notNow)
  return new Set((left.length > 0 ? left : plan.stories).slice(0, OPEN_AT_FIRST).map(story => story.id))
}

/** More stories than this are opened by hand: a plan of a hundred is read by its headings. */
export const OPEN_AT_FIRST = 12

/** How far an epic is, by the counts of the project's list; null while it has no work items. */
export function countsProgress(counts: Readonly<Record<'todo' | 'doing' | 'done', number>>): Progress | null {
  const of = counts.todo + counts.doing + counts.done
  if (of === 0) return null
  return { state: counts.done === of ? 'done' : counts.done + counts.doing > 0 ? 'doing' : 'todo', done: counts.done, of }
}

/** Epics shown on one page: those with open work come first, so older finished ones are what is left out. */
export const SHOWN_EPICS = 200
