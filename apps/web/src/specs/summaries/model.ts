/**
 * The one-page summary for people who decide (PGE-7, docs/specs/one-page-summary.md) in the web app, without React: what the agent is asked
 * for, what the bar of the page says, and the sentences of a refusal.
 *
 * A request names a folder by its number and a spec by its short name: two can have the same title. It is the person's own message, so it
 * says nothing out of a page but titles.
 */
import type { OnePageSource, OnePageSummary } from '@nexgile/platform-client'
import { formatDate, relativeTimeFormat } from '../../format'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { requestTitle } from '../tests/draft-with-agent'

export const SUMMARIES_FLAG = 'specs.one_page_summaries'
/** The built-in skill (`SUMMARY_SKILL` of `@nexgile/spec-model`, by its name in the catalogue). */
export const SUMMARY_SOURCE = 'builtin/executive-summary'

/** The entry of the menu that brings the page up to date; its alert presses it. */
export const UPDATE_ENTRY = 'one-page-update'

export type T = (key: string, values?: Record<string, unknown>) => string

/** What a summary is to be about. */
export type SummaryOf = { kind: 'product' } | { kind: 'folder'; id: string; title: string } | { kind: 'spec'; id: string; slug: string; title: string }

export function makeRequest(of: SummaryOf, t: T): string {
  if (of.kind === 'product') return t('specs.summary.ask.product')
  return of.kind === 'folder' ? t('specs.summary.ask.folder', { title: requestTitle(of.title), id: of.id }) : t('specs.summary.ask.spec', { title: requestTitle(of.title), slug: of.slug })
}

/** What a new chat beside a summary offers. Literal keys, so that the i18n checks find them. */
export const SUMMARY_STARTERS = [
  { id: 'shorter', title: 'specs.summary.starters.shorter.title', detail: 'specs.summary.starters.shorter.detail', request: 'specs.summary.starters.shorter.request' },
  { id: 'board', title: 'specs.summary.starters.board.title', detail: 'specs.summary.starters.board.detail', request: 'specs.summary.starters.board.request' },
  { id: 'update', title: 'specs.summary.update', detail: 'specs.summary.starters.update.detail', request: 'specs.summary.ask.update' },
] as const

// ---- what its bar says ----

/** Farther back than this it is a date. */
const DAYS_IN_WORDS = 30
const dayOf = (at: number): number => {
  const day = new Date(at)
  return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())
}

/** "today", "yesterday", "5 days ago", then the date: when a page was compared is a matter of days. */
export function dayWords(at: string, now: number, locale: string): string {
  const days = Math.round((dayOf(now) - dayOf(Date.parse(at))) / 86_400_000)
  return days > DAYS_IN_WORDS ? formatDate(at, { locale }) : relativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.max(0, days), 'day')
}

/** The sources that are other ones than the summary was made from, or gone. */
export const changedSources = (summary: Pick<OnePageSummary, 'sources'>): OnePageSource[] => summary.sources.filter(({ state }) => state !== 'same')

/** Whether the sources are as another answer showed them: only the text is another one, and that is open in front of the person. */
export const areSourcesAsShown = (now: Pick<OnePageSummary, 'sources' | 'hidden'>, shown: Pick<OnePageSummary, 'sources' | 'hidden'>): boolean => {
  const read = ({ sources, hidden }: Pick<OnePageSummary, 'sources' | 'hidden'>) => JSON.stringify([hidden, ...sources.map(({ kind, id, state }) => `${kind} ${id} ${state}`).sort()])
  return read(now) === read(shown)
}

// ---- a refusal ----

export const CHANGED_MEANWHILE: SpecsProblem = { key: 'specs.summary.errors.changed' }

export function summaryProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'stale') return CHANGED_MEANWHILE
  if (code === 'feature_disabled') return { key: 'specs.summary.errors.off' }
  if (code === 'forbidden') return { key: 'specs.summary.errors.forbidden' }
  return specsProblem(error)
}
