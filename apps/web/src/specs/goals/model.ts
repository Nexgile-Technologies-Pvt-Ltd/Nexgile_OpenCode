/**
 * SCP-14: the goals of a project as the page **Goals**, a requirements document and a product document show them
 * (docs/specs/goals.md). Which requirement a change concerns is the server's word; this puts the answers under their goals.
 */
import type { FlagKey, GoalChange, GoalLink, GoalLinkState, GoalRequirement, GoalView, SpecGoal, SpecGoals } from '@nexgile/platform-client'
import { goalId } from '@nexgile/spec-model/goals'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const GOALS_FLAG = 'specs.goals' satisfies FlagKey

/** The parts of the page, in their order; `?view=` of its address. */
export const GOALS_PAGE_VIEWS = ['open', 'proposed', 'goals', 'without', 'change', 'dropped', 'work'] as const
export type GoalsPageView = (typeof GOALS_PAGE_VIEWS)[number]

export const VIEW_KEYS: Readonly<Record<GoalsPageView, string>> = {
  open: 'specs.goals.view.open',
  proposed: 'specs.goals.view.proposed',
  goals: 'specs.goals.view.goals',
  without: 'specs.goals.view.without',
  change: 'specs.goals.view.change',
  dropped: 'specs.goals.view.dropped',
  work: 'specs.goals.view.work',
}

/** How many wait in a part of the page; `change` and `dropped` count a requirement once for each goal it served. */
export function countOf(value: SpecGoals, view: GoalsPageView): number {
  switch (view) {
    case 'open':
      return value.open
    case 'proposed':
      return value.proposed
    case 'goals':
      return value.goals.filter((g) => !g.isGone).length
    case 'without':
      return value.withoutGoal
    case 'change':
      return value.goals.reduce((n, g) => n + g.counts.change, 0)
    case 'dropped':
      return value.goals.reduce((n, g) => n + g.counts.dropped, 0)
    case 'work':
      return value.work
  }
}

/** The part that is open: the one of the address, else the first where somebody has to decide, else the goals. */
export function viewOf(search: string, value: SpecGoals): GoalsPageView {
  const asked = new URLSearchParams(search).get('view')
  if ((GOALS_PAGE_VIEWS as readonly string[]).includes(asked ?? '')) return asked as GoalsPageView
  return value.open > 0 ? 'open' : value.proposed > 0 ? 'proposed' : 'goals'
}
/** Goals, those without one, and what else has something in it; the open one stays when it runs empty. */
export const viewsOf = (value: SpecGoals, open: GoalsPageView): GoalsPageView[] => GOALS_PAGE_VIEWS.filter((v) => v === 'goals' || v === 'without' || v === open || countOf(value, v) > 0)

/** What a person does with requirements of a goal. */
export type LinkAction = 'keep' | 'change' | 'drop' | 'reopen' | 'accept' | 'decline' | 'unlink'
export const ACTIONS_OF: Readonly<Record<GoalLinkState, readonly LinkAction[]>> = {
  open: ['keep', 'change', 'drop'],
  proposed: ['accept', 'decline'],
  serves: ['keep', 'unlink'],
  change: ['keep', 'drop', 'reopen'],
  dropped: ['reopen'],
}
/** The words of a button: for one requirement, and for a group. A requirement that serves the goal moves to another one. */
export const actionKey = (action: LinkAction, state: GoalLinkState): string => (action === 'keep' && state === 'serves' ? 'specs.goals.act.move' : `specs.goals.act.${action}`)

export interface LinkRow {
  requirement: GoalRequirement
  link: GoalLink
}
export interface GoalGroup {
  goalId: string
  number: number
  /** Null: the goals were read before the requirements, and do not have it yet. */
  goal: SpecGoal | null
  rows: LinkRow[]
}

/** The requirements of a list under the goals of their links in that state, by the numbers of the goals. */
export function groupsOf(items: readonly GoalRequirement[], state: GoalLinkState, goals: readonly SpecGoal[]): GoalGroup[] {
  const known = new Map(goals.map((g) => [g.id, g]))
  const groups = new Map<string, GoalGroup>()
  for (const requirement of items) {
    for (const link of requirement.links) {
      if (link.state !== state) continue
      const group = groups.get(link.goalId)
      if (group) group.rows.push({ requirement, link })
      else groups.set(link.goalId, { goalId: link.goalId, number: link.number, goal: known.get(link.goalId) ?? null, rows: [{ requirement, link }] })
    }
  }
  return [...groups.values()].sort((a, b) => a.number - b.number)
}

/** The requirements of a list by their spec, in the order of the list. */
export const bySpec = (items: readonly GoalRequirement[]): Array<{ id: string; title: string; items: GoalRequirement[] }> =>
  [...Map.groupBy(items, (r) => r.specId)].map(([id, list]) => ({ id, title: list[0]!.specTitle, items: list }))

/** The goals somebody can choose: those the documents have. */
export const goalsToChoose = (goals: readonly SpecGoal[]): SpecGoal[] => goals.filter((g) => !g.isGone)

/** Whether a goal has these words in it, or is called so: `GOAL-3`, `3`, `phone order`. */
export function matchesGoal(goal: Pick<SpecGoal, 'number' | 'words'>, query: string): boolean {
  const all = `${goalId(goal.number)} ${goal.words}`.toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => all.includes(word))
}

/** The start of a long goal, for a place with little room. */
export function shortGoal(words: string, max = 300): string {
  const chars = Array.from(words)
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : words
}

/** What a change was: new words, a goal that went, or one that is new or came back. */
export const changeKind = (c: Pick<GoalChange, 'was' | 'now'>): 'changed' | 'gone' | 'added' => (c.now === null ? 'gone' : c.was === null ? 'added' : 'changed')

export type GoalsProblem = SpecsProblem & { /** The page reads its lists again. */ stale?: boolean }

export function goalsProblem(error: unknown): GoalsProblem {
  if (codeOf(error) === 'stale_revision') {
    const reason = reasonOf(error)
    return { key: reason === 'goal_gone' ? 'specs.goals.errors.goalGone' : reason === 'goal_changed' ? 'specs.goals.errors.goalChanged' : 'specs.goals.errors.stale', stale: true }
  }
  return specsProblem(error)
}

/** The lists the page asks the server for. */
export const listOf = (view: GoalsPageView): GoalView | null => (view === 'goals' || view === 'work' ? null : view)
