/**
 * What a workstream came to since its last summary (AUT-8): the value of its goal, what was done, what waits for whom, and what it cost. Pure: no AI model
 * is asked, so a summary costs nothing, and it says nothing that the workspace did not tell. Null: nothing is new, and then nothing is said.
 */
import { shownNumber, withUnit } from '@nexgile/shared/threads/goals'
import type { WorkstreamNow, WorkstreamThreadNow } from '@nexgile/shared/threads/outside-workstream'
import { plain } from '@nexgile/agent-runtime/chat'
import type { Shows } from '../words.ts'

/** What the platform keeps of a thread of a workstream that lives in a channel. */
export interface SeenThread {
  title: string
  state: WorkstreamThreadNow['state']
  /** Since when it stands so. */
  since: string
  needs?: string
  pr?: { number: number; state: 'open' | 'draft' | 'merged' | 'closed' }
  mergedAt?: string
  /** The person. */
  worksFor?: string
  /** The beginning of its last report, and what it asks, as marks. */
  mark?: string
  asked?: string
}
export interface SeenCard {
  what: 'threads' | 'choice' | 'app'
  at: string
}
export interface SeenWork {
  threads: Record<string, SeenThread>
  /** Those on which it waits. */
  cards: Record<string, SeenCard>
}
/** With what the next summary is compared. `report`: there was one, with these words. */
export interface Compared {
  at: string
  spentUsd: number
  value?: { goalId: string; at: string; value: number }
  report?: { id: string; at: string; text: string }
}

export interface Summary {
  name: string
  goal: string | null
  /** Its sentence, as people read it: a text, no Markdown. */
  value: string | null
  merged: string[]
  finished: string[]
  failed: string[]
  /** `who` null: whoever may answer. */
  waits: Array<{ who: string | null; title: string }>
  /** Pull requests that wait for a review. */
  reviews: number
  /** The cost since then. */
  costUsd: number | null
  /** What the coordinator reported of the last round. */
  round: string | null
  isPaused: boolean
}

const DAY = 86_400_000
/** So many of each kind are named. */
const NAMED = 5
const SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const counted = (n: number): string => SMALL[n] ?? String(n)
const begins = (sentence: string): string => sentence.slice(0, 1).toUpperCase() + sentence.slice(1)
export const dateIn = (at: string | Date, timeZone: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone }).format(new Date(at))

/** "2.0 less than last week": with as many digits as the value itself. */
function changeWords(now: number, before: number, than: string): string {
  const digits = shownNumber(now).split('.')[1]?.length ?? 0
  const by = Math.abs(now - before)
  if (Number(by.toFixed(Math.max(digits, 2))) === 0) return `the same as ${than}`
  return `${by >= 1000 ? shownNumber(by) : by.toFixed(Number(by.toFixed(digits)) === 0 ? 2 : digits)} ${now < before ? 'less' : 'more'} than ${than}`
}
function thanWhen(at: string, now: Date, timeZone: string): string {
  const days = (now.getTime() - Date.parse(at)) / DAY
  return days > 0.5 && days < 1.5 ? 'yesterday' : days > 5.5 && days < 8.5 ? 'last week' : `on ${dateIn(at, timeZone)}`
}

export interface SummaryFacts {
  now: WorkstreamNow
  work: SeenWork
  last: Compared
  at: Date
  timeZone: string
  /** The names of people, by their ids. */
  names: ReadonlyMap<string, string>
}

export function summaryOf({ now, work, last, at, timeZone, names }: SummaryFacts): Summary | null {
  const isNew = (when: string | undefined): boolean => when !== undefined && Date.parse(when) > Date.parse(last.at)
  const threads = Object.values(work.threads).toSorted((a, b) => (a.since < b.since ? -1 : 1))
  const merged = threads.filter((one) => isNew(one.mergedAt))
  const ended = threads.filter((one) => isNew(one.since) && !merged.includes(one))
  const finished = ended.filter((one) => one.state === 'finished' || one.state === 'resolved')
  const failed = ended.filter((one) => one.state === 'failed')
  const waiting = threads.filter((one) => one.state === 'needs_you' || one.state === 'blocked')
  const reviews = threads.filter((one) => (one.state === 'finished' || one.state === 'resolved') && one.pr?.state === 'open')
  const cards = Object.values(work.cards)
  const goal = now.goal?.state === 'over' ? null : now.goal
  const value = goal?.values.at(-1)
  const isMeasured = value !== undefined && isNew(value.at)
  const round = goal?.report && isNew(goal.report.at) ? goal.report.text : null
  const news = [...merged, ...finished, ...failed].length > 0 || isMeasured || round !== null || waiting.some((one) => isNew(one.since)) || cards.some((one) => isNew(one.at))
  if (!news) return null
  const before = last.value && goal && last.value.goalId === goal.id ? last.value : null
  // the first summary of a goal compares with the first value that is known of it
  const first = before === null ? goal?.values[0] : undefined
  const shown = !value || !goal ? null
    : isMeasured && before && before.at !== value.at ? `${withUnit(value.value, goal.unit)}, ${changeWords(value.value, before.value, thanWhen(last.at, at, timeZone))}.`
    : isMeasured && first && first.at !== value.at ? `${withUnit(value.value, goal.unit)}, ${changeWords(value.value, first.value, dateIn(first.at, timeZone) === dateIn(at, timeZone) ? 'at first' : thanWhen(first.at, at, timeZone))}.`
    : isMeasured ? `${withUnit(value.value, goal.unit)}.` : `Last measured: ${withUnit(value.value, goal.unit)}.`
  return {
    name: now.name,
    goal: goal?.title ?? null,
    value: shown,
    merged: merged.map(({ title }) => title),
    finished: finished.map(({ title }) => title),
    failed: failed.map(({ title }) => title),
    waits: [...waiting.map(({ title, worksFor }) => ({ who: (worksFor && names.get(worksFor)) || null, title })), ...cards.map(({ what }) => ({ who: null, title: what === 'threads' ? 'Threads that it suggests' : what === 'choice' ? 'A question of its coordinator' : 'A question in the app' }))],
    reviews: reviews.length,
    costUsd: now.spentUsd > last.spentUsd ? now.spentUsd - last.spentUsd : null,
    round,
    isPaused: now.isPaused,
  }
}

/** "One waits for Eddie Editor, two wait for an answer." */
function waitsWords(waits: Summary['waits']): string {
  const by = new Map<string | null, number>()
  for (const { who } of waits) by.set(who, (by.get(who) ?? 0) + 1)
  const parts = [...by].toSorted(([a], [b]) => Number(a === null) - Number(b === null)).map(([who, n]) => `${counted(n)} ${n === 1 ? 'waits' : 'wait'} for ${who === null ? 'an answer' : plain(who)}`)
  return parts.length === 0 ? '' : `${begins(parts.join(', '))}.`
}
const listed = (label: string, titles: readonly string[]): string[] => [
  ...titles.slice(0, NAMED).map((title) => `• ${label}: ${plain(title)}`), ...(titles.length > NAMED ? [`• ${label}: ${counted(titles.length - NAMED)} more`] : []),
]

/** Its first paragraph alone says how it stands. `code`: whether the blocks of the agent's report may stand there. */
export function summaryText(s: Summary, shows: Pick<Shows, 'reports' | 'cost'>, asShown: (text: string) => string): string {
  const pulls = s.merged.length === 0 ? '' : `${begins(counted(s.merged.length))} pull ${s.merged.length === 1 ? 'request' : 'requests'} merged.`
  const others = s.finished.length === 0 ? '' : `${begins(counted(s.finished.length))} ${s.merged.length > 0 ? 'more ' : ''}${s.finished.length === 1 ? 'thread' : 'threads'} finished.`
  const broken = s.failed.length === 0 ? '' : `${begins(counted(s.failed.length))} failed.`
  const reviews = s.reviews === 0 ? '' : `${begins(counted(s.reviews))} pull ${s.reviews === 1 ? 'request waits' : 'requests wait'} for a review.`
  const cost = shows.cost && s.costUsd !== null ? `It cost ${s.costUsd < 0.01 ? 'less than 0.01' : s.costUsd.toFixed(2)} US dollars since then.` : ''
  const lead = [s.value && plain(s.value), pulls, others, broken, reviews, waitsWords(s.waits), s.isPaused && 'It is paused.', cost].filter(Boolean).join(' ')
  const list = [
    ...listed('Merged', s.merged), ...listed('Finished', s.finished), ...listed('Failed', s.failed),
    ...listed('Waits', s.waits.map(({ who, title }) => (who === null ? title : `${title} (${who})`))),
  ].join('\n')
  const round = s.round !== null && shows.reports ? asShown(s.round).split('\n').map((line) => `> ${line}`).join('\n') : ''
  return [lead, round, list].filter(Boolean).join('\n\n')
}

/** How it stands at this moment, in one or two sentences. */
export function standsWords({ now, work, names }: Pick<SummaryFacts, 'now' | 'work' | 'names'>): string {
  const threads = Object.values(work.threads)
  const works = threads.filter(({ state }) => state === 'working' || state === 'queued').length
  const waits = waitsWords(threads.filter(({ state }) => state === 'needs_you' || state === 'blocked').map(({ title, worksFor }) => ({ who: (worksFor && names.get(worksFor)) || null, title })))
  const goal = now.goal?.state === 'over' ? null : now.goal
  const value = goal?.values.at(-1)
  const target = goal && `${goal.way} ${withUnit(goal.target, goal.unit)}`
  return [
    now.isPaused && 'It is paused.',
    works > 0 && `${begins(counted(works))} ${works === 1 ? 'thread works' : 'threads work'}.`,
    waits,
    works === 0 && waits === '' && !now.isPaused && 'Nothing is under way.',
    // Most goals name their value in their title already ("under 10 minutes"): it is said once.
    goal && `Its goal: ${plain(goal.title)}${goal.title.includes(target!) ? '' : `, ${plain(target!)}`}${value ? `. Now it is at ${plain(withUnit(value.value, goal.unit))}` : ''}.`,
  ].filter(Boolean).join(' ')
}
