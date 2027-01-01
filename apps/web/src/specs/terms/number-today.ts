/**
 * The value of a number of the company map for somebody who reads a document of Specs (USE-5, docs/specs/terms.md#the-value-of-a-number). Only a press asks for it, the sources answer with the rights of
 * whoever pressed, and the answer lives in the page alone: nothing of it goes into the document, into a store or to somebody else.
 */
import type { CompanyMapNumberValue } from '@nexgile/platform-client'
import { type NumberTarget, isReached } from '@nexgile/spec-model/number-targets'
import { activeLanguage, formatMonth, numberFormat } from '../../format'
import { codeOf, isHandledBySession, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** The last month that is over, by the clock of whoever asks: a month that still runs says less than it seems. */
export function lastFullMonth(now: number): { month: string; from: string; to: string } {
  const today = new Date(now)
  const [first, last] = [new Date(today.getFullYear(), today.getMonth() - 1, 1), new Date(today.getFullYear(), today.getMonth(), 0)]
  const day = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return { month: day(first).slice(0, 7), from: day(first), to: day(last) }
}

export interface NumberToday { answer: CompanyMapNumberValue; /** `2026-12`. Null: the number has no days, and the value is of everything that the sources hold. */ month: string | null }
/** A number that has days is asked for the last full month. */
export async function askNumber(api: SpecsClient, orgId: string, id: string, now: number): Promise<NumberToday> {
  const { numbers } = await api.call('companyMapNumbers.list', { params: { orgId }, query: { search: id, limit: 50 } })
  const offer = numbers.find((one) => one.id === id)
  const days = offer && offer.noDays === null ? lastFullMonth(now) : null
  const answer = await api.call('companyMapNumbers.value', { params: { orgId, numberId: id }, query: days ? { from: days.from, to: days.to } : {} })
  return { answer, month: days?.month ?? null }
}

/** `91.4 %`, `1,204,331.5 EUR`, with all the digits that the answer has. Null: nothing counted. */
export function amountWords({ value, number: { unit } }: Pick<CompanyMapNumberValue, 'value' | 'number'>, locale = activeLanguage()): string | null {
  if (value === null) return null
  const isPlain = /^-?\d+(?:\.\d+)?$/.test(value)
  const amount = isPlain ? numberFormat(locale, { maximumFractionDigits: 4 }).format(value as `${number}`) : value
  return unit === null ? amount : `${amount}\u00a0${unit}`
}
export const monthWords = (month: string): string => formatMonth(month)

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

/** Whether the value is what a sentence wants of the number. Null: nobody can say. */
export const reached = (target: NumberTarget, { value, number: { unit } }: CompanyMapNumberValue): boolean | null => isReached(target, value, unit)
