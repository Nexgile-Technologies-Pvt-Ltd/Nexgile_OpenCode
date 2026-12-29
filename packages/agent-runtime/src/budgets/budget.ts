/** What a budget is (ORG-2, #2054): for whom, for how long, how much, and what happens at its end. docs/agents/budgets.md is the page. */
import { IdSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { isAmount } from '../ledger/amount.ts'
import { momentOf, type Window, windowOf } from '../ledger/window.ts'
import type { BudgetAsked, BudgetSubjectKind, BudgetWhat } from '../store/index.ts'

export const BUDGET_FOR = ['area', 'package', 'other_packages', 'agent', 'person', 'access_key'] as const
/** `unit`: a unit of the organisation in Studio, or the organisation itself (ORG-3). No setting has it: it comes over the connection with Studio. */
export const BUDGET_FOR_ALL = ['unit', ...BUDGET_FOR] as const
export type BudgetFor = (typeof BUDGET_FOR_ALL)[number]
export const BUDGET_PER = ['day', 'week', 'month'] as const
export type BudgetPer = (typeof BUDGET_PER)[number]
export const BUDGET_END = ['warn', 'wait', 'refuse'] as const
export type BudgetEnd = (typeof BUDGET_END)[number]
export const BUDGET_WHAT = ['money', 'tokens', 'runs'] as const satisfies readonly BudgetWhat[]

const AMOUNT = 'write an amount as text, such as "20.00"'
const isMoney = (text: string): boolean => isAmount(text) && Number(text) > 0 && Number(text) < 1_000_000

export const budgetSchema = z
  .strictObject({
    for: z.enum(BUDGET_FOR),
    /** For a package, and for an agent of it. */
    package: IdSchema.optional(),
    agent: IdSchema.optional(),
    per: z.enum(BUDGET_PER),
    /** In US dollars, like the prices of the models. */
    money: z.string({ error: AMOUNT }).refine(isMoney, 'write an amount between 0.000001 and 999999.99, such as "20.00"').optional(),
    tokens: z.number().int().min(1).max(1_000_000_000_000).optional(),
    /** Cases that begin. The runs that a step of a run starts are not counted, but those with which another package calls this one. */
    runs: z.number().int().min(1).max(1_000_000_000).optional(),
    atEnd: z.enum(BUDGET_END),
  })
  .superRefine((budget, ctx) => {
    const given = BUDGET_WHAT.filter((what) => budget[what] !== undefined)
    if (given.length !== 1) ctx.addIssue({ code: 'custom', message: given.length === 0 ? 'says no limit: write one of "money", "tokens" and "runs"' : 'has one limit: write only one of "money", "tokens" and "runs", and a second budget for another one', path: given.length === 0 ? [] : [given[1]!] })
    const needs = { package: budget.for === 'package' || budget.for === 'agent', agent: budget.for === 'agent' }
    for (const name of ['package', 'agent'] as const) {
      if (needs[name] && budget[name] === undefined) ctx.addIssue({ code: 'custom', message: 'is missing', path: [name] })
      if (!needs[name] && budget[name] !== undefined) ctx.addIssue({ code: 'custom', message: `belongs only to a budget for ${name === 'package' ? 'a package or an agent' : 'an agent'}`, path: [name] })
    }
  })
export type Budget = z.output<typeof budgetSchema>
/** What a unit may use in a month, in this Runtime and in all others together. */
export interface UnitBudget extends Omit<Budget, 'for' | 'per'> {
  for: 'unit'
  /** Its name. Null: the whole organisation. */
  unit: string | null
  /** The packages whose runs count for it. Null: every run. */
  packages: readonly string[] | null
  per: 'month'
  /** What it has used outside of this area in a month such as `2026-12`, in US dollars. */
  elsewhere(month: string): number
}
/** Those of the settings alone. */
export type OwnBudgets = Readonly<Record<string, Budget>>
export type Budgets = Readonly<Record<string, Budget | UnitBudget>>
type AnyBudget = Budget | UnitBudget

/** The name of a budget in the settings. */
export const BUDGET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** What the names of the budgets that come from Studio begin with. No budget of the settings can have such a name. */
export const OF_STUDIO = 'studio:'

export const whatOf = (budget: AnyBudget): BudgetWhat => BUDGET_WHAT.find((what) => budget[what] !== undefined)!
export const limitOfBudget = (budget: AnyBudget): string => String(budget[whatOf(budget)])

const KIND_OF: Record<BudgetFor, BudgetSubjectKind> = { unit: 'area', area: 'area', package: 'package', other_packages: 'package', agent: 'agent', person: 'person', access_key: 'key' }
export const kindOf = (budget: AnyBudget): BudgetSubjectKind => (budget.for === 'unit' && budget.packages !== null ? 'package' : KIND_OF[budget.for])
/** One budget for each of them, and not one for all together. */
export const isForEach = ({ for: whom }: Pick<AnyBudget, 'for'>): boolean => whom === 'person' || whom === 'access_key'

/** What a run is to the budgets. */
export interface RunOfBudgets {
  package: string
  /** Every agent that it can ask, by its id. */
  agents: readonly string[]
  personId: string | null
  accessKey: string | null
}

/** Whose part of this budget a run would use, as in `budget_days`. Null: it is not about this run. */
export function subjectOf(budget: AnyBudget, budgets: Budgets, run: RunOfBudgets): string | null {
  switch (budget.for) {
    case 'unit':
      return budget.packages === null || budget.packages.includes(run.package) ? '' : null
    case 'area':
      return ''
    case 'package':
      return budget.package === run.package ? run.package : null
    case 'other_packages':
      return packagesOf(budgets, budget.per).includes(run.package) ? null : ''
    case 'agent':
      return budget.package === run.package && run.agents.includes(budget.agent!) ? `${run.package}/${budget.agent}` : null
    case 'person':
      return run.personId
    case 'access_key':
      return run.accessKey
  }
}

/**
 * Whether a call of another package has to ask this budget. That of the area, of a person and of a key holds the whole case already, and so does one
 * for packages that is about one of those that call (`callers`): what they may use at most has the call in it.
 */
export function isForCalled(budget: AnyBudget, budgets: Budgets, callers: readonly string[]): boolean {
  if (budget.for === 'agent') return true
  if (kindOf(budget) !== 'package') return false
  return !callers.some((name) => subjectOf(budget, budgets, { package: name, agents: [], personId: null, accessKey: null }) !== null)
}

/** The packages that have a budget of their own for this time. All others share the one for `other_packages`. */
export const packagesOf = (budgets: Budgets, per: BudgetPer): string[] =>
  [...new Set(Object.values(budgets).flatMap((one) => (one.for === 'package' && one.per === per ? [one.package!] : [])))].sort()

export interface BudgetWindow extends Window {
  start: Date
  end: Date
  from: string
  to: string
}

const DAY = 86_400_000

/** The day, the week or the month of the calendar in which `at` is, in the time zone of the area. A week begins on Monday. */
export function windowOfBudget(per: BudgetPer, at: Date, timeZone: string): BudgetWindow {
  const { key, start, end } = windowOf(per, at, timeZone, null)
  const from = key.slice(key.indexOf(':') + 1)
  const [year, month] = from.split('-').map(Number) as [number, number]
  const days = per === 'day' ? 1 : per === 'week' ? 7 : new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { key, start: start!, end: end!, from, to: new Date(Date.parse(from) + (days - 1) * DAY).toISOString().slice(0, 10) }
}

export function askedOf(id: string, budget: AnyBudget, budgets: Budgets, subject: string, window: BudgetWindow): BudgetAsked {
  return {
    id, kind: kindOf(budget), subject, what: whatOf(budget), from: window.from, to: window.to, window: window.key,
    ...(budget.for === 'other_packages' && { without: packagesOf(budgets, budget.per) }),
    ...(budget.for === 'unit' && budget.packages !== null && { those: budget.packages }),
  }
}

// --- In words ---------------------------------------------------------------------------------------------------------------------------------

/** Why a run waits or was refused. A page makes its own sentence of it, in the language of the person. */
export interface BudgetStop {
  budget: string
  for: BudgetFor
  package?: string
  agent?: string
  /** Of a unit in Studio: its name. Null: the whole organisation. */
  unit?: string | null
  /** For each person or each key: whose. */
  subject: string
  per: BudgetPer
  what: BudgetWhat
  /** With what was given on top for this window. */
  limit: string
  used: string
  /** What the runs at work may still use. */
  held: string
  /** Its next window begins. */
  until: string
  at: string
}

/** What everybody may know who starts something: not how much the budget holds, nor what others have used. */
export interface BudgetStopTold extends Pick<BudgetStop, 'for' | 'package' | 'agent' | 'unit' | 'per' | 'until'> {
  /** What is left is set aside for runs at work, so there may be something free long before `until`. */
  isHeld: boolean
  /** One sentence for the person. */
  message: string
}

/** The budget is not used up: what is left of it is set aside for runs at work, and comes back when they need less. */
export const isOnlyHeld = ({ limit, used }: Pick<BudgetStop, 'limit' | 'used'>): boolean => Number(used) < Number(limit)

const NOW: Record<BudgetPer, string> = { day: 'today', week: 'this week', month: 'this month' }

/** `The budget of the package "help-desk" for today` */
export function nameOfBudget({ for: whom, package: pkg, agent, unit, per }: Pick<BudgetStop, 'for' | 'package' | 'agent' | 'unit' | 'per'>, isTheirs = false): string {
  const whose: Record<BudgetFor, string> = {
    unit: unit ? `The budget of "${unit}" in Studio` : 'The budget of the organisation in Studio',
    area: 'The budget of this area', package: `The budget of the package "${pkg}"`, other_packages: 'The budget that all other packages share', agent: `The budget of the agent "${agent}" of the package "${pkg}"`,
    person: isTheirs ? 'Your budget' : 'The budget of this person', access_key: 'The budget of this access key',
  }
  return `${whose[whom]} for ${NOW[per]}`
}

export function amountOf(what: BudgetWhat, amount: string): string {
  if (what === 'money') return `${dollars(amount)} US dollars`
  return `${amount} ${what === 'runs' ? (amount === '1' ? 'run' : 'runs') : 'tokens'}`
}

/** Two digits behind the point, or as many as it has. */
export function dollars(amount: string): string {
  const [whole = '0', part = ''] = amount.split('.')
  return `${whole}.${part.padEnd(2, '0')}`
}

export function toldOf(stop: BudgetStop, words: { timeZone: string; does: 'waits' | 'refused'; isTheirs?: boolean }): BudgetStopTold {
  const { for: whom, package: pkg, agent, unit, per, until } = stop
  return { for: whom, ...(pkg !== undefined && { package: pkg }), ...(agent !== undefined && { agent }), ...(unit !== undefined && { unit }), per, until, isHeld: isOnlyHeld(stop), message: sentenceOf(stop, words) }
}

/** For the person or the program that wants to start something. */
export function sentenceOf(stop: BudgetStop, { timeZone, does, isTheirs = false }: { timeZone: string; does: 'waits' | 'refused'; isTheirs?: boolean }): string {
  const name = nameOfBudget(stop, isTheirs)
  const when = momentOf(new Date(stop.until), timeZone)
  const [ask, gives] = stop.for === 'unit' ? ['whoever manages it in Studio', 'somebody gives it more in Studio'] : ['an administrator', 'an administrator gives more']
  if (isOnlyHeld(stop)) {
    const state = `${name} has nothing free at the moment: the rest is set aside for runs that are at work.`
    return does === 'waits' ? `${state} This run waits and begins by itself.` : `${state} Try again when one of them is over, or ask ${ask} to give more.`
  }
  return does === 'waits' ? `${name} is used up. This run waits. It begins by itself on ${when}, or when ${gives}.` : `${name} is used up. New runs can begin on ${when}, or when ${gives}.`
}
