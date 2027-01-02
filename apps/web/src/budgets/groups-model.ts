/**
 * Budgets of groups, the report and asking for more (CTL-2, docs/cloud/budgets.md), as Settings > Usage and plan and Account > Usage show them: words, forms
 * and what a refusal means. Without React.
 */
import {
  BUDGET_AMOUNT_MAX_USD,
  BUDGET_RAISE_USD,
  BUDGET_WARN_PERCENT,
  GROUP_BUDGET_LIMITS,
  type AskForMoreBody,
  type BudgetAsk,
  type BudgetAskToAnswer,
  type BudgetGroup,
  type BudgetPeriod,
  type BudgetReportBy,
  type BudgetReportLine,
  type BudgetShare,
  type BudgetWork,
  type CreateGroupBudgetBody,
  type GroupBudget,
  type OwnAsks,
  type SpendWork,
  type UpdateGroupBudgetBody,
} from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { dateTimeFormat, formatDay, formatMonth, formatNumber } from '../format'
import { settingsProblem, type SettingsProblem } from '../settings/settings-errors'
import { apart } from '../shell/display'
import { codeOf, detailsOf, detailString, reasonOf } from '../shell/errors'
import { amountFault, amountOf, amountText, budgetProblem, percentOf, WORK_KEYS, type BudgetProblem, type Say } from './model'

const HOW_KEYS: Readonly<Record<BudgetShare, Readonly<Record<BudgetPeriod, string>>>> = {
  shared: { day: 'web.budgets.groups.shared.day', week: 'web.budgets.groups.shared.week', month: 'web.budgets.groups.shared.month' },
  each: { day: 'web.budgets.groups.each.day', week: 'web.budgets.groups.each.week', month: 'web.budgets.groups.each.month' },
}
/** "Shared, 600 a month", "40 a day for each". */
export const howWords = (b: Pick<GroupBudget, 'share' | 'period' | 'amountUsd'>, locale: string, say: Say): string => say(HOW_KEYS[b.share][b.period], { amount: budgetAmount(b.amountUsd, locale) })

/** What the bar is measured against: what is shared, with what was given on top; or the value of each person, for all for whom it holds. */
export const wholeOf = (b: Pick<GroupBudget, 'share' | 'amountUsd' | 'raisedUsd' | 'holdsFor'>): number => (b.share === 'shared' ? b.amountUsd + b.raisedUsd : b.amountUsd * b.holdsFor)

export const workWords = (work: BudgetWork, say: Say): string => say(work === 'all' ? 'web.budgets.work.all' : WORK_KEYS[work])

/** "Mobile: everything", for a button and a dialog. */
export const groupBudgetWords = (b: Pick<GroupBudget, 'group' | 'work'>, say: Say): string => (b.work === 'all' ? apart(b.group.name) : say('web.budgets.forWork', { who: apart(b.group.name), work: workWords(b.work, say) }))

export interface GroupForm {
  group: BudgetGroup | null
  share: BudgetShare
  work: BudgetWork
  period: BudgetPeriod
  amount: string
  warn: string
  /** Null: whoever may manage budgets decides. */
  owner: { userId: string; name: string } | null
}
export type GroupField = 'group' | 'amount' | 'warn'

export const newGroupForm = (): GroupForm => ({ group: null, share: 'shared', work: 'all', period: 'month', amount: '', warn: String(BUDGET_WARN_PERCENT), owner: null })
export const groupFormOf = (b: GroupBudget): GroupForm => ({
  group: b.group,
  share: b.share,
  work: b.work,
  period: b.period,
  amount: amountText(b.amountUsd),
  warn: String(b.warnPercent),
  owner: b.owner ? { userId: b.owner.id, name: b.owner.name } : null,
})

type Problem = { key: string; values?: Record<string, string> }
/** What is wrong with an amount that somebody typed; `isMore`: nothing at all is not an amount either. */
export function amountProblem(typed: string, locale: string, isMore = false): Problem | null {
  const amount = amountOf(typed)
  if (amount === null || (isMore && amount === 0)) return typed.trim() === '' && !isMore ? { key: 'web.budgets.form.amountMissing' } : amountFault(typed, 'web.budgets.form.amountWrong')
  return amount > BUDGET_AMOUNT_MAX_USD ? { key: 'web.budgets.form.amountTooHigh', values: { max: budgetAmount(BUDGET_AMOUNT_MAX_USD, locale) } } : null
}
export function groupProblems(form: GroupForm, locale: string): Partial<Record<GroupField, Problem>> {
  const amount = amountProblem(form.amount, locale)
  const warn = percentOf(form.warn)
  return {
    ...(form.group ? {} : { group: { key: 'web.budgets.groups.form.groupMissing' } }),
    ...(amount ? { amount } : {}),
    ...(warn === null || warn < 1 || warn > 100 ? { warn: { key: 'web.budgets.form.warnWrong' } } : {}),
  }
}

/** The body for a form without problems. */
export const groupCreateBody = (form: GroupForm): CreateGroupBudgetBody => ({
  groupId: form.group!.id,
  share: form.share,
  work: form.work,
  period: form.period,
  amountUsd: amountOf(form.amount)!,
  warnPercent: percentOf(form.warn)!,
  ownerId: form.owner?.userId ?? null,
})
/** Only what differs from the budget as it was read; null: nothing does. */
export function groupUpdateBody(form: GroupForm, was: GroupBudget): UpdateGroupBudgetBody | null {
  const { period, amountUsd, warnPercent, ownerId } = groupCreateBody(form)
  const changes = {
    ...(period !== was.period ? { period } : {}),
    ...(amountUsd !== was.amountUsd ? { amountUsd } : {}),
    ...(warnPercent !== was.warnPercent ? { warnPercent } : {}),
    ...(ownerId !== (was.owner?.id ?? null) ? { ownerId: ownerId ?? null } : {}),
  }
  return Object.keys(changes).length > 0 ? { expectedVersion: was.version, ...changes } : null
}
/** After somebody else saved: their budget, with what this person changed on top. */
export function reloadedGroupForm(form: GroupForm, before: GroupBudget, now: GroupBudget): GroupForm {
  const [was, is] = [groupFormOf(before), groupFormOf(now)]
  return {
    ...is,
    period: form.period === was.period ? is.period : form.period,
    amount: form.amount === was.amount ? is.amount : form.amount,
    warn: form.warn === was.warn ? is.warn : form.warn,
    owner: form.owner?.userId === was.owner?.userId ? is.owner : form.owner,
  }
}
export function groupProblem(error: unknown): BudgetProblem {
  if (codeOf(error) === 'limit_reached') return { key: 'web.budgets.groups.form.full', values: { max: formatNumber(GROUP_BUDGET_LIMITS.perOrg) } }
  const problem = budgetProblem(error)
  if (problem.key === 'web.budgets.form.personGone') return problem
  if (problem.fields?.some((f) => f.endsWith('ownerId'))) return { key: 'web.budgets.form.personGone' }
  return problem.fields?.some((f) => f.endsWith('groupId')) ? { key: 'web.budgets.groups.form.groupGone' } : problem
}

/** A day as `2026-12-31` where the budgets are. */
export const dayIn = (at: number | string, timeZone: string): string => dateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
/** "until tonight", "until 4 January". */
export function untilWords(untilDay: string, timeZone: string, now: number, locale: string, say: Say): string {
  return untilDay === dayIn(now, timeZone) ? say('web.budgets.asks.until.tonight') : say('web.budgets.asks.until.day', { date: formatDay(untilDay, { locale }) })
}

const WHOSE_KEYS = { person: 'web.budgets.asks.whose.person', organization: 'web.budgets.asks.whose.organisation' } as const
/** Whose budget a request is about, as whoever decides reads it: "their own budget", "the budget of Mobile". */
export const whoseWords = (a: Pick<BudgetAsk, 'scope' | 'group'>, say: Say): string => (a.scope === 'group' ? say('web.budgets.asks.whose.group', { group: apart(a.group?.name ?? '') }) : say(WHOSE_KEYS[a.scope]))

/** The smaller amount that a button offers: half of it, without needless cents. */
export function lessOf(amountUsd: number): number | null {
  const half = amountUsd >= 2 ? Math.floor(amountUsd / 2) : Math.floor(amountUsd * 50) / 100
  return half >= 0.01 && half < amountUsd ? half : null
}

/** What became of a request: "Yes, 20", "10 of 20", "No", "Taken back", "Waits", "Nobody answered". */
export function outcomeWords(a: Pick<BudgetAsk, 'state' | 'grantedUsd' | 'amountUsd' | 'isOver'>, locale: string, say: Say): { words: string; tone: 'waits' | 'yes' | 'no' } {
  if (a.state === 'waiting') return a.isOver ? { words: say('web.budgets.asks.outcome.nobody'), tone: 'no' } : { words: say('web.budgets.asks.outcome.waits'), tone: 'waits' }
  if (a.state === 'granted') {
    const given = budgetAmount(a.grantedUsd ?? 0, locale)
    return { words: (a.grantedUsd ?? 0) < a.amountUsd ? say('web.budgets.asks.outcome.less', { given, asked: budgetAmount(a.amountUsd, locale) }) : say('web.budgets.asks.outcome.yes', { given }), tone: 'yes' }
  }
  return { words: say(a.state === 'refused' ? 'web.budgets.asks.outcome.no' : 'web.budgets.asks.outcome.back'), tone: 'no' }
}

export type AskProblem = SettingsProblem & { /** Somebody was first: what they said. */ answered?: BudgetAskToAnswer }
const REASONS: Readonly<Record<string, string>> = {
  no_such_budget: 'web.budgets.asks.problem.gone',
  asked_already: 'web.budgets.asks.problem.already',
  nobody_decides: 'web.budgets.asks.problem.nobody',
  answered_already: 'web.budgets.asks.problem.answered',
  over: 'web.budgets.asks.problem.over',
}
/** The words for a request, or an answer, that was refused. */
export function askProblem(error: unknown): AskProblem {
  if (codeOf(error) === 'conflict') {
    const key = REASONS[reasonOf(error) ?? '']
    const request = (detailsOf(error) as { request?: BudgetAskToAnswer } | undefined)?.request
    if (key) return { key, ...(request ? { answered: request } : {}) }
  }
  if (codeOf(error) === 'forbidden' && reasonOf(error) === 'own_request') return { key: 'web.budgets.asks.problem.own' }
  if (codeOf(error) === 'feature_disabled') return { key: 'web.budgets.switchedOff' }
  const problem = settingsProblem(error)
  return problem.gone ? { ...problem, key: 'web.budgets.asks.problem.gone' } : problem
}

export type OwnAskBudget = OwnAsks['budgets'][number]
export interface AskForm {
  amount: string
  until: string
  reason: string
}
export const newAskForm = (budget: Pick<OwnAskBudget, 'atOnceUsd'>, today: string): AskForm => ({ amount: amountText(budget.atOnceUsd ?? BUDGET_RAISE_USD), until: today, reason: '' })
export type AskField = 'amount' | 'until'
export function askProblems(form: AskForm, budget: Pick<OwnAskBudget, 'lastDay'>, today: string, locale: string): Partial<Record<AskField, Problem>> {
  const amount = amountProblem(form.amount, locale, true)
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(form.until) && form.until >= today && form.until <= budget.lastDay
  return { ...(amount ? { amount } : {}), ...(isDay ? {} : { until: { key: 'web.budgets.asks.form.untilWrong', values: { date: formatDay(budget.lastDay, { locale }) } } }) }
}
export const askBody = (form: AskForm, b: Pick<OwnAskBudget, 'scope' | 'group' | 'work' | 'period'>): AskForMoreBody => ({
  scope: b.scope,
  ...(b.scope === 'group' && b.group ? { groupId: b.group.id } : {}),
  work: b.work,
  period: b.period,
  amountUsd: amountOf(form.amount)!,
  untilDay: form.until,
  reason: form.reason.trim(),
})

const MINE_KEYS = {
  person: { day: 'web.budgets.asks.mine.person.day', week: 'web.budgets.asks.mine.person.week', month: 'web.budgets.asks.mine.person.month' },
  group: { day: 'web.budgets.asks.mine.group.day', week: 'web.budgets.asks.mine.group.week', month: 'web.budgets.asks.mine.group.month' },
  organization: { day: 'web.budgets.asks.mine.organisation.day', week: 'web.budgets.asks.mine.organisation.week', month: 'web.budgets.asks.mine.organisation.month' },
} as const
/** The budget that a person asks about, as they read it: "Your budget for today", "The budget of Mobile for this month: chats". */
export function askedWords(b: Pick<OwnAskBudget, 'scope' | 'group' | 'work' | 'period'>, say: Say): string {
  const words = say(MINE_KEYS[b.scope][b.period], b.group ? { group: apart(b.group.name) } : {})
  return b.work === 'all' ? words : say('web.budgets.forWork', { who: words, work: workWords(b.work, say) })
}

/** The one of these that a notice in a chat is about. A workspace of a release before the budgets of groups calls what a group shares the person's own. */
export function budgetOfEnd(own: Pick<OwnAsks, 'budgets'>, end: { scope: string; work: string; period: string }): OwnAskBudget | null {
  const same = own.budgets.filter((b) => b.work === end.work && b.period === end.period)
  const named = same.find((b) => b.scope === end.scope) ?? null
  if (end.scope !== 'person' || named?.state === 'ended') return named
  return same.find((b) => b.scope === 'group' && b.state === 'ended') ?? named
}

export const REPORT_KEYS: Readonly<Record<BudgetReportBy, string>> = {
  group: 'web.budgets.report.by.group',
  person: 'web.budgets.report.by.person',
  repository: 'web.budgets.report.by.repository',
  model: 'web.budgets.report.by.model',
  work: 'web.budgets.report.by.work',
}
const NONE_KEYS: Readonly<Record<BudgetReportBy, string>> = {
  group: 'web.budgets.report.none.group',
  person: 'web.budgets.report.none.person',
  repository: 'web.budgets.report.none.repository',
  model: 'web.budgets.report.none.model',
  work: 'web.budgets.report.none.other',
}
/** What a line of the report is called; `isTyped`: somebody typed it. */
export function lineName(line: Pick<BudgetReportLine, 'kind' | 'name' | 'isGone'>, by: BudgetReportBy, say: Say): { name: string; isTyped: boolean } {
  if (line.kind === 'not_reported') return { name: say('web.budgets.report.notReported'), isTyped: false }
  if (line.kind === 'running') return { name: say('web.budgets.report.running'), isTyped: false }
  if (line.kind === 'none') return { name: say(NONE_KEYS[by]), isTyped: false }
  if (by === 'work' && line.name && Object.hasOwn(WORK_KEYS, line.name)) return { name: say(WORK_KEYS[line.name as SpendWork]), isTyped: false }
  if (line.name) return { name: line.name, isTyped: true }
  return { name: say(by === 'person' ? 'web.budgets.report.gonePerson' : 'web.budgets.report.gone'), isTyped: false }
}

/** The months to choose from, the newest first: this one and those before it that the platform keeps. */
export function reportMonths(now: number, timeZone: string, locale: string, kept = 24): Array<{ month: string; name: string }> {
  const [year, month] = dayIn(now, timeZone).split('-').map(Number) as [number, number]
  return Array.from({ length: kept }, (_, i) => {
    const at = new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7)
    return { month: at, name: formatMonth(at, { locale }) }
  })
}

export const refusedId = (error: unknown): string | undefined => detailString(error, 'requestId') ?? undefined
