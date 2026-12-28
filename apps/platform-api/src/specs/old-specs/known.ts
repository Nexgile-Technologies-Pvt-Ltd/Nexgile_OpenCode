/**
 * OLD-4: when two differences are the same one, and how one stands. A decision belongs to the two sides that a person read and not
 * to a row, so it holds after another comparison, in another plan, and when the agent quotes a sentence more or less. It ends
 * when one of the sides says something else. Pure.
 */
import type { OldSpecDifferenceState, OldSpecOutcome, OpenPointState } from '@nexgile/platform-client'

/** Today's side: a statement (a rule, or a passage of a document), lines of code, or nothing. */
export type NowSide = 'said' | 'code' | 'none'

export interface Sides {
  /** SHA-256 of each sentence of the old file that the statement touches; empty: no old file speaks of it. */
  oldKeys: readonly string[]
  nowSide: NowSide
  nowKeys: readonly string[]
}

const isWithin = (a: readonly string[], b: readonly string[]) => a.length > 0 && a.every((k) => b.includes(k))
/** An agent quotes one sentence today and two tomorrow. A sentence that has other words is in neither. */
const isAlike = (a: readonly string[], b: readonly string[]) => isWithin(a, b) || isWithin(b, a)

export function isSameDifference(a: Sides, b: Sides): boolean {
  if (a.oldKeys.length === 0 || b.oldKeys.length === 0) {
    if (a.oldKeys.length !== b.oldKeys.length) return false
  } else if (!isAlike(a.oldKeys, b.oldKeys)) return false
  if (a.nowSide === 'said' || b.nowSide === 'said') return a.nowSide === b.nowSide && isAlike(a.nowKeys, b.nowKeys)
  // an agent that looks again finds the lines of code, or does not find them any more: the statement is the same
  return a.nowKeys.length === 0 || b.nowKeys.length === 0 || isAlike(a.nowKeys, b.nowKeys)
}

const sentenceOf = (d: Sides) => (d.oldKeys.length > 0 ? d.oldKeys.map((k) => `old ${k}`) : d.nowKeys.map((k) => `now ${k}`))

/** For a difference those of a long list that can be the same one, in their order: they share a sentence with it. */
export function bySentence<S extends Sides>(all: readonly S[]): (d: Sides) => S[] {
  const at = new Map<string, number[]>()
  for (const [i, s] of all.entries()) for (const key of new Set(sentenceOf(s))) at.set(key, [...(at.get(key) ?? []), i])
  return (d) => [...new Set(sentenceOf(d).flatMap((key) => at.get(key) ?? []))].toSorted((a, b) => a - b).map((i) => all[i]!)
}

/** What an expert said of a rule: `confirmed` also ends the question. */
export type ExpertAnswer = 'waiting' | 'confirmed' | 'corrected' | 'rejected' | 'unknown' | 'not_mine'

export interface Decided extends Sides {
  outcome: OldSpecOutcome
  /** The state of the open point that was decided with it, or that asks the expert; null: there is none, or it is gone. */
  point: OpenPointState | null
  /** Somebody opened that point again since and decided it there: then it says what holds. */
  isOverruled: boolean
  /** With an expert who was asked about a rule; null: about no rule, or the question was taken back. */
  answer: ExpertAnswer | null
}

export interface PointOfDifference {
  state: OpenPointState
  /** The sentences of its sides. */
  keys: ReadonlySet<string>
}

export const isWaiting = (state: OpenPointState): boolean => state === 'open' || state === 'proposed'

/** Whether a person settled the open point of the difference for this very statement: a point about a rule can name others. */
export const isSettledThere = (d: Sides, point: PointOfDifference | null): boolean => point !== null && !isWaiting(point.state) && (d.oldKeys.length === 0 || d.oldKeys.some((k) => point.keys.has(k)))

/**
 * How a difference stands. `decisions`: those of the project, the newest first. `by`: the decision that says so; null for one that
 * was settled at its open point alone.
 */
export function standOf<D extends Decided>(d: Sides, point: PointOfDifference | null, decisions: readonly D[]): { state: OldSpecDifferenceState; by: D | null } {
  const mine = decisions.filter((x) => isSameDifference(x, d))
  // the one that its point was decided with counts as long as the point does
  const said = mine.find((x) => x.outcome !== 'expert' && (x.point === null || !isWaiting(x.point)) && !x.isOverruled) ?? null
  if (isSettledThere(d, point)) return { state: 'decided', by: said }
  const newest = mine.find((x) => x === said || x.outcome === 'expert') ?? null
  if (newest === null) return { state: 'open', by: null }
  if (newest === said) return { state: 'decided', by: said }
  // an expert was asked
  if (newest.point !== null) return { state: isWaiting(newest.point) ? 'asked' : 'decided', by: newest }
  if (newest.answer === 'waiting') return { state: 'asked', by: newest }
  // a rule that the expert confirmed is right; its open point, when there is one, still needs somebody who decides it
  return { state: newest.answer === 'confirmed' && (point === null || !isWaiting(point.state)) ? 'decided' : 'open', by: newest }
}
