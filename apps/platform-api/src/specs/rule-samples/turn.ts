/**
 * OLD-5: whose turn it is with which rule of a sample, and when the sample is enough (docs/specs/rule-checks.md). Pure: the
 * service reads and writes the rows and holds the sample's row meanwhile.
 *
 * - Rules are graded in the order of the draw, by whoever asks next: an expert who stops leaves the rest to the others.
 * - The first answer other than "I do not know" counts. One rule in ten goes to a second expert as well, who is not told.
 * - What a sample says is looked at after every twenty grades, and when nothing is left to grade; never before as many as the goal
 *   asked for in the beginning: a sample that ends as soon as it looks good says too often what is not so
 *   (`packages/spec-model/src/__tests__/rule-samples.test.ts` draws thousands).
 */
import type { RuleGrade, RuleSampleWaits } from '@nexgile/platform-client'
import { figureOf, GRADES_BETWEEN, isEnough, rulesNeeded, type Drawn, type Goal, type LayerGrades, type Range } from '@nexgile/spec-model/rule-samples'

export interface GradeNow {
  id: string
  /** Null: the account is gone, or it is that of an expert without one, who gave it in a table (`expert`, EAS-6). */
  userId: string | null
  expert: string | null
  /** In which order people came to the rule. */
  nth: number
  answer: RuleGrade
  right: string | null
  checkId: string | null
}

/** A drawn rule with what people say of it now. */
export interface Place {
  id: string
  place: number
  /** Its layer's place among the layers, from 0. */
  layer: number
  isDouble: boolean
  /** By `nth`. */
  grades: readonly GradeNow[]
  /** What came in a table after the sample had ended (EAS-6): it is shown, and counts for nothing here. */
  late: readonly GradeNow[]
}

export interface Grader {
  userId: string
  /** The rule that this person was given last, and until when nobody else gets it. */
  ruleId: string | null
  heldUntil: Date | null
}

const known = (p: Pick<Place, 'grades'>) => p.grades.filter((g) => g.answer !== 'unknown')
/** The answer that counts for the figure. */
export const countingGrade = (p: Pick<Place, 'grades'>): GradeNow | null => known(p)[0] ?? null
/** Everybody who grades said that they do not know. */
export const nobodyKnows = (p: Pick<Place, 'grades'>, graders: ReadonlyArray<Pick<Grader, 'userId'>>): boolean =>
  p.grades.length > 0 && known(p).length === 0 && graders.every((g) => p.grades.some((x) => x.userId === g.userId))

/**
 * The rules of the sample that this person can be given now, in the order of the draw: not those that they answered, that others answered
 * already, or that somebody else has in front of them. {@link samplesToGrade} counts the same ones for many samples at once.
 */
export function openTo<P extends Place>(places: readonly P[], size: number, me: string, graders: readonly Grader[], now: Date): P[] {
  const held = new Set(graders.flatMap((g) => (g.userId !== me && g.ruleId !== null && g.heldUntil !== null && g.heldUntil > now ? [g.ruleId] : [])))
  return places.filter((p) => p.place <= size && !held.has(p.id) && !p.grades.some((g) => g.userId === me) && (known(p).length === 0 || (p.isDouble && known(p).length === 1)))
}

/** The rule that this person grades next; of a rule that they have already the same one. */
export function nextPlace<P extends Place>(places: readonly P[], size: number, me: string, graders: readonly Grader[], now: Date): { place: P | null; waits: RuleSampleWaits | null } {
  const free = openTo(places, size, me, graders, now)
  const before = graders.find((g) => g.userId === me)?.ruleId
  const next = free.find((p) => p.id === before) ?? free[0]
  if (next) return { place: next, waits: null }
  const open = places.filter((p) => p.place <= size && known(p).length === 0)
  return { place: null, waits: open.some((p) => !p.grades.some((g) => g.userId === me)) ? 'others' : open.length > 0 ? 'unknown' : 'none' }
}

/** What was graded, by layer; `sizes`: all rules of each. */
export function gradesOf(places: readonly Place[], sizes: readonly number[]): LayerGrades[] {
  const out = sizes.map((size) => ({ size, graded: 0, right: 0 }))
  for (const p of places) {
    const grade = countingGrade(p)
    if (!grade) continue
    out[p.layer]!.graded++
    if (grade.answer === 'right') out[p.layer]!.right++
  }
  return out
}

/** The figure as it may be shown: not of a few rules, unless there are no more. */
export function shownFigure(grades: readonly LayerGrades[]): Range | null {
  const graded = grades.reduce((n, l) => n + l.graded, 0)
  return graded >= GRADES_BETWEEN || grades.every((l) => l.graded >= l.size) ? figureOf(grades) : null
}

export interface Standing {
  goal: Goal
  /** What the goal asked for in the beginning, and how many of the drawn rules are to be graded now. */
  first: number
  size: number
}

/** After a grade: how many of the drawn rules are to be graded, and whether that was enough. `before`: after many at once (EAS-6), how many were graded without them. */
export function lookAgain({ goal, first, size }: Standing, places: readonly Place[], sizes: readonly number[], graders: readonly Grader[], before?: number): { size: number; ended: 'enough' | 'all' | null } {
  const grades = gradesOf(places, sizes)
  const graded = grades.reduce((n, l) => n + l.graded, 0)
  if (graded >= sizes.reduce((n, s) => n + s, 0)) return { size, ended: 'all' }
  const stuck = places.filter((p) => nobodyKnows(p, graders)).length
  const isOver = places.every((p) => p.place > size || countingGrade(p) !== null || nobodyKnows(p, graders))
  const isDue = before === undefined ? graded % GRADES_BETWEEN === 0 : Math.floor(graded / GRADES_BETWEEN) > Math.floor(before / GRADES_BETWEEN)
  if (!isDue && !isOver) return { size, ended: null }
  const figure = figureOf(grades)
  const lastOf = (of: (p: Place) => boolean) => places.reduce((n, p) => (of(p) ? Math.max(n, p.place) : n), 0)
  // the ones that nobody has to look at any more were never part of it
  if (figure && isEnough(figure, goal, { graded, first, isAll: false })) return { size: Math.max(first, lastOf((p) => p.grades.length > 0)), ended: 'enough' }
  const draw: Drawn[] = places.map((p) => ({ ruleId: p.id, layer: p.layer }))
  // rules that nobody knows are replaced by the next ones of the draw
  const needed = figure ? rulesNeeded(draw, sizes, figure.share, goal, first) : first
  const touched = lastOf((p) => p.grades.length > 0 || graders.some((g) => g.ruleId === p.id))
  const next = Math.max(first, needed + stuck, touched, isOver ? size + GRADES_BETWEEN : 0)
  return { size: Math.min(places.length, next), ended: null }
}
