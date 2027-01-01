/**
 * SWI-1: what the cards say that offer an automation at the moment when it would have helped (docs/specs/automations.md, "Offered at the
 * right moment"). Pure, for the tests.
 */
import type { AutomationMonthCost, AutomationOffer, AutomationOfferId, AutomationOfferOutcome, AutomationLine } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../format'
import { codeOf } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { runIsGoing, runReasonWords, type Words } from './model'
import { dollars, lineProblem } from './overview-model'

type Say = (key: string, values?: Record<string, string | number>) => string

export const OFFER_KEYS: Readonly<Record<AutomationOfferId, { name: string; what: string }>> = {
  compare: { name: 'specs.automations.lines.compare.name', what: 'specs.automations.offers.compare.what' },
  design: { name: 'specs.automations.lines.design.name', what: 'specs.automations.offers.design.what' },
  sort: { name: 'specs.automations.lines.sort.name', what: 'specs.automations.offers.sort.what' },
}

/** How many there are, as the heading above them. */
export const TITLE_KEYS = ['specs.automations.offers.one', 'specs.automations.offers.two', 'specs.automations.offers.three'] as const
export const titleKey = (count: number): string => TITLE_KEYS[Math.min(Math.max(count, 1), TITLE_KEYS.length) - 1]!

/** A sum that nobody can know to the cent: cents below a dollar, ten cents below ten dollars, whole dollars above. */
export function about(usd: number): string {
  if (usd < 1) return dollars(Math.max(0.01, Math.round(usd * 100) / 100))
  return dollars(usd < 10 ? Math.round(usd * 10) / 10 : Math.round(usd))
}

/** Why it is offered now, without the words "Offered now because". */
export function causeWords(cause: AutomationOffer['cause'], now: number, locale: string, t: Say): string {
  // in the middle of a sentence "now" is no word for what was: "code was merged now"
  const when = (at: string) => (Math.abs(now - Date.parse(at)) < 60_000 ? t('specs.automations.offers.because.momentAgo') : relativeTime(at, now, locale) ?? formatDateTime(at))
  switch (cause.kind) {
    case 'connected':
      return t('specs.automations.offers.because.connected')
    case 'merge':
      return t('specs.automations.offers.because.merge', { count: cause.documents, n: formatNumber(cause.documents), repository: cause.repository, when: when(cause.at) })
    case 'requirement':
      return t('specs.automations.offers.because.requirement', { title: cause.title, when: when(cause.at) })
    case 'feedback':
      return t('specs.automations.offers.because.feedback', { count: cause.count, n: formatNumber(cause.count) })
    case 'again':
      return t('specs.automations.offers.because.again', { when: when(cause.at) })
  }
}

/** What a month costs, or null while nothing says it (`withoutPrice`: the page has a sentence of its own for that). */
export function monthWords(cost: AutomationMonthCost, offer: AutomationOfferId, t: Say): string | null {
  if (cost.usd === null || cost.each === null) return null
  const month = cost.usd === 0 ? null : t('specs.automations.offers.cost.month', { cost: about(cost.usd) })
  const each = offer === 'sort' ? t('specs.automations.offers.cost.message', { cost: about(cost.each) }) : t('specs.automations.offers.cost.run', { cost: about(cost.each) })
  return month === null || offer === 'sort' ? (month === null ? each : t('specs.automations.offers.cost.both', { each, month })) : month
}

/** From what it is worked out, and the most it can be. */
export function basisWords(cost: AutomationMonthCost, t: Say): string {
  const most = dollars(cost.mostUsd)
  if (cost.usd === null) return t('specs.automations.offers.cost.most', { most })
  return t(cost.basis === 'pace' ? 'specs.automations.offers.cost.pace' : 'specs.automations.offers.cost.usual', { count: cost.runs, n: formatNumber(cost.runs), most })
}

/** What the press does at once: null when there is nothing to do yet. */
export function firstWords(offer: Pick<AutomationOffer, 'offer' | 'first'>, t: Say): string | null {
  const { runs, documents, usd } = offer.first
  if (runs + documents === 0) return null
  const what =
    offer.offer === 'sort' ? t('specs.automations.offers.first.sort', { count: runs, n: formatNumber(runs) })
    : offer.offer === 'design' ? t('specs.automations.offers.first.design')
    : documents === 0 ? t('specs.automations.offers.first.merge')
    : runs === 0 ? t('specs.automations.offers.first.check', { count: documents, n: formatNumber(documents) })
    : t('specs.automations.offers.first.mergeAndCheck', { count: documents, n: formatNumber(documents) })
  return usd === null ? t('specs.automations.offers.first.only', { what }) : t('specs.automations.offers.first.cost', { what, cost: about(usd) })
}

/** "Would have sorted 14 messages this month, about $0.14": beside a line that is off. */
export function wouldWords(line: Pick<AutomationLine, 'id' | 'month'>, t: Say): string | null {
  const would = line.month?.would
  if (!would || would.runs === 0) return null
  const values = { count: would.runs, n: formatNumber(would.runs) }
  const what =
    line.id === 'sort' ? t('specs.automations.offers.would.sort', values)
    : line.id === 'design' ? t('specs.automations.offers.would.design', values)
    : t('specs.automations.offers.would.compare', values)
  return would.usd === null || would.usd === 0 ? what : t('specs.automations.offers.would.cost', { what, cost: about(would.usd) })
}

/** "In a month: about $2", where a line is about to be switched on; null while nothing says it. */
export function lineMonthWords(line: Pick<AutomationLine, 'id' | 'month'>, t: Say): string | null {
  const month = line.month && monthWords(line.month.cost, line.id as AutomationOfferId, t)
  return month ? t('specs.automations.offers.would.month', { cost: month }) : null
}

export interface OutcomeWords {
  /** `failed`: it did not start, or ended badly; the automation is on all the same. */
  state: 'going' | 'waiting' | 'done' | 'failed' | 'nothing'
  text: string
  /** The one run to look at; null: several, or none. */
  runId: string | null
}

/** What became of the work that a press began. */
export function outcomeWords(o: AutomationOfferOutcome, t: Say): OutcomeWords {
  const runId = o.runs.length === 1 ? o.runs[0]!.runId : null
  if (o.runs.length === 0) return { state: 'nothing', text: t('specs.automations.offers.outcome.nothing'), runId }
  const bad = o.runs.filter((r) => r.status === 'failed' || r.status === 'skipped' || r.status === 'canceled')
  if (o.runs.some((r) => r.status === 'queued' || r.status === 'running')) return { state: 'going', text: t('specs.automations.offers.outcome.going'), runId }
  if (bad.length > 0) {
    const first = bad[0]!
    const why = runReasonWords({ ...first, webhookStatus: null, threadRef: { agentChatMessageId: '' } } as never)
    const values = { why: why ? t(why.key, why.values as Record<string, string | number>) : t('specs.automations.failing.noReason'), count: bad.length, of: formatNumber(o.runs.length) }
    return { state: 'failed', text: t(bad.length === o.runs.length ? 'specs.automations.offers.outcome.failed' : 'specs.automations.offers.outcome.someFailed', values), runId: first.runId }
  }
  if (o.runs.some((r) => r.status === 'waiting')) return { state: 'waiting', text: t('specs.automations.offers.outcome.waiting'), runId }
  return { state: 'done', text: t('specs.automations.offers.outcome.done'), runId }
}

/** Whether something of it still goes on, so that the page reads it again soon. */
export const isGoing = (outcomes: readonly AutomationOfferOutcome[]): boolean => outcomes.some((o) => o.runs.some((r) => runIsGoing(r) && r.status !== 'waiting'))

const ANSWERED_KEYS: Readonly<Record<string, string>> = {
  yes: 'specs.automations.offers.answered.yes',
  not_now: 'specs.automations.offers.answered.notNow',
  never: 'specs.automations.offers.answered.never',
}

/** Why a press did nothing: somebody was first, there is nothing to try it with, or what keeps the line from being switched on. */
export function offerProblem(error: unknown, t: Say): SpecsProblem | Words {
  const details = (error as { details?: { reason?: unknown; answer?: unknown; by?: unknown } } | null)?.details
  if (codeOf(error) === 'conflict' && details?.reason === 'offer_answered') {
    const name = typeof details.by === 'string' && details.by !== '' ? details.by : t('specs.automations.person.deleted')
    return { key: ANSWERED_KEYS[String(details.answer)] ?? 'specs.automations.offers.answered.other', values: { name } }
  }
  if (codeOf(error) === 'conflict' && details?.reason === 'nothing_to_try') return { key: 'specs.automations.offers.nothingToTry' }
  return lineProblem(error)
}
