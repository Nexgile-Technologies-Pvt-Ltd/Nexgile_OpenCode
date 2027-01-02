/**
 * Budgets in money (CTL-1, docs/cloud/budgets.md), as Settings > Usage and plan and Account > Usage show them: the words of a budget, the form
 * that makes and changes one, and what a refusal means. Without React.
 */
import {
  BUDGET_AMOUNT_MAX_USD,
  BUDGET_WARN_PERCENT,
  type Budget,
  type BudgetList,
  type BudgetPeriod,
  type BudgetScope,
  type BudgetState,
  type BudgetWork,
  type CreateBudgetBody,
  type SpendWork,
  type UpdateBudgetBody,
} from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { asTyped, bothWays, numberProblemWords, readTypedNumber } from '@nexgile/ui/typed-number'
import { activeLanguage, dateTimeFormat, numberFormat, typedNumber } from '../format'
import { settingsProblem, type SettingsProblem } from '../settings/settings-errors'
import { apart } from '../shell/display'
import { codeOf, detailString, reasonOf } from '../shell/errors'

export const BUDGETS_FLAG = 'cloud.person_budgets'

export type Say = (key: string, values?: Record<string, string | number>) => string

/** The kinds of work, each by its name as a title: "Chats", "Automations". */
export const WORK_KEYS: Readonly<Record<SpendWork, string>> = {
  chat: 'web.budgets.work.chat',
  thread: 'web.budgets.work.thread',
  automation: 'web.budgets.work.automation',
  cloud_run: 'web.budgets.work.cloudRun',
  review: 'web.budgets.work.review',
  scan: 'web.budgets.work.scan',
  specs: 'web.budgets.work.specs',
  studio: 'web.budgets.work.studio',
  transcription: 'web.budgets.work.transcription',
  talk: 'web.budgets.work.talk',
  typing: 'web.budgets.work.typing',
  other: 'web.budgets.work.other',
}

export const PERIOD_KEYS: Readonly<Record<BudgetPeriod, { name: string; amount: string }>> = {
  day: { name: 'web.budgets.period.day', amount: 'web.budgets.amount.day' },
  week: { name: 'web.budgets.period.week', amount: 'web.budgets.amount.week' },
  month: { name: 'web.budgets.period.month', amount: 'web.budgets.amount.month' },
}

/** US dollars without a sign, as the page writes them: "25", "19.40", "1,412"; "under 0.01" for less than a cent, so that a little use is not none. */
export function usd(amount: number, locale: string, say: Say): string {
  if (amount > 0 && amount < 0.005) return say('web.budgets.underACent', { cent: numberFormat(locale, { minimumFractionDigits: 2 }).format(0.01) })
  // cents say nothing beside a thousand
  return amount >= 1000 ? numberFormat(locale, { maximumFractionDigits: 0 }).format(amount) : budgetAmount(Math.round(amount * 100) / 100, locale)
}

/** What a budget is for: "Automations", "Each person: chats", "Everything of each person" is just "Each person". */
export function forWords(budget: Pick<Budget, 'scope' | 'work' | 'user'>, say: Say): string {
  const work = budget.work === 'all' ? null : say(WORK_KEYS[budget.work])
  if (budget.scope === 'organization') return work ?? say('web.budgets.organisation')
  const who = budget.scope === 'person' ? apart(budget.user?.name.trim() || say('web.budgets.somebody')) : say('web.budgets.eachPerson')
  return work ? say('web.budgets.forWork', { who, work }) : who
}

/** "25 a day"; "No limit" of an exception. */
export const amountWords = (budget: Pick<Budget, 'amountUsd' | 'period'>, locale: string, say: Say): string =>
  budget.amountUsd === null ? say('web.budgets.noLimit') : say(PERIOD_KEYS[budget.period].amount, { amount: budgetAmount(budget.amountUsd, locale) })

/** "new tomorrow at 0:00", "new on Friday, 1 January at 0:00", in the time zone of the budgets. */
export function renewWords(resetsAt: string, timeZone: string, locale: string, say: Say, now: number): string {
  const at = new Date(resetsAt)
  const day = (d: Date) => dateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  const time = dateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' }).format(at)
  // midnight of a day that a change of the clocks makes 25 hours long is tomorrow too
  if (day(new Date(at.getTime() - 60_000)) === day(new Date(now))) return say('web.budgets.renew.tomorrow', { time })
  return say('web.budgets.renew.on', { date: dateTimeFormat(locale, { timeZone, day: 'numeric', month: 'long' }).format(at), time })
}

/** How much of an amount is used, in whole percent, at most 100; an amount of nothing is used from the start. */
export const usedPercent = (usedUsd: number, amountUsd: number | null): number => (amountUsd === null ? 0 : amountUsd === 0 ? 100 : Math.min(100, Math.floor((usedUsd / amountUsd) * 100)))

export const STATE_TONES: Readonly<Record<BudgetState, { bar: string; chip: string; key: string | null }>> = {
  ok: { bar: 'bg-accent', chip: '', key: null },
  warned: { bar: 'bg-info', chip: 'bg-info/10 text-foreground', key: 'web.budgets.state.warned' },
  ended: { bar: 'bg-destructive', chip: 'bg-destructive/10 text-destructive', key: 'web.budgets.state.ended' },
}

/** The budget that the page shows first: that of the organisation for everything, for a month. */
export const monthOf = (list: Pick<BudgetList, 'budgets'>): Budget | null => list.budgets.find((b) => b.scope === 'organization' && b.work === 'all' && b.period === 'month') ?? null

/** The rows below it: first of each person, then the exceptions (which come page by page), then the kinds of work. */
export function budgetRows(list: Pick<BudgetList, 'budgets'>, exceptions: readonly Budget[]): Budget[] {
  const first = monthOf(list)
  const rest = list.budgets.filter((b) => b.id !== first?.id)
  return [...rest.filter((b) => b.scope === 'each_person'), ...exceptions, ...rest.filter((b) => b.scope === 'organization')]
}

export interface BudgetForm {
  scope: BudgetScope
  person: { userId: string; name: string } | null
  work: BudgetWork
  period: BudgetPeriod
  amount: string
  /** An exception without a limit. */
  isFree: boolean
  warn: string
}

export type BudgetField = 'person' | 'amount' | 'warn'
export type BudgetProblems = Partial<Record<BudgetField, { key: string; values?: Record<string, string> }>>

/** A new one: in a personal space it can only be for the space itself. */
export const newBudgetForm = (of: Partial<BudgetForm> = {}): BudgetForm => ({ scope: 'each_person', person: null, work: 'all', period: 'day', amount: '', isFree: false, warn: String(BUDGET_WARN_PERCENT), ...of })

export const formOf = (b: Budget): BudgetForm => ({
  scope: b.scope,
  person: b.user ? { userId: b.user.id, name: b.user.name } : null,
  work: b.work,
  period: b.period,
  amount: amountText(b.amountUsd),
  isFree: b.amountUsd === null,
  warn: String(b.warnPercent),
})

/** What somebody typed as an amount in dollars: "25", "0.50", "12,50". "1,400" is refused rather than read as one of the two that it can be. */
export function amountOf(typed: string): number | null {
  const read = readTypedNumber(typed)
  // at most cents
  return read.is === 'number' && !/^[.,]/.test(typed.trim()) && /^\d+(?:\.\d{1,2}0*)?$/.test(read.text) ? read.value : null
}
/** Why that is none. `key`: the sentence for what is no amount at all. */
export function amountFault(typed: string, key: string): { key: string; values?: Record<string, string> } {
  if (readTypedNumber(typed).is !== 'two_ways') return { key }
  // nobody means 1.234 dollars, so "1,234" is only said as 1234
  return numberProblemWords('two_ways', typed, { isWhole: amountOf(bothWays(typed).small) === null })
}
/** An amount as it stands in its field when the form opens: "12,5" where people write so. */
export const amountText = (usd: number | null): string => (usd === null ? '' : asTyped(usd, activeLanguage()))

export const percentOf = (typed: string): number | null => {
  const text = typedNumber(typed).replace(/\s*%$/, '')
  return /^\d{1,3}$/.test(text) ? Number(text) : null
}

export function budgetProblems(form: BudgetForm, locale: string): BudgetProblems {
  const problems: BudgetProblems = {}
  if (form.scope === 'person' && !form.person) problems.person = { key: 'web.budgets.form.personMissing' }
  if (!(form.scope === 'person' && form.isFree)) {
    const amount = amountOf(form.amount)
    if (amount === null) problems.amount = form.amount.trim() === '' ? { key: 'web.budgets.form.amountMissing' } : amountFault(form.amount, 'web.budgets.form.amountWrong')
    else if (amount > BUDGET_AMOUNT_MAX_USD) problems.amount = { key: 'web.budgets.form.amountTooHigh', values: { max: budgetAmount(BUDGET_AMOUNT_MAX_USD, locale) } }
  }
  const warn = percentOf(form.warn)
  if (warn === null || warn < 1 || warn > 100) problems.warn = { key: 'web.budgets.form.warnWrong' }
  return problems
}

const amountIn = (form: BudgetForm): number | null => (form.scope === 'person' && form.isFree ? null : amountOf(form.amount))

/** The body for a form without problems. */
export const createBody = (form: BudgetForm): CreateBudgetBody => ({
  scope: form.scope,
  ...(form.scope === 'person' && form.person ? { userId: form.person.userId } : {}),
  work: form.work,
  period: form.period,
  amountUsd: amountIn(form),
  warnPercent: percentOf(form.warn)!,
})

/** Only what differs from the budget as it was read; null: nothing does. */
export function updateBody(form: BudgetForm, was: Budget): UpdateBudgetBody | null {
  const amountUsd = amountIn(form)
  const warnPercent = percentOf(form.warn)!
  const changes = {
    ...(form.period !== was.period ? { period: form.period } : {}),
    ...(amountUsd !== was.amountUsd ? { amountUsd } : {}),
    ...(warnPercent !== was.warnPercent ? { warnPercent } : {}),
  }
  return Object.keys(changes).length > 0 ? { expectedVersion: was.version, ...changes } : null
}

/** After somebody else saved: their budget, with what this person changed on top. */
export function reloadedForm(form: BudgetForm, before: Budget, now: Budget): BudgetForm {
  const [was, is] = [formOf(before), formOf(now)]
  return {
    ...is,
    period: form.period === was.period ? is.period : form.period,
    ...(form.amount === was.amount && form.isFree === was.isFree ? {} : { amount: form.amount, isFree: form.isFree }),
    warn: form.warn === was.warn ? is.warn : form.warn,
  }
}

/** The budget that is there already for the same people, work and period. */
export const sameBudget = (form: BudgetForm, budgets: readonly Budget[]): Budget | undefined =>
  budgets.find((b) => b.scope === form.scope && b.work === form.work && b.period === form.period && (b.user?.id ?? null) === (form.scope === 'person' ? (form.person?.userId ?? null) : null))

export type BudgetProblem = SettingsProblem & { /** Somebody changed it meanwhile. */ isConflict?: boolean; /** There is one already. */ exists?: string }

/** The words for a refused change. */
export function budgetProblem(error: unknown): BudgetProblem {
  if (codeOf(error) === 'conflict') {
    if (reasonOf(error) === 'version_conflict') return { key: 'web.budgets.form.changedElsewhere', isConflict: true }
    if (reasonOf(error) === 'budget_exists') return { key: 'web.budgets.form.exists', exists: detailString(error, 'budgetId') ?? '' }
  }
  if (codeOf(error) === 'feature_disabled') return { key: 'web.budgets.switchedOff' }
  const problem = settingsProblem(error)
  if (problem.fields?.some((f) => f.endsWith('userId'))) return { key: 'web.budgets.form.personGone' }
  return problem.gone ? { ...problem, key: 'web.budgets.form.gone' } : problem
}
