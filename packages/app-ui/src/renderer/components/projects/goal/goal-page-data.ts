/** What the page Goal of a workstream shows (AUT-7), counted from what the workspace keeps. No React, no window. docs/cloud/workstream-goals.md. */
import { cardDecisions, suggestionsStatus } from '@nexgile/shared/threads/cards'
import { betterBy, dayIn, isOpenTry, isReached, lastValue, mondayOf, shownNumber, withUnit, type Goal, type GoalFile, type GoalTry, type GoalValue } from '@nexgile/shared/threads/goals'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'

const DAY = 86_400_000

// ─── "Week 3" ───────────────────────────────────────────────────────────────

export interface GoalSteps {
  /** Rounds are counted by the week or the day in which they were, and one by one once there were two in the same. */
  word: 'week' | 'day' | 'round'
  of(round: number): number
}

export function stepsOf({ goal, rounds }: Pick<GoalFile, 'goal' | 'rounds'>): GoalSteps {
  const isWeekly = goal.every === 'week'
  const dayOf = (at: number): number => {
    const day = dayIn(goal.timeZone, at)
    return Date.parse(`${isWeekly ? mondayOf(day) : day}T00:00:00Z`)
  }
  const first = dayOf(Date.parse(goal.setAt))
  const numbers = new Map(rounds.map(({ n, at }) => [n, Math.max(1, Math.round((dayOf(Date.parse(at)) - first) / (isWeekly ? 7 * DAY : DAY)) + 1)]))
  const areApart = new Set(numbers.values()).size === numbers.size
  return areApart ? { word: isWeekly ? 'week' : 'day', of: round => numbers.get(round) ?? round } : { word: 'round', of: round => round }
}

// ─── The line ───────────────────────────────────────────────────────────────

export interface GoalPoint {
  id: string
  /** Where it stands on the line. */
  at: number
  value: number
  shown: string
  step: number
  round: number
  commit: string
  /** The merged work that brought it. */
  pr?: { number: number; url: string }
  title?: string
  /** It does not count: it stands beside the line and not on it. */
  not?: GoalValue['not']
  isReached: boolean
}

/** The measured values in the order of time. What was measured another way before is no point of the same line. */
export function pointsOf(file: GoalFile, steps: GoalSteps = stepsOf(file)): GoalPoint[] {
  const { goal, values, rounds, tries } = file
  const heads = new Set(rounds.map(({ value }) => value))
  const beganAt = new Map(rounds.map(({ n, at }) => [n, Date.parse(at)]))
  const titles = new Map(tries.flatMap(({ pr, title }) => (pr ? [[pr.number, title] as const] : [])))
  return values
    .filter(({ not }) => not?.why !== 'other_measure')
    .map(({ id, at, committedAt, value, round, commit, pr, not }) => {
      const measuredAt = Date.parse(at)
      // The base branch stands where it was measured. What was merged since the round before stands where it was merged
      const mergedAt = !heads.has(id) && committedAt ? Math.max(beganAt.get(round - 1) ?? -Infinity, Date.parse(committedAt)) : measuredAt
      const title = pr && titles.get(pr.number)
      return {
        id, at: Math.min(measuredAt, mergedAt), value, shown: withUnit(value, goal.unit), step: steps.of(round), round, commit,
        ...(pr ? { pr } : {}), ...(title ? { title } : {}), ...(not ? { not } : {}),
        isReached: !not && isReached(goal, value),
      }
    })
    .sort((a, b) => a.at - b.at || a.round - b.round)
}

/** Steps of 1, 2, 2.5 or 5 that people can read, at most `most` lines, around all the values. */
export function axisOf(values: readonly number[], most = 5): { from: number; to: number; lines: number[] } {
  const least = Math.min(...values)
  const highest = Math.max(...values)
  const span = highest - least || Math.max(Math.abs(highest) * 0.2, 1)
  const power = 10 ** Math.floor(Math.log10(span / (most - 1)))
  for (const factor of [1, 2, 2.5, 5, 10, 20, 25, 50]) {
    const step = factor * power
    const from = Math.floor((least - span * 0.04) / step) * step
    const to = Math.ceil((highest + span * 0.08) / step) * step
    const count = Math.round((to - from) / step)
    if (count < most) {
      // No minus where nothing measured is below zero
      const start = least >= 0 ? Math.max(0, from) : from
      return { from: start, to, lines: Array.from({ length: Math.round((to - start) / step) + 1 }, (_, index) => Number((start + index * step).toPrecision(12))) }
    }
  }
  return { from: least, to: highest, lines: [least, highest] }
}

export interface PlacedPoint extends GoalPoint {
  x: number
  y: number
}

/** The words at a point, and where they stand: `top` is the line that they are written on. */
export interface PlacedLabel extends PlacedPoint {
  left: number
  top: number
}

export interface GoalPlot {
  points: PlacedPoint[]
  /** Those that say their value: the first, the last, and what merged work brought, as far as there is room. */
  labels: PlacedLabel[]
  lines: Array<{ value: number; y: number }>
  targetY: number
  /** "Week 1": below the first point of a step, as far as there is room. */
  steps: Array<{ step: number; x: number }>
}

export interface PlotBox {
  width: number
  height: number
  left: number
  right: number
  top: number
  bottom: number
}

/** The words at a point: how wide a letter is, how high a line of them, and what stays free between two of them. */
const LABEL = { letter: 6.3, height: 14, gap: 4 }
const STEP_ROOM = 72
/** From here on a line goes down so steeply that it would run through words in the middle above or below its end. */
const STEEP = 0.15

const labelWidth = ({ value, pr }: GoalPoint): number => (withUnit(value, '').length + (pr ? String(pr.number).length + 1.7 : 0)) * LABEL.letter

/** The words at a point without words of others: above it, else below it. Undefined where neither has room. */
function placeLabel(point: PlacedPoint, line: readonly PlacedPoint[], others: readonly PlacedLabel[], targetY: number, { width, height, bottom }: PlotBox): PlacedLabel | undefined {
  const index = line.findIndex(({ id }) => id === point.id)
  const isSteep = (a: PlacedPoint | undefined, b: PlacedPoint | undefined): boolean => a !== undefined && b !== undefined && (b.y - a.y) / (b.x - a.x) > STEEP
  const wide = labelWidth(point)
  const at = (left: number, top: number): PlacedLabel => ({ ...point, left: Math.max(2, Math.min(left, width - 2 - wide)), top })
  // Above it in its middle, or right of a line that comes down to it
  const above = at(isSteep(line[index - 1], point) ? point.x - 6 : point.x - wide / 2, point.y - 12)
  const below = at(isSteep(point, line[index + 1]) ? point.x + 6 - wide : point.x - wide / 2, point.y + 20)
  const isBelowFree = below.top + 6 < height - bottom
  // The line of the goal would go through the words above
  const isCut = targetY > point.y - 24 && targetY < point.y - 8 && isBelowFree
  const isFree = (one: PlacedLabel): boolean => others.every(other =>
    one.left + wide + LABEL.gap <= other.left || other.left + labelWidth(other) + LABEL.gap <= one.left || Math.abs(one.top - other.top) >= LABEL.height + LABEL.gap)
  return [...(isCut ? [] : [above]), ...(isBelowFree && (isCut || targetY < point.y || targetY > below.top + 4) ? [below] : [])].find(isFree)
}

export function plotOf(points: readonly GoalPoint[], target: number, box: PlotBox): GoalPlot {
  const { width, height, left, right, top, bottom } = box
  const { from, to, lines } = axisOf([...points.map(({ value }) => value), target])
  const y = (value: number): number => top + ((to - value) / (to - from)) * (height - top - bottom)
  const first = points[0]?.at ?? 0
  const span = (points.at(-1)?.at ?? 0) - first
  // One value alone stands in the middle
  const x = (at: number): number => left + (span > 0 ? (at - first) / span : 0.5) * (width - left - right)
  const placed = points.map(point => ({ ...point, x: x(point.at), y: y(point.value) }))
  const counted = placed.filter(({ not }) => !not)
  const wanted = [counted.at(-1), placed[0], ...placed.filter(({ pr }) => pr).reverse()].filter((one): one is PlacedPoint => one !== undefined)
  const targetY = y(target)
  const labels: PlacedLabel[] = []
  for (const one of wanted) {
    const label = labels.some(({ id }) => id === one.id) ? undefined : placeLabel(one, counted, labels, targetY, box)
    if (label) labels.push(label)
  }
  const steps: GoalPlot['steps'] = []
  const ends = [placed.at(-1), placed[0]].filter((one): one is PlacedPoint => one !== undefined)
  for (const { step, x: at } of [...ends, ...placed]) {
    if (!steps.some(other => other.step === step || Math.abs(other.x - at) < STEP_ROOM)) steps.push({ step, x: at })
  }
  return { points: placed, labels, lines: lines.map(value => ({ value, y: y(value) })), targetY, steps: steps.sort((a, b) => a.x - b.x) }
}

/** The point that a pointer is nearest to, by the time of the line. */
export function nearestPoint(points: readonly PlacedPoint[], x: number): number {
  return points.reduce((best, point, index) => (Math.abs(point.x - x) < Math.abs(points[best]!.x - x) ? index : best), 0)
}

// ─── What was tried ─────────────────────────────────────────────────────────

export type TriedEffect =
  /** "−2.0 min": how much the number changed. */
  | { kind: 'better' | 'worse'; by: string }
  | { kind: 'nothing' | 'changed_measure' | 'none' | /** A number of the company map means something else since then. */ 'unknown' }
  | { kind: 'guard'; guard: string }

export interface TriedRow {
  threadId: string
  title: string
  step: number
  pr?: { number: number; url: string }
  effect: TriedEffect
  takenBack: boolean
  /** The files that measure the goal and that it changed. */
  files: string[]
}

type Translate = (key: 'projectGoal.points', values: { count: number; change: string }) => string
/**
 * "−2.0 min": with its sign, and with one place where the values have places. From 95% to 60.4% are 34.6 points less, as the company map says it too: "34.6%" less of 95% would be another number.
 */
export function changeWords(before: number, after: number, unit: string, t: Translate): string {
  const by = after - before
  const hasPlaces = !Number.isInteger(before) || !Number.isInteger(after)
  const size = Math.abs(by)
  const number = hasPlaces && size < 1000 ? (size >= 0.05 ? size.toFixed(1) : shownNumber(size)) : shownNumber(size)
  const change = `${by < 0 ? '−' : '+'}${number}`
  return unit === '%' ? t('projectGoal.points', { count: Number(number.replaceAll(',', '')), change }) : `${change}${unit && ` ${unit}`}`
}

const effectOf = (one: GoalTry, unit: string, t: Translate): TriedEffect => {
  if (!one.verdict || one.before === undefined || one.after === undefined) return { kind: 'none' }
  if (one.verdict === 'guard') return { kind: 'guard', guard: one.guard ?? '' }
  if (one.verdict === 'better' || one.verdict === 'worse') return { kind: one.verdict, by: changeWords(one.before, one.after, unit, t) }
  return { kind: one.verdict }
}

/** The work of which it is known what became of it, the newest first. */
export function triedRows(file: GoalFile, t: Translate, steps: GoalSteps = stepsOf(file)): TriedRow[] {
  const { goal, tries } = file
  return tries.filter(one => !isOpenTry(one)).map(one => ({
    threadId: one.threadId, title: one.title, step: steps.of(one.round), ...(one.pr ? { pr: one.pr } : {}),
    effect: effectOf(one, goal.unit, t), takenBack: one.takenBack === true, files: one.files ?? [],
  })).reverse()
}

export function searchedRows(rows: readonly TriedRow[], words: string): TriedRow[] {
  const wanted = words.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter(({ title, pr }) => {
    const text = `${title} ${pr ? `#${pr.number}` : ''}`.toLocaleLowerCase()
    return wanted.every(word => text.includes(word))
  })
}

// ─── What is planned ────────────────────────────────────────────────────────

export type PlannedRow =
  /** It stands on a card in the chat and waits for a person. */
  | { kind: 'asks'; key: string; title: string; cardId: string }
  /** Its thread works on it, its pull request waits, or it is merged and the next round measures it. */
  | { kind: 'works' | 'waits' | 'merged'; key: string; title: string; threadId: string; pr?: { number: number; url: string } }

export function plannedRows({ goal, tries }: Pick<GoalFile, 'goal' | 'tries'>, chat: readonly ProjectChatEntry[]): PlannedRow[] {
  const open = tries.flatMap((one): PlannedRow[] => (isOpenTry(one) && one.state !== 'none' ? [{ kind: one.state, key: one.threadId, title: one.title, threadId: one.threadId, ...(one.pr ? { pr: one.pr } : {}) }] : []))
  const decisions = cardDecisions(chat)
  const asked = goal.state === 'over' ? [] : chat.flatMap((entry): PlannedRow[] => {
    if (entry.kind !== 'suggested_threads' || entry.goal?.id !== goal.id) return []
    const left = new Set(suggestionsStatus(entry, decisions.get(entry.id)).left)
    return entry.threads.filter(({ key }) => left.has(key)).map(({ key, title }) => ({ kind: 'asks', key: `${entry.id}/${key}`, title, cardId: entry.id }))
  })
  return [...open, ...asked]
}

// ─── Where it stands ────────────────────────────────────────────────────────

/** A number of the company map means something else than when the goal was set, and the last value does not count because of it (#2470). Their names. */
export function changedMeaning(file: GoalFile): string[] | null {
  const last = lastValue(file)
  return file.goal.state !== 'over' && last?.not?.why === 'changed_meaning' ? last.not.numbers ?? [] : null
}

/** The files that measure the goal were changed, and the last value does not count because of it. */
export function changedMeasure(file: GoalFile): string[] | null {
  const last = lastValue(file)
  return file.goal.state !== 'over' && last?.not?.why === 'changed_measure' ? last.not.files ?? [] : null
}

/** Why the last round measured nothing. */
export function lastProblem({ rounds }: Pick<GoalFile, 'rounds'>): string | null {
  const last = rounds.at(-1)
  return last?.state === 'failed' ? last.problem ?? '' : null
}

export const isUnderWay = ({ rounds }: Pick<GoalFile, 'rounds'>): boolean => rounds.some(({ doneAt }) => !doneAt)

/** How much better the last value that counts is than the first. */
export function sofar(goal: Pick<Goal, 'way' | 'unit'>, points: readonly GoalPoint[], t: Translate): { now: string; by?: string; isBetter: boolean } | null {
  const counted = points.filter(({ not }) => !not)
  const [first, last] = [counted[0], counted.at(-1)]
  if (!first || !last) return null
  return { now: last.shown, isBetter: betterBy(goal, first.value, last.value) > 0, ...(first.id !== last.id && first.value !== last.value ? { by: changeWords(first.value, last.value, goal.unit, t) } : {}) }
}
