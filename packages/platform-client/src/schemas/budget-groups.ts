/**
 * CTL-2: budgets for the groups of an organisation, those made here and those of its company's directory, and the report of what was spent
 * (docs/cloud/budgets.md, "Groups" and "The report"), behind `cloud.person_budgets`.
 *
 * GET    /api/v1/orgs/:orgId/budgets/groups                  budgets.groups          usage.read     token scope usage:read
 * GET    /api/v1/orgs/:orgId/budgets/groups/find             budgets.groups.find     budget.manage
 * POST   /api/v1/orgs/:orgId/budgets/groups                  budgets.groups.create   budget.manage
 * PATCH  /api/v1/orgs/:orgId/budgets/groups/:budgetId        budgets.groups.update   budget.manage
 * DELETE /api/v1/orgs/:orgId/budgets/groups/:budgetId        budgets.groups.delete   budget.manage
 * GET    /api/v1/orgs/:orgId/budgets/several                 budgets.several         usage.read     token scope usage:read
 * PUT    /api/v1/orgs/:orgId/budgets/several/:userId         budgets.several.choose  budget.manage
 * GET    /api/v1/orgs/:orgId/budgets/looked-after            budgets.lookedAfter     org.read       token scope usage:read
 * GET    /api/v1/orgs/:orgId/budgets/report                  budgets.report          usage.read     token scope usage:read
 * GET    /api/v1/orgs/:orgId/budgets/report.csv              budgets.report.csv      usage.read     token scope usage:read
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BUDGET_WARN_PERCENT, BUDGET_WORKS, BudgetAmount, BudgetPeriod, BudgetPerson, BudgetState, BudgetWork } from './budgets.ts'
import { Id, NAME_CURSOR_CHARS, Page, SpreadsheetQuery, Timestamp } from './common.ts'

/** `shared`: one amount for the people of the group together; `each`: one for each of them, in place of what holds for each person. */
export const BUDGET_SHARES = ['shared', 'each'] as const
export type BudgetShare = (typeof BUDGET_SHARES)[number]
export const BudgetShare = z.enum(BUDGET_SHARES)

/** `person`: people in several groups; `groups`: groups offered for a new budget; `perGroup`: budgets of one group. */
export const GROUP_BUDGET_LIMITS = { page: 50, found: 20, perOrg: 2_000, perGroup: 4 * BUDGET_WORKS.length } as const

const Usd = z.number().min(0)
const WarnPercent = z.number().int().min(1).max(100)
const Version = z.number().int().min(1).max(2_147_483_647)
const Q = z.string().max(200).optional()
const Cursor = z.string().min(1).max(NAME_CURSOR_CHARS).optional()

export const BudgetGroup = z.strictObject({ id: Id, name: z.string().max(256), fromDirectory: z.boolean() })
export type BudgetGroup = z.infer<typeof BudgetGroup>

export const GroupBudget = z.strictObject({
  id: Id,
  group: BudgetGroup,
  /** How many people are in the group. */
  people: z.number().int().min(0),
  share: BudgetShare,
  work: BudgetWork,
  period: BudgetPeriod,
  /** As it was set, without what was given on top. */
  amountUsd: Usd,
  /** What was given on top of a shared one and holds now. */
  raisedUsd: Usd,
  warnPercent: WarnPercent,
  /** Used in the period that goes on: by the people who count in the group (`shared`), or by those for whom this value holds, together (`each`). */
  usedUsd: Usd,
  /** `each`: how many people this value holds for: others have an exception, or a larger value from another group. */
  holdsFor: z.number().int().min(0),
  /** `each`: how many of them are warned, or at their end. */
  warned: z.number().int().min(0),
  ended: z.number().int().min(0),
  /** What the group used this month, whatever its budget counts. */
  monthUsd: Usd,
  /** Of a shared one its own; of `each` that of whoever is nearest to their end. */
  state: BudgetState,
  /** Who decides when somebody asks for more. Null: whoever may manage budgets. */
  owner: BudgetPerson.nullable(),
  startedAt: Timestamp,
  resetsAt: Timestamp,
  version: Version,
  updatedAt: Timestamp,
})
export type GroupBudget = z.infer<typeof GroupBudget>

/** By the name of the group. `total`: all of them, whatever was searched for; `several`: how many people are in more than one group, one of which has a budget. */
export const GroupBudgetList = Page(GroupBudget).extend({ total: z.number().int().min(0), several: z.number().int().min(0), timeZone: z.string().max(100) })
export type GroupBudgetList = z.infer<typeof GroupBudgetList>

export const GroupsFound = z.strictObject({ groups: z.array(BudgetGroup.extend({ people: z.number().int().min(0) })).max(GROUP_BUDGET_LIMITS.found), more: z.boolean() })
export type GroupsFound = z.infer<typeof GroupsFound>

export const CreateGroupBudgetBody = z.strictObject({
  groupId: Id,
  share: BudgetShare,
  work: BudgetWork.default('all'),
  period: BudgetPeriod,
  amountUsd: BudgetAmount,
  warnPercent: WarnPercent.default(BUDGET_WARN_PERCENT),
  ownerId: Id.nullable().default(null),
})
export type CreateGroupBudgetBody = z.input<typeof CreateGroupBudgetBody>

export const UpdateGroupBudgetBody = z
  .strictObject({ expectedVersion: Version, period: BudgetPeriod.optional(), amountUsd: BudgetAmount.optional(), warnPercent: WarnPercent.optional(), ownerId: Id.nullable().optional() })
  .refine((b) => b.period !== undefined || b.amountUsd !== undefined || b.warnPercent !== undefined || b.ownerId !== undefined, { message: 'names nothing to change', path: ['amountUsd'] })
export type UpdateGroupBudgetBody = z.input<typeof UpdateGroupBudgetBody>

/** Somebody in several groups: in which one their use counts, and which value for each person holds for them. */
export const PersonOfGroups = z.strictObject({
  user: BudgetPerson,
  groups: z.array(BudgetGroup).max(100),
  countsIn: Id,
  /** Somebody chose it; otherwise it follows from the budgets (docs/cloud/budgets.md). */
  isChosen: z.boolean(),
  /** For each kind of work with a value for each person: the largest of their groups, or none where they have an exception. */
  each: z.array(z.strictObject({ work: BudgetWork, groupId: Id, amountUsd: Usd, period: BudgetPeriod })).max(BUDGET_WORKS.length),
})
export type PersonOfGroups = z.infer<typeof PersonOfGroups>
export const PeopleOfGroups = Page(PersonOfGroups)
export type PeopleOfGroups = z.infer<typeof PeopleOfGroups>

/** The budgets of groups that whoever asks decides about. */
export const GroupsLookedAfter = z.strictObject({ budgets: z.array(GroupBudget).max(GROUP_BUDGET_LIMITS.page), timeZone: z.string().max(100) })
export type GroupsLookedAfter = z.infer<typeof GroupsLookedAfter>

export const BUDGET_REPORT_BY = ['group', 'person', 'repository', 'model', 'work'] as const
export type BudgetReportBy = (typeof BUDGET_REPORT_BY)[number]

/** What each line is about, beside the name that it has: `none`: in no group, without a repository; `not_reported`: used and never reported; `running`: used by work that goes on. */
export const BUDGET_REPORT_KINDS = ['named', 'none', 'not_reported', 'running'] as const
export type BudgetReportKind = (typeof BUDGET_REPORT_KINDS)[number]

export const BudgetReportLine = z.strictObject({
  key: z.string().max(1100),
  kind: z.enum(BUDGET_REPORT_KINDS),
  /** A group's, a person's, the repositories of a workspace, a model, or a kind of work (`SPEND_WORKS`). Null: what `kind` says, or somebody who is not here any more. */
  name: z.string().max(1100).nullable(),
  /** The group or the person is not here any more. */
  isGone: z.boolean(),
  usedUsd: Usd,
  beforeUsd: Usd,
})
export type BudgetReportLine = z.infer<typeof BudgetReportLine>

/** A month as `2026-12`, in the time zone of the organisation. */
export const BudgetMonth = z.string().regex(/^2\d{3}-(?:0[1-9]|1[0-2])$/, 'is no month, such as 2026-12')

export const BudgetReport = Page(BudgetReportLine).extend({
  by: z.enum(BUDGET_REPORT_BY),
  month: BudgetMonth,
  before: BudgetMonth,
  /** The month goes on: what is used until now stands beside the whole month before. */
  goesOn: z.boolean(),
  /** All lines together, which is what the organisation used. */
  totalUsd: Usd,
  totalBeforeUsd: Usd,
  /** False: the organisation shows nobody what single people do, so that a report by person has no lines. */
  shown: z.boolean(),
  asOf: Timestamp,
  timeZone: z.string().max(100),
})
export type BudgetReport = z.infer<typeof BudgetReport>

const Org = z.strictObject({ orgId: Id })
const One = Org.extend({ budgetId: Id })
const read = { method: 'GET', params: Org, auth: 'session_or_token', scope: 'org', scopes: ['usage:read'] } as const
const manage = { auth: 'session', scope: 'org' } as const
const Answer = z.strictObject({ budget: GroupBudget })
const ReportQuery = { by: z.enum(BUDGET_REPORT_BY), month: BudgetMonth.optional() }
const GROUPS = '/api/v1/orgs/:orgId/budgets/groups'
const SEVERAL = '/api/v1/orgs/:orgId/budgets/several'
const REPORT = '/api/v1/orgs/:orgId/budgets/report'

export const BUDGET_GROUP_ROUTES = {
  'budgets.groups': defineRoute({ ...read, id: 'budgets.groups', path: GROUPS, query: z.strictObject({ q: Q, cursor: Cursor }), response: GroupBudgetList }),
  'budgets.groups.find': defineRoute({ ...manage, id: 'budgets.groups.find', method: 'GET', path: `${GROUPS}/find`, params: Org, query: z.strictObject({ q: Q }), response: GroupsFound }),
  'budgets.groups.create': defineRoute({ ...manage, id: 'budgets.groups.create', method: 'POST', path: GROUPS, params: Org, body: CreateGroupBudgetBody, response: Answer, idempotency: 'supported' }),
  'budgets.groups.update': defineRoute({ ...manage, id: 'budgets.groups.update', method: 'PATCH', path: `${GROUPS}/:budgetId`, params: One, body: UpdateGroupBudgetBody, response: Answer, idempotency: 'supported' }),
  'budgets.groups.delete': defineRoute({ ...manage, id: 'budgets.groups.delete', method: 'DELETE', path: `${GROUPS}/:budgetId`, params: One, query: z.strictObject({ expectedVersion: z.coerce.number().int().min(1).max(2_147_483_647) }), response: z.undefined(), status: 204 }),
  'budgets.several': defineRoute({ ...read, id: 'budgets.several', path: SEVERAL, query: z.strictObject({ q: Q, cursor: Cursor }), response: PeopleOfGroups }),
  'budgets.several.choose': defineRoute({
    ...manage,
    id: 'budgets.several.choose',
    method: 'PUT',
    path: `${SEVERAL}/:userId`,
    params: Org.extend({ userId: Id }),
    /** Null: nobody chooses, it follows from the budgets again. */
    body: z.strictObject({ groupId: Id.nullable() }),
    response: z.strictObject({ person: PersonOfGroups }),
  }),
  'budgets.lookedAfter': defineRoute({ ...read, id: 'budgets.lookedAfter', path: '/api/v1/orgs/:orgId/budgets/looked-after', response: GroupsLookedAfter }),
  'budgets.report': defineRoute({ ...read, id: 'budgets.report', path: REPORT, query: z.strictObject({ ...ReportQuery, q: Q, cursor: Cursor }), response: BudgetReport }),
  'budgets.report.csv': defineRoute({ ...read, id: 'budgets.report.csv', path: `${REPORT}.csv`, query: z.strictObject(ReportQuery).extend(SpreadsheetQuery.shape), response: { kind: 'stream', contentTypes: ['text/csv'] } }),
} as const
