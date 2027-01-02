/** What is said when nothing is started because a budget in money is used up (CTL-1): whose it is, and when there is a new one. In the web app, and on the card of a question in the desktop app (USE-2). */
import { budgetAmount } from '@nexgile/shared/budgets'
import { inItsPlace } from './from-right'

const KEYS = {
  organization: { all: 'web.budgets.ended.organisation', one: 'web.budgets.ended.organisationWork' },
  person: { all: 'web.budgets.ended.person', one: 'web.budgets.ended.personWork' },
  group: { all: 'web.budgets.ended.group', one: 'web.budgets.ended.groupWork' },
} as const

export interface BudgetEnded { scope: keyof typeof KEYS; work: string; timeZone: string; resetsAt: string; amountUsd: number | null; group?: { name: string } | null }

export function budgetEndedWords(end: BudgetEnded, locale: string): { key: string; values: Record<string, string> } {
  const at = new Intl.DateTimeFormat(locale, { timeZone: end.timeZone, day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(end.resetsAt))
  return { key: KEYS[end.scope][end.work === 'all' ? 'all' : 'one'], values: { at, ...(end.amountUsd === null ? {} : { amount: budgetAmount(end.amountUsd, locale) }), ...(end.group ? { group: inItsPlace(end.group.name) } : {}) } }
}
