/**
 * The budgets of an area as they stand now, and more for the time that runs (ORG-2). docs/agents/budgets.md is the page. A budget itself is a
 * setting of the area, `budgets.<id>`: it is made, changed and taken away with the routes of the settings (area-settings.ts).
 */
import { BUDGET_END, BUDGET_FOR_ALL, BUDGET_ID, BUDGET_PER, BUDGET_WHAT, type BudgetSeen, budgetSchema, isForEach, limitOfBudget, OF_STUDIO, type WhyNotMore, whatOf } from '@nexgile/agent-runtime/budgets'
import { namesOfIds, sha256 } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { ChangedBy, personOf } from './people.ts'
import { idempotencyKey } from './starts.ts'

/** Whoever sees what an area costs. */
const READS = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const GIVES = { kind: 'roles', roles: ['administrator'], people: true } as const
/** In the unit of the budget: US dollars such as `20.5`, or a number of tokens or runs. */
const Amount = z.string()
const BudgetId = z.string().refine((id) => BUDGET_ID.test(id.startsWith(OF_STUDIO) ? id.slice(OF_STUDIO.length) : id), 'is not the name of a budget such as help-desk-day')

const Part = z.object({
  /** Of a budget for each person or each access key: whose part this is. Null: the budget is one for all. */
  subject: ChangedBy.nullable(),
  /** With what was given on top for this time. */
  limit: Amount,
  used: Amount,
  /** The part of `used` that is for calls whose price nobody knows: they count with the price of the dearest model. */
  guessed: Amount,
  /** What runs at work may still use. It is free again when they need less. */
  held: Amount,
  isFull: z.boolean(),
  /** Used up, or what is left is set aside: whoever comes now waits, or is refused. */
  hasNothingFree: z.boolean(),
  /** When 80 % were reached. */
  warnedAt: Time.nullable(),
  /** When it held a run back for the first time. */
  stoppedAt: Time.nullable(),
  /** Runs that wait for it, and since when the first one does. */
  waiting: z.int(),
  waitingSince: Time.nullable(),
  /** What was given on top for this time. `forAll`: to every person or every key. */
  given: z.array(z.object({ id: Id, amount: Amount, reason: z.string(), by: ChangedBy, at: Time, forAll: z.boolean() })),
})

const REFUSED: Record<WhyNotMore, [HttpErrorCode, string]> = {
  no_such_budget: ['not_found', 'There is no such budget in this area.'],
  no_such_subject: ['not_found', 'Nobody of this name has used something of this budget now, or waits for it.'],
  over: ['conflict', 'The day, the week or the month that you have seen is over, and a new one runs. Look at the budget again.'],
  changed: ['conflict', 'This budget has another limit now than the one that you have seen: somebody gave more, or changed it. Look at it again.'],
  of_unit: ['forbidden', 'This budget comes from Studio. Whoever manages the unit there gives it more.'],
}

export const budgetRoutes = [
  route({
    id: 'budgets.list',
    method: 'GET',
    path: '/api/v1/areas/:area/budgets',
    feature: 'budgets',
    who: READS,
    summary: 'The budgets of the area for the day, the week or the month that runs now: how much is used, how much is set aside for runs at work, and how many runs wait. A new budget and a change are settings with the name `budgets.<id>`.',
    answer: z.object({
      timeZone: z.string(),
      /** For a new budget. `locked`: the settings file locks the budgets, so no page makes one. `twoPeople`: another administrator has to agree. */
      locked: z.boolean(),
      twoPeople: z.boolean(),
      budgets: z.array(z.object({
        id: z.string(),
        /** `unit`: of a unit of the organisation in Studio, or of the organisation itself. It counts what they use in all areas and all Runtimes. */
        for: z.enum(BUDGET_FOR_ALL),
        /** The name of the unit. Null: the organisation itself, or no budget from Studio. */
        unit: z.string().nullable(),
        /** Of a budget for a package, or for one agent of it. The titles are null when no release in use has it. */
        package: z.string().nullable(),
        packageTitle: z.string().nullable(),
        agent: z.string().nullable(),
        agentTitle: z.string().nullable(),
        per: z.enum(BUDGET_PER),
        what: z.enum(BUDGET_WHAT),
        /** As the settings have it. */
        limit: Amount,
        /** `warn`: nothing is held back. `wait`: new runs wait. `refuse`: they are refused with a sentence. */
        atEnd: z.enum(BUDGET_END),
        /** The settings file locks this one, or it comes from Studio: no page here changes it or gives more. */
        locked: z.boolean(),
        /** Another administrator has to agree to a change, and nobody gives more alone. */
        twoPeople: z.boolean(),
        /** The time that runs now. At `end` the next one begins with nothing used. */
        start: Time,
        end: Time,
        /** Null for a budget for each person or each access key. */
        all: Part.nullable(),
        /** `count`: how many have used something. `limit`: what each of them has, with what was given to everybody. `those`: everybody for whom a run waits, and the 20 who have used the most. */
        each: z.object({ count: z.int(), limit: Amount, those: z.array(Part) }).nullable(),
      })),
    }),
    async handle({ runtime, area }) {
      const { budgets, store, settingsDesk } = runtime
      // another copy of the Runtime may have changed one a moment ago
      await runtime.areaSettings.look()
      const [found, packages] = await Promise.all([budgets.list(area), packagesForTitles(runtime, area)])
      // the part is on, so the area has a list, also an empty one
      const { timeZone, budgets: all } = found!
      const titles = titlesIn(packages)
      const subjectsOf = (kind: 'person' | 'access_key') => all.flatMap(({ budget, each }) => (budget.for === kind ? (each?.those ?? []).map(({ subject }) => subject) : []))
      const names = await store.inArea(area, (tx) => namesOfIds(tx, { people: subjectsOf('person'), keys: subjectsOf('access_key') }), 'budgets.names')
      const rulesOf = (id: string) => {
        if (id.startsWith(OF_STUDIO)) return { locked: true, twoPeople: false }
        const { isLocked, second } = settingsDesk.one(area, `budgets.${id}`)
        return { locked: isLocked, twoPeople: second !== 'never' }
      }
      return {
        timeZone, ...rulesOf('new'),
        budgets: all.map(({ id, budget, what, window, all: whole, each }) => {
          const { package: pkg = null, agent = null, per, atEnd } = budget
          const named = budget.for === 'person' ? names.people : names.keys
          const part = ({ subject, given, ...rest }: BudgetSeen) => ({
            ...rest, subject: isForEach(budget) ? { id: subject, name: named[subject] ?? null } : null,
            given: given.map(({ id, amount, reason: why, by, byName, at, subject: whose }) => ({ id, amount, reason: why, by: { id: by, name: byName }, at, forAll: isForEach(budget) && whose === '' })),
          })
          return {
            id, for: budget.for, unit: budget.for === 'unit' ? budget.unit : null, package: pkg, packageTitle: pkg && titles.package(pkg), agent, agentTitle: pkg && agent && titles.agent(pkg, agent), per, what, limit: limitOfBudget(budget), atEnd, ...rulesOf(id), start: window.start, end: window.end,
            all: whole && part(whole), each: each && { ...each, those: each.those.map(part) },
          }
        }),
      }
    },
  }),
  route({
    id: 'budgets.give',
    method: 'POST',
    path: '/api/v1/areas/:area/budgets/:budget/more',
    feature: 'budgets',
    who: GIVES,
    summary: 'Gives more of a budget for the day, the week or the month that runs now, with a reason that stands in the record. Runs that wait begin at once, as far as it goes. For good, the budget itself is changed. With the header Idempotency-Key, the same request can be sent again and gives once.',
    params: z.object({ area: z.string(), budget: BudgetId }),
    body: z.strictObject({
      /** Of a budget for each person or each access key: whose. Left out: everybody gets it. */
      subject: Id.optional(),
      amount: Amount,
      reason: reason('says nothing: write why, for the record'),
      /** What stood on the page: the `limit` of this part, and the `end` of the budget. When one of them is another one now, nothing is given (409). */
      limit: Amount,
      until: z.iso.datetime(),
    }),
    errors: ['conflict'],
    answer: z.object({ /** False: the same request came before. */ isNew: z.boolean() }),
    async handle({ runtime, request, area, caller, params: { budget: id }, body: { subject, amount, reason: why, limit, until } }) {
      const by = personOf(caller)
      const refused = (why: WhyNotMore) => new HttpError(...REFUSED[why], { reason: why })
      if (id.startsWith(OF_STUDIO)) throw refused('of_unit')
      // another copy of the Runtime may have made it a moment ago
      await runtime.areaSettings.look()
      const { isLocked, second } = runtime.settingsDesk.one(area, `budgets.${id}`)
      if (isLocked) throw new HttpError('forbidden', 'The settings file locks the budgets of this area, so nobody gives more here.', { reason: 'locked' })
      if (second !== 'never') throw new HttpError('forbidden', 'In this area another administrator has to agree to a change of a budget, so nobody gives more alone. Change the budget itself.', { reason: 'two_people' })
      const all = runtime.areaSettings.of(area, 'budgets')
      const budget = Object.hasOwn(all, id) ? all[id]! : undefined
      if (budget) {
        const what = whatOf(budget)
        const read = budgetSchema.safeParse({ ...budget, [what]: what === 'money' ? amount : /^\d{1,16}$/.test(amount) ? Number(amount) : Number.NaN })
        if (!read.success) throw new HttpError('bad_request', `The amount is wrong: it ${read.error.issues[0]!.message}`, { fields: [{ field: 'amount', message: what === 'money' ? read.error.issues[0]!.message : 'write a whole number of 1 or more' }] })
      }
      const key = idempotencyKey(request)
      const result = await runtime.budgets.giveMore(area, { id: key === undefined ? Bun.randomUUIDv7() : sha256(JSON.stringify([by.id, id, key])), budget: id, subject, amount, reason: why, by, seen: { until: new Date(until), limit } })
      if (result.kind === 'refused') throw refused(result.why)
      if (result.isNew) runtime.log.info('budget_given', { area, budget: id, amount, by: by.id })
      return { isNew: result.isNew }
    },
  }),
]
