/**
 * SOU-4, with no React: what a decision needs besides its own statement, as the panel **From this meeting** takes it over: which criteria go
 * with which decision, how many statements each page has now and afterwards, and which words of a statement change.
 */
import type { MeetingCases, MeetingCriterion, MeetingPlace, MeetingPoint, MeetingPoints, MeetingQuestion } from '@nexgile/platform-client'
import { canTake, decisionsIn, mayTryAgain, pageHref, type PageAddress } from './model'

/** Nothing became of the criterion yet, and a press can change that. */
export const canTakeCriterion = (c: MeetingCriterion): boolean => mayTryAgain(c.problem) && (c.state === 'open' || (c.state === 'asked' && c.maySuggest))
/** Those that a press on their decision takes with it. */
export const criteriaOf = (p: MeetingPoint): MeetingCriterion[] => p.criteria.filter((c) => c.state !== 'dropped')
export const criteriaToTake = (p: MeetingPoint): MeetingCriterion[] => p.criteria.filter((c) => c.ticked && canTakeCriterion(c))

/** Its criteria can go on their own: the page has the decision by now. */
const isOnPage = (p: MeetingPoint) => p.state === 'done' || (p.problem === 'there' && p.ticked)
/** The decision goes with the next press, or went before, so that its criteria can. */
export const bringsCriteria = (p: MeetingPoint): boolean => isOnPage(p) || (p.ticked && canTake(p))
/** Whether a press on this decision alone does something. */
export const canTakeOver = (p: MeetingPoint): boolean => canTake(p) || (isOnPage(p) && criteriaToTake(p).length > 0)
/** What **Take over everything** sends: decisions, each of which brings its criteria. */
export const toTakeOver = (points: readonly MeetingPoint[]): MeetingPoint[] => decisionsIn(points).filter((p) => (p.ticked && canTake(p)) || (isOnPage(p) && criteriaToTake(p).length > 0))
/** Nothing that could be taken over stays behind. */
export const isEverything = (points: readonly MeetingPoint[]): boolean => decisionsIn(points).every((p) => (p.ticked || !canTake(p)) && (!bringsCriteria(p) || p.criteria.every((c) => c.ticked || !canTakeCriterion(c))))

/** Everything that a press on these decisions is about, for what is said after it: what was done before is not said again. */
export const heldBy = (points: readonly MeetingPoint[]): string[] => points.flatMap((p) => [...(p.state === 'done' ? [] : [p.id]), ...criteriaToTake(p).map((c) => c.id)])

export interface PageCount {
  key: string
  title: string
  href: string | null
  /** The statements that it has now; null for a new page. */
  now: number | null
  /** Those that it has when everything that is ticked, and what waits there from this meeting, was accepted. */
  after: number
  changed: number
  /** Suggestions of this meeting that wait there for a yes. */
  waits: number
  /** What the next press takes there. */
  takes: number
}

const keyOf = (place: MeetingPlace | null): string | null => (place?.type === 'page' ? place.documentId : place?.type === 'new' ? ['new', ...place.folder, place.title].join('/') : null)

/** The pages of the decisions that go with the next press or wait for a yes, in the order of their cards. */
export function pageCounts({ points, pages }: Pick<MeetingPoints, 'points' | 'pages'>, at: PageAddress): PageCount[] {
  const has = new Map(pages.map((p) => [p.documentId, p.criteria]))
  const counts = new Map<string, PageCount>()
  const count = (place: MeetingPlace | null, what: Pick<MeetingPoint, 'kind' | 'text' | 'isOutside' | 'result'>) => {
    const key = keyOf(place)
    if (key === null || !place || place.type === 'phase') return
    // a page that this meeting made is a new one until its first statement was accepted
    const now = place.type === 'page' && !(what.kind === 'page' && !has.get(place.documentId)) ? (has.get(place.documentId) ?? 0) : null
    const one = counts.get(key) ?? { key, title: place.title, href: pageHref(at, place), now, after: now ?? 0, changed: 0, waits: 0, takes: 0 }
    if (what.text !== '' && !what.isOutside && (what.kind === 'add' || what.kind === 'page')) one.after++
    if (what.kind === 'remove') one.after = Math.max(0, one.after - 1)
    if (what.kind === 'change') one.changed++
    if (what.result?.status === 'pending') one.waits++
    else one.takes++
    counts.set(key, one)
  }
  const isWaiting = (x: Pick<MeetingPoint, 'state' | 'result'>) => x.state === 'done' && x.result?.status === 'pending'
  for (const p of decisionsIn(points)) {
    if ((p.ticked && canTake(p)) || isWaiting(p)) count(p.place, p)
    if (bringsCriteria(p)) for (const c of p.criteria) if ((c.ticked && canTakeCriterion(c)) || isWaiting(c)) count(c.place ?? p.place, c)
  }
  return [...counts.values()]
}

/** A number that somebody writes differently now may stand in other places too, which the page asks about once the change is accepted. */
export const changesNumber = (points: readonly MeetingPoint[]): boolean => {
  const numbers = (s: string) => (s.match(/\d+(?:[.,:]\d+)*/g) ?? []).sort().join(' ')
  return toTakeOver(points).some((p) => [p, ...criteriaToTake(p)].some((x) => x.kind === 'change' && x.was !== null && numbers(x.was) !== '' && numbers(x.was) !== numbers(x.text)))
}

// ── the cases ───────────────────────────────────────────────────────────────

export interface CasesSoFar {
  /** Decisions whose cases an agent goes through now, or in a moment. */
  looking: number
  /** Decisions that nobody had gone through, and those where it stopped, with why. */
  none: number
  stopped: number
  problem: MeetingCases['problem']
}

export function casesSoFar(points: readonly MeetingPoint[]): CasesSoFar {
  const cases = decisionsIn(points).flatMap((p) => (p.cases ? [p.cases] : []))
  const of = (...states: ReadonlyArray<MeetingCases['state']>) => cases.filter((c) => states.includes(c.state))
  return { looking: of('waiting', 'looking').length, none: of('none').length, stopped: of('stopped').length, problem: of('stopped')[0]?.problem ?? null }
}

export const questionsIn = (points: readonly MeetingPoint[], ...states: ReadonlyArray<MeetingQuestion['state']>): MeetingQuestion[] => decisionsIn(points).flatMap((p) => p.questions.filter((q) => states.includes(q.state)))

// ── words that change ───────────────────────────────────────────────────────

export interface ChangedWords {
  before: string
  was: string
  now: string
  after: string
}

/** The words that change in a statement, with what stays the same around them: "up to [5,000 → 10,000] euros". */
export function changedWords(was: string, now: string): ChangedWords {
  const [a, b] = [was.split(/(\s+)/), now.split(/(\s+)/)]
  let from = 0
  while (from < a.length && from < b.length && a[from] === b[from]) from++
  let end = 0
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const cut = (list: readonly string[]) => list.slice(from, list.length - end).join('')
  return { before: a.slice(0, from).join(''), was: cut(a), now: cut(b), after: a.slice(a.length - end).join('') }
}
