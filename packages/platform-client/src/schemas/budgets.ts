/**
 * CTL-1: budgets in money for an organisation and for its people, whoever pays the model (docs/cloud/budgets.md), behind `cloud.person_budgets`.
 *
 * GET    /api/v1/orgs/:orgId/budgets                budgets.list    usage.read     token scope usage:read
 * GET    /api/v1/orgs/:orgId/budgets/people         budgets.people  usage.read     token scope usage:read
 * GET    /api/v1/orgs/:orgId/budgets/mine           budgets.mine    org.read       token scope usage:read
 * POST   /api/v1/orgs/:orgId/budgets                budgets.create  budget.manage
 * PATCH  /api/v1/orgs/:orgId/budgets/:budgetId      budgets.update  budget.manage
 * DELETE /api/v1/orgs/:orgId/budgets/:budgetId      budgets.delete  budget.manage
 *
 * A day, a week (from Monday) and a month begin at midnight in the time zone of the organisation. All amounts are US dollars.
 * `expectedVersion` is the `version` that the page read: another one answers 409 `conflict` with `details: { reason: 'version_conflict', currentVersion }`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, Timestamp } from './common.ts'
import { OlderWorkspaces } from './workspaces.ts'

/**
 * The kinds of work that cost money, each with its own name in a budget and in a report:
 * - `chat`: a chat of a person, with or without a workspace; `thread`: a thread of a workstream; `automation`: what a schedule or an automation starts;
 * - `cloud_run`: a run in the cloud of a work item; `review`: a review of a pull request; `scan`: a scan of code for faults;
 * - `specs`: the agents of Specs; `studio`: Studio; `transcription`: speech that a paid model writes down; `talk`: the answers of a
 *   talk with the agent, and their voice; `typing`: suggestions in the code editor; `other`: what has no name yet.
 */
export const SPEND_WORKS = ['chat', 'thread', 'automation', 'cloud_run', 'review', 'scan', 'specs', 'studio', 'transcription', 'talk', 'typing', 'other'] as const
export type SpendWork = (typeof SPEND_WORKS)[number]
export const SpendWork = z.enum(SPEND_WORKS)

/** What a budget counts: everything, or one kind of work. */
export const BUDGET_WORKS = ['all', ...SPEND_WORKS] as const
export type BudgetWork = (typeof BUDGET_WORKS)[number]
export const BudgetWork = z.enum(BUDGET_WORKS)

export const BUDGET_PERIODS = ['day', 'week', 'month'] as const
export type BudgetPeriod = (typeof BUDGET_PERIODS)[number]
export const BudgetPeriod = z.enum(BUDGET_PERIODS)

/** `each_person`: one amount for everybody; `person`: an exception, in place of what each person has for the same kind of work. */
export const BUDGET_SCOPES = ['organization', 'each_person', 'person'] as const
export type BudgetScope = (typeof BUDGET_SCOPES)[number]
export const BudgetScope = z.enum(BUDGET_SCOPES)

/** `warned`: from the warning on; `ended`: nothing new starts until the next period, or until the budget is raised. */
export const BUDGET_STATES = ['ok', 'warned', 'ended'] as const
export type BudgetState = (typeof BUDGET_STATES)[number]
export const BudgetState = z.enum(BUDGET_STATES)

export const BUDGET_WARN_PERCENT = 80
export const BUDGET_AMOUNT_MAX_USD = 10_000_000
/** The most budgets of an organisation without its exceptions: one for each scope, kind of work and period. */
export const BUDGETS_MAX = 2 * BUDGET_WORKS.length * BUDGET_PERIODS.length
export const BUDGET_PEOPLE_PAGE = 50
/** The most models without a price, and people who come near their end, that an answer names. */
export const BUDGETS_NAMED_MAX = 20

const Usd = z.number().min(0)
/** Whole cents; 0 stops everything that costs. */
export const BudgetAmount = z.number().min(0).max(BUDGET_AMOUNT_MAX_USD).refine((usd) => Math.abs(usd * 100 - Math.round(usd * 100)) < 1e-6, { message: 'must be whole cents' })
const WarnPercent = z.number().int().min(1).max(100)
const Version = z.number().int().min(1).max(2_147_483_647)

export const BudgetPerson = z.strictObject({ id: Id, name: z.string().max(200) })
export type BudgetPerson = z.infer<typeof BudgetPerson>

export const Budget = z.strictObject({
  id: Id,
  scope: BudgetScope,
  /** The person of an exception. */
  user: BudgetPerson.nullable(),
  work: BudgetWork,
  period: BudgetPeriod,
  /** Null (an exception only): no limit for this person. */
  amountUsd: Usd.nullable(),
  /** CTL-2: what was given on top of it for a while and holds now; left out when there is nothing. Of `each_person` nothing is said: it is given to single people. */
  raisedUsd: Usd.optional(),
  warnPercent: WarnPercent,
  /** In the period that goes on; of `each_person`: what the person used who used most. */
  usedUsd: Usd,
  /** What the period will have cost when it goes on like this. Null of `each_person`, and as long as there is too little to say. */
  forecastUsd: Usd.nullable(),
  state: BudgetState,
  /** `each_person` only: how many people it holds for that used something, and how many of them are warned or at their end. */
  people: z.strictObject({ active: z.number().int().min(0), warned: z.number().int().min(0), ended: z.number().int().min(0) }).nullable(),
  startedAt: Timestamp,
  resetsAt: Timestamp,
  version: Version,
  updatedAt: Timestamp,
})
export type Budget = z.infer<typeof Budget>

/** How one budget stands for one person. */
export const PersonBudget = z.strictObject({
  user: BudgetPerson,
  budgetId: Id,
  work: BudgetWork,
  period: BudgetPeriod,
  amountUsd: Usd,
  usedUsd: Usd,
  state: BudgetState,
  resetsAt: Timestamp,
})
export type PersonBudget = z.infer<typeof PersonBudget>

export const BudgetList = z.strictObject({
  /** What holds for the organisation and for each person; the exceptions come with `budgets.people`. */
  budgets: z.array(Budget).max(BUDGETS_MAX),
  exceptions: z.number().int().min(0),
  /** The month that goes on, whether it has a budget or not. */
  month: z.strictObject({ usedUsd: Usd, forecastUsd: Usd.nullable(), startedAt: Timestamp, resetsAt: Timestamp, byWork: z.array(z.strictObject({ work: SpendWork, usedUsd: Usd })).max(SPEND_WORKS.length) }),
  /** Whoever is warned or at the end now, those nearest to it first. */
  near: z.array(PersonBudget).max(BUDGETS_NAMED_MAX),
  /** Models that were used this month and that nobody knows a price for: they count as 0 dollars. */
  withoutPrice: z.array(z.string().max(200)).max(BUDGETS_NAMED_MAX),
  /** What workspaces said they used this month and never reported as use (a workspace that was killed, or a changed report). It counts. */
  unreportedUsd: Usd,
  /** IANA name of the time zone in which days, weeks and months begin. */
  timeZone: z.string().max(100),
  /** Workspaces in which an older version runs, which goes on at the end of a budget; none without a budget. Absent from a platform of before. */
  older: OlderWorkspaces.optional(),
})
export type BudgetList = z.infer<typeof BudgetList>

/** The exceptions, by name. */
export const BudgetPeople = Page(Budget)
export type BudgetPeople = z.infer<typeof BudgetPeople>

/** `group`: what the people of a group share (CTL-2). */
export const OWN_BUDGET_SCOPES = [...BUDGET_SCOPES, 'group'] as const
export type OwnBudgetScope = (typeof OWN_BUDGET_SCOPES)[number]
const OWN_BUDGETS_MAX = BUDGETS_MAX + BUDGET_WORKS.length * (BUDGET_PERIODS.length + 1)
export const BudgetGroupName = z.strictObject({ id: Id, name: z.string().max(256) })
export type BudgetGroupName = z.infer<typeof BudgetGroupName>

/** A person's own use. Of a budget of the organisation, somebody who may not see its use learns only whether it is at its end. */
export const OwnBudgets = z.strictObject({
  budgets: z
    .array(
      z.strictObject({
        id: Id,
        scope: z.enum(OWN_BUDGET_SCOPES),
        /** CTL-2: the group whose budget it is: what its people share, or what each of them has (`each_person`). */
        group: BudgetGroupName.optional(),
        work: BudgetWork,
        period: BudgetPeriod,
        /** With what was given on top for a while. */
        amountUsd: Usd.nullable(),
        usedUsd: Usd.nullable(),
        state: BudgetState,
        resetsAt: Timestamp,
      }),
    )
    .max(OWN_BUDGETS_MAX),
  today: z.strictObject({ usedUsd: Usd, byWork: z.array(z.strictObject({ work: SpendWork, usedUsd: Usd })).max(SPEND_WORKS.length) }),
  month: z.strictObject({ usedUsd: Usd, byWork: z.array(z.strictObject({ work: SpendWork, usedUsd: Usd })).max(SPEND_WORKS.length) }),
  /** CTL-12: part of both sums, what workspaces say was used by work that goes on. Older servers omit it, and the next. */
  onTheWayUsd: Usd.optional(),
  /** When these numbers were true. */
  asOf: Timestamp.optional(),
  timeZone: z.string().max(100),
})
export type OwnBudgets = z.infer<typeof OwnBudgets>

const Answer = z.strictObject({ budget: Budget })

export const CreateBudgetBody = z
  .strictObject({
    scope: BudgetScope,
    userId: Id.optional(),
    work: BudgetWork.default('all'),
    period: BudgetPeriod,
    amountUsd: BudgetAmount.nullable(),
    warnPercent: WarnPercent.default(BUDGET_WARN_PERCENT),
  })
  .refine((b) => (b.scope === 'person') === (b.userId !== undefined), { message: 'names the person of an exception, and nobody else', path: ['userId'] })
  .refine((b) => b.amountUsd !== null || b.scope === 'person', { message: 'only an exception can have no limit', path: ['amountUsd'] })
export type CreateBudgetBody = z.input<typeof CreateBudgetBody>

export const UpdateBudgetBody = z
  .strictObject({ expectedVersion: Version, period: BudgetPeriod.optional(), amountUsd: BudgetAmount.nullable().optional(), warnPercent: WarnPercent.optional() })
  .refine((b) => b.period !== undefined || b.amountUsd !== undefined || b.warnPercent !== undefined, { message: 'names nothing to change', path: ['amountUsd'] })
export type UpdateBudgetBody = z.input<typeof UpdateBudgetBody>

/** `details` of a 402 `quota_exceeded` with `limitKey: 'budget'`: whose budget ended, and when there is a new one. */
export const BudgetEnd = z.strictObject({
  limitKey: z.literal('budget'),
  /** `group`: what the people of a group share (CTL-2). A runner of a release before it is told of the person's instead, without an amount. */
  scope: z.enum(['organization', 'person', 'group']),
  /** Of `group` only. */
  group: BudgetGroupName.optional(),
  work: BudgetWork,
  period: BudgetPeriod,
  /** Null of a budget of the organisation: what it spends is for those who may see it. */
  amountUsd: Usd.nullable(),
  resetsAt: Timestamp,
  timeZone: z.string().max(100),
})
export type BudgetEnd = z.infer<typeof BudgetEnd>

/** The end of a budget in the `details` of an answer, or null when something else was refused. */
export function budgetEndOf(details: unknown): BudgetEnd | null {
  const parsed = BudgetEnd.safeParse(details)
  return parsed.success ? parsed.data : null
}

const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, budgetId: Id })

export const BUDGET_ROUTES = {
  'budgets.list': defineRoute({ id: 'budgets.list', method: 'GET', path: '/api/v1/orgs/:orgId/budgets', params: Org, response: BudgetList, auth: 'session_or_token', scope: 'org', scopes: ['usage:read'] }),
  'budgets.people': defineRoute({
    id: 'budgets.people',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/budgets/people',
    params: Org,
    query: z.strictObject({ q: z.string().max(200).optional(), cursor: z.string().min(1).max(512).optional() }),
    response: BudgetPeople,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['usage:read'],
  }),
  'budgets.mine': defineRoute({ id: 'budgets.mine', method: 'GET', path: '/api/v1/orgs/:orgId/budgets/mine', params: Org, response: OwnBudgets, auth: 'session_or_token', scope: 'org', scopes: ['usage:read'] }),
  'budgets.create': defineRoute({ id: 'budgets.create', method: 'POST', path: '/api/v1/orgs/:orgId/budgets', params: Org, body: CreateBudgetBody, response: Answer, auth: 'session', scope: 'org', idempotency: 'supported' }),
  'budgets.update': defineRoute({ id: 'budgets.update', method: 'PATCH', path: '/api/v1/orgs/:orgId/budgets/:budgetId', params: One, body: UpdateBudgetBody, response: Answer, auth: 'session', scope: 'org', idempotency: 'supported' }),
  'budgets.delete': defineRoute({
    id: 'budgets.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/budgets/:budgetId',
    params: One,
    query: z.strictObject({ expectedVersion: z.coerce.number().int().min(1).max(2_147_483_647) }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
