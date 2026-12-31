/** PAS-2: what the page of the work that is already done says and asks, apart from React. */
import type { TFunction } from 'i18next'
import { PAST_WORK_LIMITS, type CorrectPastWorkBody, type ListPastWorkItemsQuery, type PastWork, type PastWorkCertainty, type PastWorkItem, type PastWorkLeftOut, type PastWorkPause, type PastWorkSource, type PastWorkState, type PastWorkYears } from '@nexgile/platform-client'
import { browserTimeZone, dateTimeFormat, formatList, formatNumber } from '../../../format'
import { codeOf, detailsOf, reasonOf } from '../../../shell/errors'
import { agentProblem } from '../../agent/model'
import { usd } from '../../recovery/model'
import { specsProblem, type SpecsProblem } from '../../specs-errors'

export type Reading = NonNullable<PastWork['reading']>
export interface Words {
  key: string
  values?: Record<string, unknown>
}
export interface PastProblem extends SpecsProblem {
  /** What the page shows is not what is there any more: it reads it again. */
  stale?: true
}

/** The page asks again while the history is read, and does not wait for the project's events alone: they tell of its beginning and its end. */
export const AT_WORK_MS = 4_000
const AT_WORK: ReadonlySet<PastWorkState> = new Set(['collecting', 'reading', 'phases'])
export const isAtWork = (reading: Pick<Reading, 'state'> | null): boolean => reading !== null && AT_WORK.has(reading.state)

/** Nothing was read yet, there is a history to read, and this person may have it read. */
export const mayStartFirst = (past: Pick<PastWork, 'reading' | 'repositories' | 'allowed'>): boolean => past.reading === null && past.repositories.length > 0 && past.allowed.includes('start')

/** Items that are not work items yet: "Take over 96 items". */
export const toTakeOver = ({ items }: Pick<PastWork, 'items'>): number => items.all - items.takenOver

// ---- what is shown ----

/** Beside the phases: only the items of one kind, because these are the ones to look at first. */
export const PAST_SHOWS = ['', 'pull_request', 'commits', 'ticket', 'no_feature', 'taken_out'] as const
export type PastShow = (typeof PAST_SHOWS)[number]
export const SHOW_KEYS: Readonly<Record<Exclude<PastShow, ''>, string>> = {
  pull_request: 'specs.pastWork.show.pullRequest',
  commits: 'specs.pastWork.show.commits',
  ticket: 'specs.pastWork.show.ticket',
  no_feature: 'specs.pastWork.show.noFeature',
  taken_out: 'specs.pastWork.show.takenOut',
}
export function countOf(show: Exclude<PastShow, ''>, { items }: Pick<PastWork, 'items'>): number {
  if (show === 'no_feature') return items.withoutFeature
  return show === 'taken_out' ? items.takenOut : items[show]
}
export function queryOf(show: Exclude<PastShow, ''>): ListPastWorkItemsQuery {
  if (show === 'no_feature') return { feature: 'none' }
  return show === 'taken_out' ? { state: 'taken_out' } : { certainty: show }
}
export const CERTAINTY_KEYS: Readonly<Record<PastWorkCertainty, string>> = { pull_request: 'specs.pastWork.sure.pullRequest', commits: 'specs.pastWork.sure.commits', ticket: 'specs.pastWork.sure.ticket' }

export const LEFT_OUT_KEYS: Readonly<Record<PastWorkLeftOut, string>> = {
  versions: 'specs.pastWork.leftOut.versions',
  formatting: 'specs.pastWork.leftOut.formatting',
  typo: 'specs.pastWork.leftOut.typo',
  upkeep: 'specs.pastWork.leftOut.upkeep',
  joins: 'specs.pastWork.leftOut.joins',
  taken_back: 'specs.pastWork.leftOut.takenBack',
  says_nothing: 'specs.pastWork.leftOut.saysNothing',
  empty: 'specs.pastWork.leftOut.empty',
  hidden: 'specs.pastWork.leftOut.hidden',
}

/** The sheets of the page: one item with all that it was written from, and the work that is not told. */
export const ITEM_SHEET = 'past-item'
export const LEFT_OUT_SHEET = 'past-left-out'

const SOURCE_KEYS: Readonly<Record<PastWorkSource['kind'], string>> = { pull_request: 'specs.pastWork.source.pullRequests', commit: 'specs.pastWork.source.commits', ticket: 'specs.pastWork.source.tickets' }

/** "pull request 118", "commits a1f09c2 and b22c0d1", "ticket SHP-77 and 3 more": the best one of an item, or both of two. */
export function sourceWords(item: Pick<PastWorkItem, 'sources' | 'sourcesTotal'>, t: TFunction, locale: string): string {
  const [first] = item.sources
  if (!first) return ''
  const names = (item.sourcesTotal === 2 ? item.sources.filter((s) => s.kind === first.kind) : [first]).map((s) => s.name.replace(/^[#!]/, ''))
  const more = item.sourcesTotal - names.length
  const said = t(SOURCE_KEYS[first.kind], { count: names.length, names: formatList(names, { locale }) })
  return more > 0 ? t('specs.pastWork.source.more', { sources: said, count: more, number: formatNumber(more, { locale }) }) : said
}

/** The same in a column of a list: "pull request 118 +2". What is read out says it in words. */
export function sourceBrief(item: Pick<PastWorkItem, 'sources' | 'sourcesTotal'>, t: TFunction, locale: string): string {
  const [first] = item.sources
  if (!first) return ''
  const said = t(SOURCE_KEYS[first.kind], { count: 1, names: first.name.replace(/^[#!]/, '') })
  const more = item.sourcesTotal - 1
  return more > 0 ? t('specs.pastWork.source.plus', { source: said, number: formatNumber(more, { locale }) }) : said
}

/** The months of something, for the person who looks: "Feb – Jun 2023", or one month. */
export function monthsOf({ from, to }: { from: string; to: string }, locale: string, timeZone = browserTimeZone() ?? 'UTC'): string {
  const format = dateTimeFormat(locale, { year: 'numeric', month: 'short', timeZone })
  return format.formatRange(new Date(from), new Date(to))
}

/** The features of each year from the first to the last, with the years between them that brought none. */
export function everyYear(years: PastWorkYears['years']): PastWorkYears['years'] {
  const [first, last] = [years[0], years.at(-1)]
  if (!first || !last) return []
  const of = new Map(years.map((y) => [y.year, y.features]))
  // a commit can say that it is from 1970: such a gap is no chart
  if (last.year - first.year >= PAST_WORK_LIMITS.years) return years
  return Array.from({ length: last.year - first.year + 1 }, (_, n) => ({ year: first.year + n, features: of.get(first.year + n) ?? 0 }))
}

/** How far the reading is, or why it stands still. */
export function stateWords(past: Pick<PastWork, 'reading' | 'works' | 'repositories'>, locale: string): Words {
  const { reading, works, repositories } = past
  const n = (value: number) => formatNumber(value, { locale })
  switch (reading?.state) {
    case undefined:
      return { key: 'specs.pastWork.state.never' }
    case 'collecting':
      return { key: 'specs.pastWork.state.collecting', values: { count: repositories.length, works: n(works.all) } }
    case 'reading':
      return { key: 'specs.pastWork.state.reading', values: { read: n(works.all - works.waiting), all: n(works.all) } }
    case 'phases':
      return { key: 'specs.pastWork.state.phases' }
    case 'paused':
      return { key: PAUSE_KEYS[reading.pause ?? 'failures'], values: { budget: usd(reading.budgetUsd) } }
    case 'stopped':
      return { key: 'specs.pastWork.state.stopped' }
    case 'done':
      return { key: works.waiting > 0 ? 'specs.pastWork.state.doneWaiting' : 'specs.pastWork.state.done', values: { count: works.waiting, number: n(works.waiting) } }
  }
}
export const PAUSE_KEYS: Readonly<Record<PastWorkPause, string>> = {
  budget: 'specs.pastWork.pause.budget',
  daily_limit: 'specs.pastWork.pause.dailyLimit',
  failures: 'specs.pastWork.pause.failures',
  agent_unavailable: 'specs.pastWork.pause.agentUnavailable',
}

/** What the reading may cost, as the field offers it: what was allowed, and more than that when it is spent. */
export function budgetOffered(reading: Pick<Reading, 'budgetUsd' | 'spentUsd' | 'estimate'> | null): number {
  if (!reading) return PAST_WORK_LIMITS.budgetUsd
  const needed = reading.spentUsd + (reading.estimate?.highUsd ?? 0)
  return Math.min(PAST_WORK_LIMITS.budgetMaxUsd, Math.max(reading.budgetUsd, Math.ceil(needed)))
}

// ---- corrections ----

/** Another state of one that somebody saw: the server refuses what it does not have any more. */
export const seenOf = ({ id, version }: { id: string; version: number }) => ({ id, version })
export type Correction = CorrectPastWorkBody

/** What people may still correct: what is a work item is changed there. */
export const mayCorrect = (item: Pick<PastWorkItem, 'workItem' | 'takenOut'>): boolean => item.workItem === null && !item.takenOut

const NAMES_IN_REFUSAL = 3
export function pastWorkProblem(error: unknown, locale = 'en'): PastProblem {
  const reason = reasonOf(error)
  if (reason === 'changed') {
    const said = detailsOf(error).names
    const names = Array.isArray(said) ? said.filter((n): n is string => typeof n === 'string') : []
    if (names.length === 0) return { key: 'specs.pastWork.refused.changed', stale: true }
    return { key: 'specs.pastWork.refused.changedNames', values: { count: names.length, names: formatList(names.slice(0, NAMES_IN_REFUSAL), { locale }) }, stale: true }
  }
  if (reason === 'taken_over') return { key: 'specs.pastWork.refused.takenOver', stale: true }
  if (reason === 'name_taken') return { key: 'specs.pastWork.refused.nameTaken', field: 'name' }
  if (reason === 'no_repository') return { key: 'specs.pastWork.refused.noRepository' }
  if (reason === 'reading_state') return { key: 'specs.pastWork.refused.readingState', stale: true }
  const code = codeOf(error)
  if (code === 'agent_not_ready') return agentProblem(error)
  if (code === 'not_found') return { key: 'specs.pastWork.refused.gone', stale: true }
  return specsProblem(error)
}
