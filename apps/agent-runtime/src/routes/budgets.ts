/**
 * The budgets of an area as they stand now, and more for the time that runs (ORG-2). docs/agents/budgets.md is the page. A budget itself is a
 * setting of the area, `budgets.<id>`: it is made, changed and taken away with the routes of the settings (area-settings.ts).
 */
import { asksCalls, BUDGET_ASKS, BUDGET_END, BUDGET_FOR_ALL, BUDGET_ID, BUDGET_PER, BUDGET_WHAT, type BudgetSeen, budgetSchema, isForEach, isShared, limitOfBudget, OF_STUDIO, oneOf, type WhyNotMore, whatOf } from '@nexgile/agent-runtime/budgets'
import { namesOfIds, sha256 } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { isCountedByPerson } from '../runs/of-one-person.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { ChangedBy, personOf } from './people.ts'
import { idempotencyKey } from './starts.ts'
import { maySeePeople } from './usage.ts'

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
  /** Of one that is used up: when there is room again by itself. The next hour, day, week or month begins, or enough has left a window that rolls. Null: it is not used up, or it is zero, and then no time opens it. */
  roomAt: Time.nullable(),
  /** Of a limit that Studio divides between several Runtimes: what this one may use by itself, and has used. It goes by that also when it does not reach Studio. `grows`: others need less, so it gets more in a moment. Null: no such limit. */
  share: z.object({ limit: Amount, used: Amount, runtimes: z.int(), grows: z.boolean() }).nullable(),
  /** When 80 % were reached. */
  warnedAt: Time.nullable(),
  /** When it held a run back for the first time. */
  stoppedAt: Time.nullable(),
  /** Runs that wait for it, and since when the first one does. */
  waiting: z.int(),
  waitingSince: Time.nullable(),
  /** Runs at work that wait before their next question to a model. */
  paused: z.int(),
  /** What was given on top for this time. `forAll`: to every person or every key. */
  given: z.array(z.object({ id: Id, amount: Amount, reason: z.string(), by: ChangedBy, at: Time, /** Null: until the time that runs is over. */ until: Time.nullable(), forAll: z.boolean() })),
})

const REFUSED: Record<WhyNotMore, [HttpErrorCode, string]> = {
  no_such_budget: ['not_found', 'There is no such budget in this area.'],
  no_such_subject: ['not_found', 'Nobody of this name has used something of this budget now, or waits for it.'],
  over: ['conflict', 'The day, the week or the month that you have seen is over, and a new one runs. Look at the budget again.'],
  changed: ['conflict', 'This budget has another limit now than the one that you have seen: somebody gave more, or changed it. Look at it again.'],
  no_end: ['bad_request', 'What rolls has no end, so say in `ends` until when it is there.'],
  wrong_end: ['bad_request', 'It ends in the future, not after the time that runs now is over, and after 31 days at the latest.'],
  of_unit: ['forbidden', 'This budget comes from Studio. Whoever manages the unit there gives it more.'],
}

/** The limit is why somebody helps this person now, so they have to know who it is: with more for today, or with an answer. */
const isHeldBack = ({ isFull, hasNothingFree, waiting, paused, given, subject }: BudgetSeen): boolean =>
  isFull || hasNothingFree || waiting > 0 || paused > 0 || given.some((extra) => extra.subject === subject)

export const budgetRoutes = [
  route({
    id: 'budgets.list',
    method: 'GET',
    path: '/api/v1/areas/:area/budgets',
    feature: 'budgets',
    who: READS,
    summary: 'The budgets of the area for the hour, the day, the week or the month that runs now, and for the windows that roll: how much is used, how much is set aside for runs at work, and how many runs wait. A new budget and a change are settings with the name `budgets.<id>`.',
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
        /** Of a budget for one person or one access key alone: whose. Null: of all others, also of the one for each of them. */
        whose: ChangedBy.nullable(),
        per: z.enum(BUDGET_PER),
        what: z.enum(BUDGET_WHAT),
        /** As the settings have it. */
        limit: Amount,
        /** `warn`: nothing is held back. `slow`: one goes at a time. `wait`: new runs wait. `refuse`: they are refused with a sentence. */
        atEnd: z.enum(BUDGET_END),
        /** `starts`: only a run that wants to begin asks it. `calls`: each question to a model too. */
        asks: z.enum(BUDGET_ASKS),
        /** What whoever is held back reads. */
        says: z.string().nullable(),
        /** Who gets an email when it is used up: everybody with one of these roles, and these addresses. */
        tell: z.object({ roles: z.array(z.string()), people: z.array(z.string()) }).nullable(),
        /** Of a limit from Studio whose hours, days, weeks or months are those of another time zone than the area's: which one. */
        timeZone: z.string().nullable(),
        /** What was given on top in Studio, and until when. It is a part of `limit`. */
        more: z.object({ amount: Amount, until: z.iso.datetime() }).nullable(),
        /** The settings file locks this one, or it comes from Studio: no page here changes it or gives more. */
        locked: z.boolean(),
        /** Another administrator has to agree to a change, and nobody gives more alone. */
        twoPeople: z.boolean(),
        /** Of a window that rolls, such as "any 60 minutes": nothing begins anew at `end`. What was used leaves it bit by bit, each use when it is as old as the window is long. */
        rolls: z.boolean(),
        /** The time that runs now. At `end` the next one begins with nothing used. */
        start: Time,
        end: Time,
        /** Null for a budget for each person or each access key. */
        all: Part.nullable(),
        /** `count`: how many have used something. `limit`: what each of them has, with what was given to everybody. `those`: everybody for whom a run waits, and the 20 who have used the most. `unnamed`: so many of these are people whom the limit does not hold back and whom the caller may not see, so they do not stand there (`usage.byPerson`). */
        each: z.object({ count: z.int(), limit: Amount, those: z.array(Part), unnamed: z.int() }).nullable(),
      })),
    }),
    async handle({ runtime, area, caller }) {
      const { budgets: desk, store, settingsDesk } = runtime
      // another copy of the Runtime may have changed one a moment ago
      await runtime.areaSettings.look()
      const [found, packages] = await Promise.all([desk.list(area), packagesForTitles(runtime, area)])
      // the part is on, so the area has a list, also an empty one
      const { timeZone, budgets } = found!
      const isNamed = maySeePeople(caller, area) && isCountedByPerson(runtime, area)
      const all = budgets.map(({ each, ...one }) => {
        const those = each && (isNamed || one.budget.for !== 'person' ? each.those : each.those.filter(isHeldBack))
        return { ...one, each: each && { ...each, those: those!, unnamed: each.those.length - those!.length } }
      })
      const titles = titlesIn(packages)
      const subjectsOf = (kind: 'person' | 'access_key') => all.flatMap(({ budget, each }) => (budget.for === kind ? [...(each?.those ?? []).map(({ subject }) => subject), ...(oneOf(budget) === undefined ? [] : [oneOf(budget)!])] : []))
      const names = await store.inArea(area, (tx) => namesOfIds(tx, { people: subjectsOf('person'), keys: subjectsOf('access_key') }), 'budgets.names')
      const rulesOf = (id: string) => {
        if (id.startsWith(OF_STUDIO)) return { locked: true, twoPeople: false }
        const { isLocked, second } = settingsDesk.one(area, `budgets.${id}`)
        return { locked: isLocked, twoPeople: second !== 'never' }
      }
      return {
        timeZone, ...rulesOf('new'),
        budgets: all.map(({ id, budget, what, window, rolls, all: whole, each }) => {
          const { package: pkg = null, agent = null, per, atEnd } = budget
          const named = budget.for === 'person' ? names.people : names.keys
          const whose = oneOf(budget)
          const part = ({ subject, given, share, ...rest }: BudgetSeen) => ({
            ...rest, share: share ?? null, subject: isForEach(budget) ? { id: subject, name: named[subject] ?? null } : null,
            given: given.map(({ id, amount, reason: why, by, byName, at, endsAt, subject: whose }) => ({ id, amount, reason: why, by: { id: by, name: byName }, at, until: endsAt, forAll: isForEach(budget) && whose === '' })),
          })
          return {
            id, for: budget.for, unit: budget.for === 'unit' ? budget.unit : null, package: pkg, packageTitle: pkg && titles.package(pkg), agent, agentTitle: pkg && agent && titles.agent(pkg, agent), whose: whose === undefined ? null : { id: whose, name: named[whose] ?? null }, per, what, limit: limitOfBudget(budget), atEnd, asks: asksCalls(budget) ? ('calls' as const) : ('starts' as const), says: budget.says ?? null, tell: budget.for !== 'unit' && budget.tell ? { roles: budget.tell.roles ?? [], people: budget.tell.people ?? [] } : null, timeZone: isShared(budget) && budget.timeZone !== null && budget.timeZone !== timeZone ? budget.timeZone : null, more: isShared(budget) && budget.more && Date.parse(budget.more.until) > runtime.clock.now().getTime() ? budget.more : null, ...rulesOf(id), rolls, start: window.start, end: window.end,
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
    summary: 'Gives more of a budget for the hour, the day, the week or the month that runs now, or until a time that `ends` names, with a reason that stands in the record. Runs that wait begin at once, as far as it goes. For good, the budget itself is changed. With the header Idempotency-Key, the same request can be sent again and gives once.',
    params: z.object({ area: z.string(), budget: BudgetId }),
    body: z.strictObject({
      /** Of a budget for each person or each access key: whose. Left out: everybody gets it. */
      subject: Id.optional(),
      amount: Amount,
      reason: reason('says nothing: write why, for the record'),
      /** What stood on the page: the `limit` of this part, and the `end` of the budget. When one of them is another one now, nothing is given (409). */
      limit: Amount,
      until: z.iso.datetime(),
      /** Until when it is there. Left out: until the time that runs is over. A window that rolls has no end, so there it has to be said. */
      ends: z.iso.datetime().optional(),
    }),
    errors: ['conflict'],
    answer: z.object({ /** False: the same request came before. */ isNew: z.boolean() }),
    async handle({ runtime, request, area, caller, params: { budget: id }, body: { subject, amount, reason: why, limit, until, ends } }) {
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
        // a budget of zero says what it needs beside the amount, and here only the amount counts
        const read = budgetSchema.safeParse({ for: 'area', per: 'day', atEnd: 'warn', [what]: what === 'money' ? amount : /^\d{1,16}$/.test(amount) ? Number(amount) : Number.NaN })
        const wrong = read.success ? undefined : (read.error.issues.find(({ path }) => path[0] === what)?.message ?? 'has to be more than nothing')
        if (wrong !== undefined) throw new HttpError('bad_request', `The amount is wrong: it ${wrong}`, { fields: [{ field: 'amount', message: what === 'money' ? wrong : 'write a whole number of 1 or more' }] })
      }
      const key = idempotencyKey(request)
      const result = await runtime.budgets.giveMore(area, { id: key === undefined ? Bun.randomUUIDv7() : sha256(JSON.stringify([by.id, id, key])), budget: id, subject, amount, reason: why, by, seen: { until: new Date(until), limit }, ...(ends !== undefined && { ends: new Date(ends) }) })
      if (result.kind === 'refused') throw refused(result.why)
      if (result.isNew) runtime.log.info('budget_given', { area, budget: id, amount, by: by.id })
      return { isNew: result.isNew }
    },
  }),
]
