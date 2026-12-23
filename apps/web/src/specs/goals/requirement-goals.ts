/**
 * The dialog **Goals** of a requirements document (SCP-14) apart from its fields: which requirements the text has, which
 * goals each serves, and what a person's ticks ask of the server.
 */
import type { DecideGoalsBody, GoalLink } from '@nexgile/platform-client'
import type { DocumentGoal, PlacedGoals } from './document-goals'

/** What a person ticked and unticked: by requirement, then by goal. */
export type GoalTicks = ReadonlyMap<string, ReadonlyMap<string, boolean>>

/** A requirement of the text on the screen. */
export interface TextRequirement {
  anchor: string
  title: string
}

export const linkTo = (stored: PlacedGoals | undefined, goalId: string): GoalLink | undefined => stored?.links.find((l) => l.goalId === goalId)

export function isTicked(ticks: GoalTicks, anchor: string, stored: PlacedGoals | undefined, goalId: string): boolean {
  return ticks.get(anchor)?.get(goalId) ?? linkTo(stored, goalId)?.state === 'serves'
}

/** The ticks with one more; a tick that is as it was before asks for nothing. */
export function withTick(ticks: GoalTicks, anchor: string, stored: PlacedGoals | undefined, goalId: string, on: boolean): GoalTicks {
  const own = new Map(ticks.get(anchor))
  if (on === (linkTo(stored, goalId)?.state === 'serves')) own.delete(goalId)
  else own.set(goalId, on)
  const next = new Map(ticks)
  if (own.size > 0) next.set(anchor, own)
  else next.delete(anchor)
  return next
}

/**
 * What the ticks ask for: a request for each goal that requirements get, with the words the person read, and one for all
 * links that go. A requirement is named as it is stored, which can be another ID than the text on the screen has.
 */
export function requestsOf(ticks: GoalTicks, goals: readonly Pick<DocumentGoal, 'id' | 'words'>[], documentId: string, stored: ReadonlyMap<string, PlacedGoals>, requirements: readonly TextRequirement[]): DecideGoalsBody[] {
  const titles = new Map(requirements.map((r) => [r.anchor, r.title]))
  const requests: DecideGoalsBody[] = []
  const chosen = [...ticks]
  for (const goal of goals) {
    const places = chosen.filter(([, own]) => own.get(goal.id) === true).map(([anchor]) => ({ documentId, anchor: stored.get(anchor)?.anchor ?? anchor, title: stored.get(anchor)?.anchorText ?? titles.get(anchor) ?? '' }))
    if (places.length > 0) requests.push({ action: 'link', goalId: goal.id, words: goal.words, places })
  }
  const linkIds = chosen.flatMap(([anchor, own]) => [...own].flatMap(([goalId, on]) => (on ? [] : (linkTo(stored.get(anchor), goalId)?.id ?? []))))
  if (linkIds.length > 0) requests.push({ action: 'unlink', linkIds })
  return requests
}
