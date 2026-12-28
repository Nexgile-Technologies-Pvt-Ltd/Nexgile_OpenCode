/**
 * What a score is worth (FLW-6). Most models are surer than they are right. So somebody marks cases with the class that is right, the same model
 * says its scores for them, and from the two comes a curve: an answer with 0.95 was right in 82 of 100 cases, so it counts as 0.82.
 */
import { hexOf, sha256Of } from '../expr/sha256.ts'
import type { ClassifyStep, SetRight } from '../schema/workflows.ts'
import type { ClassShare } from './shares.ts'

/** So many cases have to be marked before a share says something about the next ones. */
export const ENOUGH_CASES = 50
/** Of fewer cases than these nobody says how many percent of them were right. */
const LEAST_OF_POINT = 10
const MOST_POINTS = 10
/** In so many parts the cases are looked at, each with the curve of the others. */
const PARTS = 5

/** A marked case after the model has answered: how sure it was of its class, from 0 to 1, and whether the class was right. */
export interface MarkedCase {
  said: number
  right: boolean
}

/** What the scores belong to. A change of it makes another question of it, for which nobody has measured anything. */
export function digestOfClasses({ question, title, classes, model, votes }: Pick<ClassifyStep, 'question' | 'title' | 'classes' | 'model' | 'votes'>): string {
  const named = classes.map(({ id, title: name, description, examples = [] }) => [id, name, description, examples])
  return `sha256:${hexOf(sha256Of(JSON.stringify([question ?? title, named, model, votes ?? null])))}`
}

/** What a score of the model stands for: in a straight line between two points, and as at the last point outside of them. */
export function worthOf(share: number, points: SetRight['points']): number {
  const said = share * 100
  const after = points.findIndex((point) => point.said >= said)
  if (after === -1) return points.at(-1)!.right / 100
  const high = points[after]!
  const low = points[after - 1]
  if (low === undefined) return high.right / 100
  return (low.right + ((said - low.said) / (high.said - low.said)) * (high.right - low.right)) / 100
}

/**
 * The shares after the curve. The first class stays the first one: the curve says how often the model is right, and not what is right when it is
 * wrong. What it takes from the first one goes to the others as they shared the rest before, and none of them gets more than the first one.
 */
export function setSharesRight(shares: readonly ClassShare[], points: SetRight['points']): ClassShare[] {
  const [first, ...others] = shares as [ClassShare, ...ClassShare[]]
  const share = worthOf(first.share, points)
  const rest = others.reduce((total, one) => total + one.share, 0)
  return [{ ...first, share }, ...others.map((one) => ({ ...one, share: Math.min(share, (1 - share) * (rest > 0 ? one.share / rest : 1 / others.length)) }))]
}

/** The curve that these cases give. The more cases, the more points it has; a higher score never stands for a lower share. */
export function pointsFrom(cases: readonly MarkedCase[]): SetRight['points'] {
  const sorted = cases.map((one, index) => ({ ...one, index })).sort((a, b) => a.said - b.said || a.index - b.index)
  const count = Math.min(MOST_POINTS, Math.max(1, Math.floor(sorted.length / LEAST_OF_POINT)))
  const groups = Array.from({ length: count }, (_, at) => sorted.slice(Math.floor((at * sorted.length) / count), Math.floor(((at + 1) * sorted.length) / count)))
    .filter((group) => group.length > 0)
    .map((group) => ({ cases: group.length, said: group.reduce((total, { said }) => total + said, 0), right: group.filter(({ right }) => right).length }))
  // where a surer group was right less often, the two are one group
  const steps: typeof groups = []
  for (let group of groups) {
    for (let last = steps.at(-1); last && (last.right / last.cases >= group.right / group.cases || percentSaid(last) >= percentSaid(group)); last = steps.at(-1)) {
      steps.pop()
      group = { cases: last.cases + group.cases, said: last.said + group.said, right: last.right + group.right }
    }
    steps.push(group)
  }
  // 10 of 10 do not say that the next one is right too: one that is right and one that is wrong are added to each group
  const points = steps.map((group) => ({ said: percentSaid(group), right: Math.floor(((group.right + 1) / (group.cases + 2)) * 100) }))
  // a small group after a large one can end up lower by that
  return points.reduce<SetRight['points']>((all, point) => [...all, { ...point, right: Math.max(point.right, all.at(-1)?.right ?? 0) }], [])
}
const percentSaid = ({ said, cases }: { said: number; cases: number }): number => Math.round((said / cases) * 100)

/** Scores that are said in the same words: "0.8" is everything from 0.80 to below 0.90. */
export interface ScoreBand {
  from: number
  to: number
  cases: number
  right: number
  /** The mean of their scores. Null: there is none. */
  said: number | null
}
const BANDS: readonly number[] = [0, 0.5, 0.6, 0.7, 0.8, 0.9]

/** How many answers with such a score were right. From here a person sees whether "0.8" is right 8 times in 10. The surest come first. */
export function bandsOf(cases: readonly MarkedCase[]): ScoreBand[] {
  return BANDS.map((from, index) => {
    const to = BANDS[index + 1] ?? 1
    // a score is written with two digits, rounded down, and counts as it is written
    const inside = cases.filter(({ said }) => hundredths(said) >= hundredths(from) && (to === 1 || hundredths(said) < hundredths(to)))
    return { from, to, cases: inside.length, right: inside.filter(({ right }) => right).length, said: inside.length === 0 ? null : inside.reduce((total, { said }) => total + said, 0) / inside.length }
  }).reverse()
}
const hundredths = (share: number): number => Math.floor(share * 100 + 1e-9)

/**
 * The same cases with their scores set right, each by a curve that was made without it. A curve that is looked at with its own cases would always
 * look right.
 */
export function setRightByOthers(cases: readonly MarkedCase[]): MarkedCase[] {
  return cases.map((one, index) => {
    const others = curveWithout(cases, index % PARTS)
    return others.length === 0 ? one : { ...one, said: worthOf(one.said, others) }
  })
}
const curves = new WeakMap<readonly MarkedCase[], SetRight['points'][]>()
function curveWithout(cases: readonly MarkedCase[], part: number): SetRight['points'] {
  let known = curves.get(cases)
  if (!known) curves.set(cases, (known = Array.from({ length: PARTS }, (_, at) => cases.filter((_one, index) => index % PARTS !== at)).map((others) => (others.length === 0 ? [] : pointsFrom(others)))))
  return known[part]!
}

/** So far the share of right answers may be from what their scores say: in ten or twenty cases nobody hits it exactly. */
const NEAR = 0.1
/** Whether the scores of a band are worth what they say. Null: there are too few cases to know it. */
export const bandHolds = ({ cases, right, said }: ScoreBand): boolean | null => (cases < LEAST_OF_POINT || said === null ? null : Math.abs(right / cases - said) <= NEAR + 1e-9)
