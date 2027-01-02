/**
 * The value of a number of the company map for somebody who reads a document of Specs (USE-5, docs/specs/terms.md#the-value-of-a-number). Only a press asks for it, the sources answer with the rights of
 * whoever pressed, and the answer lives in the page alone: nothing of it goes into the document, into a store or to somebody else.
 */
import type { CompanyMapNumberValue } from '@nexgile/platform-client'
import { type NumberTarget, type TargetPeriod, isReached, periodOfTarget } from '@nexgile/spec-model/number-targets'
import { activeLanguage, dateTimeFormat, formatDay, formatMonth, numberFormat } from '../../format'
import { codeOf, isHandledBySession, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'

export interface FullPeriod { per: TargetPeriod; from: string; to: string }
/** The last month that is over, by the clock of whoever asks: a month that still runs says less than it seems. The same for a year, a quarter, a week (from Monday on) and a day. */
export function lastFull(per: TargetPeriod, now: number): FullPeriod {
  const today = new Date(now)
  const [year, month, date] = [today.getFullYear(), today.getMonth(), today.getDate()]
  const [quarter, monday] = [month - (month % 3), date - ((today.getDay() + 6) % 7)]
  const [first, last] = {
    day: [new Date(year, month, date - 1), new Date(year, month, date - 1)], week: [new Date(year, month, monday - 7), new Date(year, month, monday - 1)], month: [new Date(year, month - 1, 1), new Date(year, month, 0)],
    quarter: [new Date(year, quarter - 3, 1), new Date(year, quarter, 0)], year: [new Date(year - 1, 0, 1), new Date(year, 0, 0)],
  }[per] as [Date, Date]
  const day = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
  return { per, from: day(first), to: day(last) }
}

export interface NumberToday { answer: CompanyMapNumberValue; /** Null: the number has no days, and the value is of everything that the sources hold. */ days: FullPeriod | null }
/** A number that has days is asked for the last full month, or for the last full year where the target is "above 1,000,000 EUR a year". */
export async function askNumber(api: SpecsClient, orgId: string, id: string, now: number, target: NumberTarget | null = null): Promise<NumberToday> {
  const { numbers } = await api.call('companyMapNumbers.list', { params: { orgId }, query: { id } })
  const offer = numbers.find((one) => one.id === id)
  const days = offer && offer.noDays === null ? lastFull((target && periodOfTarget(target)) ?? 'month', now) : null
  const answer = await api.call('companyMapNumbers.value', { params: { orgId, numberId: id }, query: days ? { from: days.from, to: days.to } : {} })
  return { answer, days }
}

/** `91.4 %`, `1,204,331.5 EUR`, with all the digits that the answer has. Null: nothing counted. */
export function amountWords({ value, number: { unit } }: Pick<CompanyMapNumberValue, 'value' | 'number'>, locale = activeLanguage()): string | null {
  if (value === null) return null
  const isPlain = /^-?\d+(?:\.\d+)?$/.test(value)
  const amount = isPlain ? numberFormat(locale, { maximumFractionDigits: 4 }).format(value as `${number}`) : value
  return unit === null ? amount : `${amount}\u00a0${unit}`
}
/** "December 2026", "2026", "October – December 2026", "Dec 21 – 27, 2026". */
export function daysWords({ per, from, to }: FullPeriod, locale = activeLanguage()): string {
  if (per === 'day') return formatDay(from, { locale })
  if (per === 'month') return formatMonth(from.slice(0, 7), { locale })
  const as: Intl.DateTimeFormatOptions = per === 'year' ? { year: 'numeric' } : per === 'quarter' ? { month: 'long', year: 'numeric' } : { dateStyle: 'medium' }
  return dateTimeFormat(locale, { ...as, timeZone: 'UTC' }).formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`))
}

export interface ValueProblem { key: string; values?: Record<string, string | number>; /** Asking again can help. */ again?: boolean; silent?: boolean }
const REASONS: Readonly<Record<string, ValueProblem>> = {
  closed: { key: 'specs.terms.map.value.closed' },
  limit: { key: 'specs.terms.map.value.limit' },
  away: { key: 'specs.terms.map.value.away', again: true },
  changed: { key: 'specs.terms.map.value.changed', again: true },
}
/** Why there is no value. */
export function valueProblem(error: unknown): ValueProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason]!
  if (code === 'feature_disabled') return { key: 'web.flags.disabled' }
  if (code === 'forbidden' || status === 403) return { key: 'specs.terms.map.value.notAllowed' }
  if (code === 'not_found' || status === 404) return { key: 'specs.terms.map.value.gone' }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) }, again: true }
  return { key: 'specs.terms.map.value.away', again: true }
}

/** Whether the value is what a sentence wants of the number. Null: nobody can say, also where the sentence says "a year" and the number has no days. */
export const reached = (target: NumberTarget, { answer: { value, number: { unit } }, days }: NumberToday): boolean | null => {
  const per = periodOfTarget(target)
  return per === null || per === days?.per ? isReached(target, value, unit) : null
}
