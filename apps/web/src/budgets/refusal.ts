/** What a page says when the platform starts nothing because a budget in money is used up (402 `quota_exceeded` with `limitKey: 'budget'`, CTL-1): whose it is, and when there is a new one. */
import { budgetEndOf } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { activeLanguage, dateTimeFormat } from '../format'
import { apart } from '../shell/display'
import { codeOf, detailsOf, statusOf } from '../shell/errors'

const KEYS = {
  organization: { all: 'web.budgets.ended.organisation', one: 'web.budgets.ended.organisationWork' },
  person: { all: 'web.budgets.ended.person', one: 'web.budgets.ended.personWork' },
  group: { all: 'web.budgets.ended.group', one: 'web.budgets.ended.groupWork' },
} as const

type Words = { key: string; values: Record<string, string> }

/** Null for every other refusal. */
export const budgetWords = (error: unknown): Words | null => (codeOf(error) !== 'quota_exceeded' && statusOf(error) !== 402 ? null : budgetEndWords(detailsOf(error)))

/** The same for the end of a budget in the middle of an answer. Null: it says nothing of one. */
export function budgetEndWords(details: unknown): Words | null {
  const end = budgetEndOf(details)
  if (!end) return null
  const locale = activeLanguage()
  const at = dateTimeFormat(locale, { timeZone: end.timeZone, day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(end.resetsAt))
  return { key: KEYS[end.scope][end.work === 'all' ? 'all' : 'one'], values: { at, ...(end.amountUsd === null ? {} : { amount: budgetAmount(end.amountUsd, locale) }), ...(end.group ? { group: apart(end.group.name) } : {}) } }
}
