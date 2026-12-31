/** What a budget is (ORG-2, #2054, BLD-10, #2209): for whom, for how long, how much, and what happens at its end. docs/agents/budgets.md is the page. */
import { IdSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { tellSchema } from '../alerts/rule.ts'
import { isAmount } from '../ledger/amount.ts'
import { dayOf, momentOf, type Window, windowOf } from '../ledger/window.ts'
import { type BudgetAsked, type BudgetSubjectKind, type BudgetWhat, publicIdOf } from '../store/index.ts'

export const BUDGET_FOR = ['area', 'package', 'other_packages', 'agent', 'person', 'access_key'] as const
/** `unit`: a unit of the organisation in Studio, or the organisation itself (ORG-3). No setting has it: it comes over the connection with Studio. */
export const BUDGET_FOR_ALL = ['unit', ...BUDGET_FOR] as const
export type BudgetFor = (typeof BUDGET_FOR_ALL)[number]
/** Of the calendar, in the time zone of the area. The others roll: what was used leaves them bit by bit, each use when it is as old as the window is long. */
export const BUDGET_PER = ['hour', 'day', 'week', 'month', 'any_60_minutes', 'any_24_hours', 'any_7_days'] as const
export type BudgetPer = (typeof BUDGET_PER)[number]
/** `slow`: one at a time. */
export const BUDGET_END = ['warn', 'slow', 'wait', 'refuse'] as const
export type BudgetEnd = (typeof BUDGET_END)[number]
/** When it is asked: only before a run begins, or before each call of a model too. */
export const BUDGET_ASKS = ['starts', 'calls'] as const
export type BudgetAsks = (typeof BUDGET_ASKS)[number]
export const BUDGET_WHAT = ['money', 'tokens', 'runs'] as const satisfies readonly BudgetWhat[]

/** Of the sentence for whoever is held back. */
export const MOST_SAID = 200
const MOST_OF_ID = 100
const AMOUNT = 'write an amount as text, such as "20.00"'
const isZero = (amount: string | number): boolean => amount !== '' && Number(amount) === 0
const isMoney = (text: string): boolean => isAmount(text) && Number(text) < 1_000_000

export const budgetSchema = z
  .strictObject({
    for: z.enum(BUDGET_FOR),
    /** For a package, and for an agent of it. */
    package: IdSchema.optional(),
    agent: IdSchema.optional(),
    /** Of a budget for one person, or for one access key: whose, by its id. Left out: everybody has one of their own, all of the same size. */
    person: z.string().trim().min(1).max(MOST_OF_ID).optional(),
    key: z.string().trim().min(1).max(MOST_OF_ID).optional(),
    per: z.enum(BUDGET_PER),
    /** In US dollars, like the prices of the models. */
    money: z.string({ error: AMOUNT }).refine(isMoney, 'write an amount between 0.000001 and 999999.99, such as "20.00", or "0" to close it').optional(),
    tokens: z.number().int().min(0).max(1_000_000_000_000).optional(),
    /** Cases that begin. The runs that a step of a run starts are not counted, but those with which another package calls this one. */
    runs: z.number().int().min(0).max(1_000_000_000).optional(),
    atEnd: z.enum(BUDGET_END),
    /** Left out: `starts` for a day, a week or a month of the calendar, as it always was, and `calls` for an hour, for a window that rolls and for `slow`. */
    asks: z.enum(BUDGET_ASKS).optional(),
    /** What whoever is held back reads beside the reason. A budget of zero closes, and has to say why. */
    says: z.string().trim().min(1, 'says nothing').max(MOST_SAID, `has more than ${MOST_SAID} characters`).optional(),
    /** Who gets an email when it is used up, whatever else happens then. It needs the part `alerts`. */
    tell: tellSchema.optional(),
  })
  .superRefine((budget, ctx) => {
    const given = BUDGET_WHAT.filter((what) => budget[what] !== undefined)
    if (given.length !== 1) ctx.addIssue({ code: 'custom', message: given.length === 0 ? 'says no limit: write one of "money", "tokens" and "runs"' : 'has one limit: write only one of "money", "tokens" and "runs", and a second budget for another one', path: given.length === 0 ? [] : [given[1]!] })
    if (given.length === 1 && isZero(budget[given[0]!]!)) {
      if (budget.says === undefined) ctx.addIssue({ code: 'custom', message: 'is missing: a budget of zero closes, and people read here why', path: ['says'] })
      if (budget.atEnd !== 'refuse') ctx.addIssue({ code: 'custom', message: 'has to be "refuse": a budget of zero closes', path: ['atEnd'] })
      if (budget.tell !== undefined) ctx.addIssue({ code: 'custom', message: 'tells nobody anything: a budget of zero is closed from the start', path: ['tell'] })
    }
    const needs = { package: budget.for === 'package' || budget.for === 'agent', agent: budget.for === 'agent' }
    for (const name of ['package', 'agent'] as const) {
      if (needs[name] && budget[name] === undefined) ctx.addIssue({ code: 'custom', message: 'is missing', path: [name] })
      if (!needs[name] && budget[name] !== undefined) ctx.addIssue({ code: 'custom', message: `belongs only to a budget for ${name === 'package' ? 'a package or an agent' : 'an agent'}`, path: [name] })
    }
    for (const [name, whom] of [['person', 'person'], ['key', 'access_key']] as const) {
      if (budget[name] !== undefined && budget.for !== whom) ctx.addIssue({ code: 'custom', message: `belongs only to a budget with "for: ${whom}"`, path: [name] })
    }
  })
export type Budget = z.output<typeof budgetSchema>
/** What a unit may use in a month, in this Runtime and in all others together. */
export interface UnitBudget extends Omit<Budget, 'for' | 'per' | 'tell' | 'person' | 'key'> {
  person?: undefined
  key?: undefined
  for: 'unit'
  /** Its name. Null: the whole organisation. */
  unit: string | null
  /** The packages whose runs count for it. Null: every run. */
  packages: readonly string[] | null
  per: 'month'
  /** What it has used outside of this area in a month such as `2026-12`, in US dollars. */
  elsewhere(month: string): number
}
/**
 * What a unit may use in all its Runtimes together (BLD-10, docs/agents/units.md#limits-over-several-runtimes). `money`, `tokens` or `runs` is the whole of
 * it. This Runtime goes by the share that Studio gives it, for all its areas together, and asks before each call of a model.
 */
export interface UnitLimit extends Omit<Budget, 'for' | 'tell' | 'person' | 'key'> {
  person?: undefined
  key?: undefined
  for: 'unit'
  unit: string | null
  packages: readonly string[] | null
  /** Its id in Studio, by which the share is known. */
  shared: string
  /** Its hours, days, weeks and months are those of this time zone in every Runtime. Null: it rolls. */
  timeZone: string | null
  /** What is a part of it only until then, also when Studio is away at that moment. */
  more?: { amount: string; until: string }
}
/** Those of the settings alone. */
export type OwnBudgets = Readonly<Record<string, Budget>>
export type AnyBudget = Budget | UnitBudget | UnitLimit
export type Budgets = Readonly<Record<string, AnyBudget>>
/** Whether Studio divides it between several Runtimes. */
export const isShared = (budget: AnyBudget): budget is UnitLimit => 'shared' in budget

/** The name of a budget in the settings. */
export const BUDGET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** What the names of the budgets that come from Studio begin with. No budget of the settings can have such a name. */
export const OF_STUDIO = 'studio:'
/** That of a day for the visitors of an agent for people without an account (#2177). An administrator says it where they open the agent, and it stands in no setting. */
export const OF_PUBLIC = 'public:'

export const whatOf = (budget: AnyBudget): BudgetWhat => BUDGET_WHAT.find((what) => budget[what] !== undefined)!
export const limitOfBudget = (budget: AnyBudget): string => String(budget[whatOf(budget)])
/** The whole of a limit that Studio divides, and which part of its share a Runtime has: when what was given for a time is over, each one gives back its part of it by itself. */
export function wholeAt({ more, ...budget }: UnitLimit, at: Date): { limit: number; part: number } {
  const all = Number(limitOfBudget(budget))
  const limit = more && at.getTime() >= Date.parse(more.until) ? Math.max(0, all - Number(more.amount)) : all
  return { limit, part: all === 0 ? 1 : limit / all }
}
/** Nothing of it is there for anybody. */
export const isClosedBudget = (budget: AnyBudget): boolean => Number(limitOfBudget(budget)) === 0

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** How long the windows that roll are. */
const ROLLS: Partial<Record<BudgetPer, number>> = { any_60_minutes: HOUR, any_24_hours: DAY, any_7_days: 7 * DAY }
/** Null: a time of the calendar, which begins anew. */
export const rollsFor = (per: BudgetPer): number | null => ROLLS[per] ?? null
/** The days of the calendar are not enough for it: it is counted to the second. */
export const isFine = (per: BudgetPer): boolean => per === 'hour' || rollsFor(per) !== null
/** Whether it is asked before each call of a model too, and not only before a run begins. One of runs says how many begin, and a call is none. */
export const asksCalls = ({ asks, per, atEnd, runs }: Pick<AnyBudget, 'asks' | 'per' | 'atEnd' | 'runs'>): boolean => atEnd !== 'warn' && runs === undefined && (asks ?? (isFine(per) || atEnd === 'slow' ? 'calls' : 'starts')) === 'calls'

const KIND_OF: Record<BudgetFor, BudgetSubjectKind> = { unit: 'area', area: 'area', package: 'package', other_packages: 'package', agent: 'agent', person: 'person', access_key: 'key' }
export const kindOf = (budget: AnyBudget): BudgetSubjectKind => (budget.for === 'unit' && budget.packages !== null ? 'package' : KIND_OF[budget.for])
/** One budget for each of them, and not one for all together or for one alone. */
export const isForEach = ({ for: whom, person, key }: Pick<AnyBudget, 'for' | 'person' | 'key'>): boolean => (whom === 'person' && person === undefined) || (whom === 'access_key' && key === undefined)
/** Whose budget it is, of one for a single person or a single access key. */
export const oneOf = ({ person, key }: Pick<AnyBudget, 'person' | 'key'>): string | undefined => person ?? key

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
    case 'access_key': {
      const who = budget.for === 'person' ? run.personId : run.accessKey
      const isVisitors = who !== null && publicIdOf(who) !== null
      // a case that a visitor gives to a person of the company costs nothing when no agent works in it, so it can begin at any time
      if (!isForEach(budget)) return oneOf(budget) === who && !(isVisitors && run.agents.length === 0) ? who : null
      // many people stand behind this one, and an administrator has said what they may use together
      if (isVisitors) return null
      return who !== null && withTheirOwn(budgets, budget).includes(who) ? null : who
    }
  }
}

/** Who has a budget of their own of this length and this unit. The one for each person, or for each key, does not hold them: theirs may be larger as well as smaller. */
export const withTheirOwn = (budgets: Budgets, { for: whom, per, ...budget }: AnyBudget): string[] =>
  Object.values(budgets).flatMap((one) => (one.for === whom && one.per === per && !isForEach(one) && whatOf(one) === whatOf({ for: whom, per, ...budget } as AnyBudget) ? [oneOf(one)!] : []))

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
  /** Of a window that rolls: when everything that is in it now has left it. */
  end: Date
  /** The first and the last day of the calendar that it touches. */
  from: string
  to: string
  /** It is counted to the second: what was used after this moment. */
  since?: Date
  /** The name under which somebody hears that something was reached. That of a window that rolls is another one as often as the window is long, so that nobody hears the same all the time. */
  mark: string
}

/** The hour, the day, the week or the month of the calendar in which `at` is, in the time zone of the area, or the window that ends now. A week begins on Monday. */
export function windowOfBudget(per: BudgetPer, at: Date, timeZone: string): BudgetWindow {
  const length = rollsFor(per)
  if (length !== null) {
    const [start, end] = [new Date(at.getTime() - length), new Date(at.getTime() + length)]
    return { key: per, start, end, from: dayOf(start, timeZone), to: dayOf(at, timeZone), since: start, mark: `${per}:${new Date(Math.floor(at.getTime() / length) * length).toISOString().slice(0, 16)}Z` }
  }
  const { key, start, end } = windowOf(per as Exclude<BudgetPer, `any_${string}`>, at, timeZone, null)
  if (per === 'hour') return { key, start: start!, end: end!, from: dayOf(start!, timeZone), to: dayOf(start!, timeZone), since: start!, mark: key }
  const from = key.slice(key.indexOf(':') + 1)
  const [year, month] = from.split('-').map(Number) as [number, number]
  const days = per === 'day' ? 1 : per === 'week' ? 7 : new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { key, start: start!, end: end!, mark: key, from, to: new Date(Date.parse(from) + (days - 1) * DAY).toISOString().slice(0, 10) }
}

/** The same for a budget. That of a limit of a unit is counted by the hours of UTC, because its time zone can be another one than that of an area. */
export function windowFor(budget: AnyBudget, at: Date, timeZone: string): BudgetWindow {
  if (!isShared(budget)) return windowOfBudget(budget.per, at, timeZone)
  const window = windowOfBudget(budget.per, at, budget.timeZone ?? 'UTC')
  return { ...window, since: window.since ?? window.start }
}

export function askedOf(id: string, budget: AnyBudget, budgets: Budgets, subject: string, window: BudgetWindow): BudgetAsked {
  return {
    id, kind: kindOf(budget), subject, what: whatOf(budget), from: window.from, to: window.to, window: window.key, ...(window.since && { since: window.since }),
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
  /** When there is room again: its next window begins, or enough has left a window that rolls. */
  until: string
  at: string
  /** What happens at its end. Left out: by a version of before, and then it is `wait` or `refuse`. */
  atEnd?: BudgetEnd
  /** What whoever made it wants people to read. */
  says?: string
  /** The run has begun: it is held back before a call of a model. */
  isCall?: true
  /** Of a limit that Studio divides: `limit` is the share of this Runtime, and this is the whole. `grows`: others do not need theirs, so Studio can give this one more in a moment. */
  share?: { of: string; runtimes: number; grows?: true }
}

/** What everybody may know who starts something: not how much the budget holds, nor what others have used. */
export interface BudgetStopTold extends Pick<BudgetStop, 'for' | 'package' | 'agent' | 'unit' | 'per' | 'until' | 'says' | 'isCall'> {
  /** What is left is set aside for runs at work, so there may be something free long before `until`. */
  isHeld: boolean
  /** It is a budget of zero: nothing begins before somebody changes it, whatever `until` says. */
  isClosed?: true
  /** At its end one goes at a time, so whoever waits comes when it is their turn. */
  isSlow?: true
  /** Of a limit of a unit that Studio divides: only the share of this Runtime is used up. `grows`: others need less, so it gets more in a moment, long before `until`. */
  share?: 'full' | 'grows'
  /** One sentence for the person. */
  message: string
  /**
   * How large the budget is and what is left of it, in tokens or runs. Only when it is the own one of whoever asks: that of their access key, or that of
   * the person. Nobody reads here what others have used, or what something has cost.
   */
  own?: OwnBudget
  /** After so many there is room again, also for a program with a wrong clock. Of the own budget, of an hour and of a window that rolls. */
  seconds?: number
}
export interface OwnBudget {
  what: 'tokens' | 'runs'
  limit: number
  left: number
}
/** Who asks. A program with an access key that works for a person asks for itself. */
export type AskerOfBudget = { personId: string } | { accessKey: string } | null

/** Whether this budget is the own one of whoever asks: then it may say how large it is, except for money. */
export const isOwnOf = ({ for: whom, subject }: Pick<BudgetStop, 'for' | 'subject'>, asker: AskerOfBudget): boolean =>
  asker !== null && ('personId' in asker ? whom === 'person' && subject === asker.personId : whom === 'access_key' && subject === asker.accessKey)

/** What a budget of zero was made for: it is closed, and time does not open it. */
export const isShut = ({ limit, share }: Pick<BudgetStop, 'limit' | 'share'>): boolean => Number(share?.of ?? limit) === 0

/** The budget is not used up: what is left of it is set aside for runs at work, and comes back when they need less. */
export const isOnlyHeld = ({ limit, used }: Pick<BudgetStop, 'limit' | 'used'>): boolean => Number(used) < Number(limit)

/** Others may still have something of the whole. */
const isOnlyShare = ({ limit, share }: Pick<BudgetStop, 'limit' | 'share'>): boolean => share !== undefined && Number(limit) < Number(share.of)

const NOW: Record<BudgetPer, string> = { hour: 'this hour', day: 'today', week: 'this week', month: 'this month', any_60_minutes: 'any 60 minutes', any_24_hours: 'any 24 hours', any_7_days: 'any 7 days' }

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

/** `isTheirs`: it is the budget of whoever hears it, as a person or with an access key (`isOwnOf`). */
export function toldOf(stop: BudgetStop, words: { timeZone: string; does: 'waits' | 'refused'; isTheirs?: boolean }): BudgetStopTold {
  const { for: whom, package: pkg, agent, unit, per, until, says, what, limit, used, held } = stop
  return {
    for: whom, ...(pkg !== undefined && { package: pkg }), ...(agent !== undefined && { agent }), ...(unit !== undefined && { unit }), per, until, isHeld: isOnlyHeld(stop), ...(isShut(stop) && { isClosed: true as const }), ...(says !== undefined && { says }), ...(stop.isCall && { isCall: true as const }), ...(stop.atEnd === 'slow' && !isShut(stop) && { isSlow: true as const }), ...(isOnlyShare(stop) && { share: stop.share?.grows ? ('grows' as const) : ('full' as const) }), message: sentenceOf(stop, words),
    ...(words.isTheirs === true && what !== 'money' && { own: { what, limit: Number(limit), left: leftOf(Number(limit), Number(used) + Number(held)) } }),
    ...((isFine(per) || (words.isTheirs === true && what !== 'money')) && { seconds: secondsUntil(until, stop.at) }),
  }
}

export const leftOf = (limit: number, taken: number): number => Math.max(0, Math.floor(limit - taken))
export const secondsUntil = (until: string | Date, at: string | Date): number => Math.max(0, Math.ceil((new Date(until).getTime() - new Date(at).getTime()) / 1000))

/** For the person or the program that wants to start something. */
export function sentenceOf(stop: BudgetStop, { timeZone, does, isTheirs = false }: { timeZone: string; does: 'waits' | 'refused'; isTheirs?: boolean }): string {
  // nobody reads how large a budget is, except their own, and there except the money
  const all = nameOfBudget(stop, isTheirs)
  const name = isOnlyShare(stop) && !stop.share?.grows ? all.replace(/^The/, 'The share of this Runtime in the') : all
  const when = momentOf(new Date(stop.until), timeZone)
  const [ask, gives] = stop.for === 'unit' ? ['whoever manages it in Studio', 'somebody gives it more in Studio'] : ['an administrator', 'an administrator gives more']
  const limit = isTheirs && stop.what !== 'money' && !isShut(stop) ? ` Its limit is ${amountOf(stop.what, stop.limit)}.` : ''
  const why = `${limit}${stop.says === undefined ? '' : ` ${/[.!?…]$/.test(stop.says) ? stop.says : `${stop.says}.`}`}`
  if (stop.share?.grows) return `${name} is not used up, but the share of this Runtime is. Others need less, so Studio gives it more in a moment. ${stop.isCall ? (does === 'waits' ? 'The run waits before its next question to a model, and goes on by itself.' : 'The step does not ask its model now.') : does === 'waits' ? 'This run waits and begins by itself.' : 'Try again in a minute.'}${why}`
  if (stop.isCall) return `${name} is ${isShut(stop) ? 'closed' : 'used up'}${isShut(stop) ? ', so the step does not ask its model.' : does === 'waits' ? `. The run waits before its next question to a model, and goes on by itself ${stop.atEnd === 'slow' ? 'when it is its turn' : `on ${when}, or when ${gives}`}.` : `. The step does not ask its model now. There is room again ${stop.atEnd === 'slow' ? 'when the ones before it are done' : `on ${when}, or when ${gives}`}.`}${why}`
  if (isShut(stop)) return `${name} is closed.${why}`
  if (stop.atEnd === 'slow') return `${name} is used up, so its runs go one at a time. ${does === 'waits' ? 'This run waits for its turn and begins by itself.' : 'Try again when the one that is at work is over.'}${why}`
  if (isOnlyHeld(stop)) {
    const state = `${name} has nothing free at the moment: the rest is set aside for runs that are at work.`
    return `${state} ${does === 'waits' ? 'This run waits and begins by itself.' : `Try again when one of them is over, or ask ${ask} to give more.`}${why}`
  }
  return `${name} is used up. ${does === 'waits' ? `This run waits. It begins by itself on ${when}, or when ${gives}.` : `New runs can begin on ${when}, or when ${gives}.`}${why}`
}
