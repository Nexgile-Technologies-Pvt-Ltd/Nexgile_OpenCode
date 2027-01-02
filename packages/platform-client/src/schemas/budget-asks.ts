/**
 * CTL-2: asking for more of a budget in money, and what is said to it (docs/cloud/budgets.md, "Asking for more"), behind `cloud.person_budgets`.
 *
 * GET    /api/v1/orgs/:orgId/budgets/mine/asks                   budgets.asks        org.read       token scope usage:read
 * POST   /api/v1/orgs/:orgId/budgets/requests                    budgets.ask         org.read
 * DELETE /api/v1/orgs/:orgId/budgets/requests/:requestId         budgets.ask.back    org.read (whoever asked)
 * GET    /api/v1/orgs/:orgId/budgets/requests                    budgets.requests    org.read (what they may decide)   token scope usage:read
 * POST   /api/v1/orgs/:orgId/budgets/requests/:requestId/answer  budgets.answer      org.read (whoever may decide, and nobody about their own)
 * GET    /api/v1/orgs/:orgId/budgets/rule                        budgets.rule        usage.read     token scope usage:read
 * PUT    /api/v1/orgs/:orgId/budgets/rule                        budgets.rule.set    budget.manage
 *
 * A request is about the budget of a person, of what a group shares, or of the organisation, for one kind of work and one period. What is granted is added to that
 * budget until the end of a day, which is never after the end of the period that it was asked in.
 *
 * 409 `conflict` with `details.reason`: `no_such_budget`, `asked_already` (with `requestId`), `nobody_decides`, `answered_already` (with the `request`), `over`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BUDGET_AMOUNT_MAX_USD, BUDGET_WORKS, BudgetAmount, BudgetGroupName, BudgetPeriod, BudgetPerson, BudgetState, BudgetWork } from './budgets.ts'
import { Id, Page, Timestamp } from './common.ts'

export const BUDGET_ASK_LIMITS = { page: 50, reason: 1000, mine: 20, names: 3 } as const
/** What a person may get once a week without asking anybody, where nobody said another amount. */
export const BUDGET_RAISE_USD = 20

/** Whose budget: the person's own (what each person has, what each of their group has, or an exception), what their group shares, or the organisation's. */
export const BUDGET_ASK_SCOPES = ['person', 'group', 'organization'] as const
export type BudgetAskScope = (typeof BUDGET_ASK_SCOPES)[number]
export const BudgetAskScope = z.enum(BUDGET_ASK_SCOPES)

/** `granted` with less than was asked for is a yes too; `withdrawn`: whoever asked took it back. */
export const BUDGET_ASK_STATES = ['waiting', 'granted', 'refused', 'withdrawn'] as const
export type BudgetAskState = (typeof BUDGET_ASK_STATES)[number]

const Usd = z.number().min(0)
const More = BudgetAmount.refine((usd) => usd >= 0.01, { message: 'must be more than nothing' })
/** A day as `2026-12-31`, in the time zone of the organisation. */
const Day = z.iso.date()

const about = { scope: BudgetAskScope, group: BudgetGroupName.nullable(), work: BudgetWork, period: BudgetPeriod }

export const BudgetAsk = z.strictObject({
  id: Id,
  user: BudgetPerson,
  ...about,
  /** How much more was asked for. */
  amountUsd: Usd,
  /** The last day on which it holds, and when that day is over. */
  untilDay: Day,
  until: Timestamp,
  reason: z.string().max(BUDGET_ASK_LIMITS.reason),
  state: z.enum(BUDGET_ASK_STATES),
  /** What was granted; null while it waits, and of a no. */
  grantedUsd: Usd.nullable(),
  /** Granted at once by the rule of the organisation, without anybody. */
  byRule: z.boolean(),
  answeredBy: BudgetPerson.nullable(),
  answeredAt: Timestamp.nullable(),
  /** Its last day is over: what was granted does not hold any more, and nobody answers any more. */
  isOver: z.boolean(),
  createdAt: Timestamp,
})
export type BudgetAsk = z.infer<typeof BudgetAsk>

/** A request as whoever decides about it reads it: with how the budget stands now. Without a budget (somebody removed it, or the group) there is nothing to raise. */
export const BudgetAskToAnswer = BudgetAsk.extend({
  budget: z
    .strictObject({
      /** With what was given on top already. */
      amountUsd: Usd,
      raisedUsd: Usd,
      usedUsd: Usd,
      state: BudgetState,
      resetsAt: Timestamp,
    })
    .nullable(),
  /** Who was asked first, because they look after the budget of the group. Null: everybody who may manage budgets was, or was by now. */
  first: BudgetPerson.nullable(),
  /** False: they asked for it themselves, so somebody else answers. */
  mayAnswer: z.boolean(),
})
export type BudgetAskToAnswer = z.infer<typeof BudgetAskToAnswer>

/** Those that wait first, the oldest first; then those that were answered in the last 30 days, the newest first. `waiting`: how many the reader may answer. */
export const BudgetAskList = Page(BudgetAskToAnswer).extend({ waiting: z.number().int().min(0), timeZone: z.string().max(100) })
export type BudgetAskList = z.infer<typeof BudgetAskList>

/** What a person can ask for more of, and what they asked for. */
export const OwnAsks = z.strictObject({
  budgets: z
    .array(
      z.strictObject({
        ...about,
        budgetId: Id,
        /** Null of the organisation's. */
        amountUsd: Usd.nullable(),
        state: BudgetState,
        /** The last day until which more can be asked for: that of the period. */
        lastDay: Day,
        resetsAt: Timestamp,
        /** Who is asked first, by name; empty: nobody but the person could decide. */
        decides: z.array(z.string().max(200)).max(BUDGET_ASK_LIMITS.names),
        canAsk: z.boolean(),
        /** What the person gets of this one at once, without anybody; null: nothing, or they had it this week. */
        atOnceUsd: Usd.nullable(),
        /** Their request about it that waits. */
        waiting: Id.nullable(),
      }),
    )
    .max(4 * BUDGET_WORKS.length * 3),
  /** Their latest requests, of the last 30 days. */
  asks: z.array(BudgetAsk).max(BUDGET_ASK_LIMITS.mine),
  /** Today, in the time zone of the organisation. */
  today: Day,
  timeZone: z.string().max(100),
})
export type OwnAsks = z.infer<typeof OwnAsks>

export const AskForMoreBody = z
  .strictObject({
    scope: BudgetAskScope,
    /** The group of what is shared. */
    groupId: Id.optional(),
    work: BudgetWork,
    period: BudgetPeriod,
    amountUsd: More,
    /** The last day on which it is needed; at most that of the period that goes on. */
    untilDay: Day,
    reason: z.string().trim().max(BUDGET_ASK_LIMITS.reason).default(''),
  })
  .refine((b) => (b.scope === 'group') === (b.groupId !== undefined), { message: 'names the group of a shared budget, and of nothing else', path: ['groupId'] })
export type AskForMoreBody = z.input<typeof AskForMoreBody>

/** Yes with all of it, or with less; or no. */
export const AnswerAskBody = z.discriminatedUnion('answer', [z.strictObject({ answer: z.literal('yes'), amountUsd: More }), z.strictObject({ answer: z.literal('no') })])
export type AnswerAskBody = z.input<typeof AnswerAskBody>

/** What everybody gets of their own budget once a week, from Monday, without asking anybody. */
export const BudgetRule = z.strictObject({ on: z.boolean(), amountUsd: Usd.max(BUDGET_AMOUNT_MAX_USD) })
export type BudgetRule = z.infer<typeof BudgetRule>

const Org = z.strictObject({ orgId: Id })
const One = Org.extend({ requestId: Id })
const read = { method: 'GET', params: Org, auth: 'session_or_token', scope: 'org', scopes: ['usage:read'] } as const
const person = { auth: 'session', scope: 'org' } as const
const REQUESTS = '/api/v1/orgs/:orgId/budgets/requests'
const RULE = '/api/v1/orgs/:orgId/budgets/rule'

export const BUDGET_ASK_ROUTES = {
  'budgets.asks': defineRoute({ ...read, id: 'budgets.asks', path: '/api/v1/orgs/:orgId/budgets/mine/asks', response: OwnAsks }),
  'budgets.ask': defineRoute({ ...person, id: 'budgets.ask', method: 'POST', path: REQUESTS, params: Org, body: AskForMoreBody, response: z.strictObject({ ask: BudgetAsk }), idempotency: 'supported' }),
  'budgets.ask.back': defineRoute({ ...person, id: 'budgets.ask.back', method: 'DELETE', path: `${REQUESTS}/:requestId`, params: One, response: z.undefined(), status: 204 }),
  'budgets.requests': defineRoute({
    ...read,
    id: 'budgets.requests',
    path: REQUESTS,
    query: z.strictObject({ q: z.string().max(200).optional(), cursor: z.string().min(1).max(512).optional() }),
    response: BudgetAskList,
  }),
  'budgets.answer': defineRoute({
    ...person,
    id: 'budgets.answer',
    method: 'POST',
    path: `${REQUESTS}/:requestId/answer`,
    params: One,
    body: AnswerAskBody,
    /** `stillEnded`: after a yes, whose other budget is at its end for this person, so that they cannot go on yet. */
    response: z.strictObject({ request: BudgetAskToAnswer, stillEnded: BudgetAskScope.nullable() }),
    idempotency: 'supported',
  }),
  'budgets.rule': defineRoute({ ...read, id: 'budgets.rule', path: RULE, response: BudgetRule }),
  'budgets.rule.set': defineRoute({ ...person, id: 'budgets.rule.set', method: 'PUT', path: RULE, params: Org, body: z.strictObject({ on: z.boolean(), amountUsd: More.optional() }), response: BudgetRule }),
} as const
