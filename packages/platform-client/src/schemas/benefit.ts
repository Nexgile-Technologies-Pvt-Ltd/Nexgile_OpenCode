/**
 * CTL-11: numbers that show whether the work of agents helps (docs/cloud/benefit.md), behind `cloud.adoption_numbers`: what agents did beside the work of
 * people in the same repositories, worked out once a day and kept as sums.
 *
 * GET    /api/v1/orgs/:orgId/benefit                benefit.get            usage.read   token scope usage:read
 * GET    /api/v1/orgs/:orgId/benefit/lines          benefit.lines          usage.read   token scope usage:read
 * GET    /api/v1/orgs/:orgId/benefit/lines.csv      benefit.lines.csv      usage.read   token scope usage:read
 * PUT    /api/v1/orgs/:orgId/benefit/settings       benefit.settings.set   org.update
 * POST   /api/v1/orgs/:orgId/benefit/count          benefit.count          org.update
 * GET    /api/v1/orgs/:orgId/benefit/people-shown   benefit.peopleShown    org.read     token scope usage:read
 *
 * A group of under five people has no number anywhere in these answers. A list of single people is there only while the organisation shows it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, SpreadsheetQuery, Timestamp } from './common.ts'

export const BENEFIT_LIMITS = {
  page: 50,
  /** How long the sums are kept, and how many months one question may hold. */
  months: 25,
  /** A group with fewer people has no numbers. */
  smallGroup: 5,
  /** A pull request that is taken back later than this does not count as taken back. */
  backDays: 14,
  requestMinutes: 6_000,
  lookMinutes: 6_000,
  /** Groups and repositories that are offered as a filter: those with the most merged pull requests. */
  choices: 100,
} as const

/** What a table of the numbers has its lines by. */
export const BENEFIT_BY = ['group', 'month', 'repository', 'work', 'person'] as const
export type BenefitBy = (typeof BENEFIT_BY)[number]

/**
 * Where the work of an agent came from: somebody asked in the app (`thread`), an automation, a ticket or a work item, a message or a comment, a weakness or an
 * alarm that it repaired, another program through the API, or none of these.
 */
export const BENEFIT_WORKS = ['thread', 'automation', 'ticket', 'message', 'repair', 'api', 'other'] as const
export type BenefitWork = (typeof BENEFIT_WORKS)[number]

/** A month as `2026-12`, in the time zone of the organisation. */
export const BenefitMonth = z.string().regex(/^2\d{3}-(?:0[1-9]|1[0-2])$/, 'is no month, such as 2026-12')
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Count = z.number().int().min(0)

/** `n` of `of`: of how many it is known. */
export const BenefitShare = z.strictObject({ n: Count, of: Count })
export type BenefitShare = z.infer<typeof BenefitShare>

export const BenefitNumbers = z.strictObject({
  opened: Count,
  merged: Count,
  /** The one in the middle: half of the merged ones took at most so long from opened to merged. Null: none was merged. */
  minutesToMerge: z.number().min(0).nullable(),
  /** Of the merged ones, those to which a person added commits after they were opened. */
  changed: BenefitShare,
  /** Of the ones merged at least 14 days ago, those that another pull request took back within 14 days. */
  takenBack: BenefitShare,
})
export type BenefitNumbers = z.infer<typeof BenefitNumbers>

export const BenefitAgentNumbers = BenefitNumbers.extend({
  /** What the threads of the pull requests that ended used, also of those that nobody merged. */
  usd: z.number().min(0),
  /** The same for each merged one whose cost is known. Null: there is none. */
  usdForEach: z.number().min(0).nullable(),
  /** Threads whose agent finished, with a pull request or without. */
  finished: Count,
})
export type BenefitAgentNumbers = z.infer<typeof BenefitAgentNumbers>

/**
 * `named`: a group, a month, a repository, a kind of work or a person. `none`: in no group, or without a repository. `small`: a group of under five people.
 * `covers`: a group that would tell the numbers of a smaller one if it had its own. The last two have no numbers.
 */
export const BENEFIT_LINE_KINDS = ['named', 'none', 'small', 'covers'] as const
export type BenefitLineKind = (typeof BENEFIT_LINE_KINDS)[number]

export const BenefitLine = z.strictObject({
  key: z.string().max(100),
  kind: z.enum(BENEFIT_LINE_KINDS),
  name: z.string().max(300).nullable(),
  /** The group, the repository or the person is not here any more. */
  isGone: z.boolean(),
  /** Months of the time that are not in the numbers, because the group had under five people then. */
  monthsLeftOut: Count,
  /** How many people used an agent, and of how many; of a group and a month only. Of a longer time: in its last month. */
  used: BenefitShare.nullable(),
  agents: BenefitAgentNumbers.nullable(),
  people: BenefitNumbers.nullable(),
  /** Merged pull requests of other programs, such as those that renew packages. */
  programsMerged: Count.nullable(),
})
export type BenefitLine = z.infer<typeof BenefitLine>

export const BenefitSettings = z.strictObject({
  /** How long one small pull request takes a person, as the organisation says. Null: it did not say. */
  requestMinutes: z.number().int().min(1).max(BENEFIT_LIMITS.requestMinutes).nullable(),
  /** How long it takes a person to look at one. */
  lookMinutes: z.number().int().min(0).max(BENEFIT_LIMITS.lookMinutes).nullable(),
  /** Whoever sees the numbers sees them for single people too. Everybody is told when this is switched on. */
  peopleShown: z.boolean(),
  version: z.number().int().min(1),
})
export type BenefitSettings = z.infer<typeof BenefitSettings>

const Choice = z.strictObject({ id: z.string().max(100), name: z.string().max(300) })
const Used = z.strictObject({ startsOn: Day, n: Count, of: Count })
export type BenefitUsed = z.infer<typeof Used>

export const BENEFIT_PROBLEMS = ['away', 'limited', 'refused', 'scope', 'gone'] as const

export const BenefitReport = z.strictObject({
  from: BenefitMonth,
  to: BenefitMonth,
  /** The first month of which anything is known. Null: nothing was counted yet. */
  firstMonth: BenefitMonth.nullable(),
  /** The last day that is in the numbers. */
  countedUntil: Day.nullable(),
  countedAt: Timestamp.nullable(),
  /** They are being worked out now, or soon. */
  isCounting: z.boolean(),
  timeZone: z.string().max(100),
  /** The group that was asked for; null: everybody. */
  group: z.strictObject({ id: z.string().max(100), kind: z.enum(BENEFIT_LINE_KINDS), name: z.string().max(300).nullable(), monthsLeftOut: Count }).nullable(),
  /** In how many repositories agents opened a pull request in this time. Only these count, for people too. */
  repositories: Count,
  agents: BenefitAgentNumbers.nullable(),
  people: BenefitNumbers.nullable(),
  programsMerged: Count.nullable(),
  /** Merged pull requests of each week, from its Monday, with the number that the week has in its year. */
  weeks: z.array(z.strictObject({ startsOn: Day, week: z.number().int().min(1).max(53), agents: Count, people: Count })),
  /** How many people used an agent. Not by repository or kind of work. */
  used: z.strictObject({ days: z.array(Used), weeks: z.array(Used), months: z.array(Used) }),
  settings: BenefitSettings,
  /** False: the organisation shows nobody what single people do (Settings, Members), so that no list of them can be shown here either. */
  mayShowPeople: z.boolean(),
  groups: z.array(Choice),
  repositoryChoices: z.array(Choice),
  /** Repositories whose Git host did not answer: what happened there since then is not in the numbers yet. */
  notRead: z.array(z.strictObject({ name: z.string().max(300), problem: z.enum(BENEFIT_PROBLEMS), since: Timestamp.nullable() })),
  notReadCount: Count,
})
export type BenefitReport = z.infer<typeof BenefitReport>

export const BenefitLines = Page(BenefitLine).extend({
  by: z.enum(BENEFIT_BY),
  from: BenefitMonth,
  to: BenefitMonth,
  countedUntil: Day.nullable(),
  /** False: no list of single people is shown. */
  shown: z.boolean(),
})
export type BenefitLines = z.infer<typeof BenefitLines>

const Filters = {
  /** Without: this month and the two before it. */
  from: BenefitMonth.optional(),
  to: BenefitMonth.optional(),
  /** `none`: people who are in no group. */
  group: z.union([Id, z.literal('none')]).optional(),
  repository: Id.optional(),
  work: z.enum(BENEFIT_WORKS).optional(),
}
export type BenefitFilters = z.infer<z.ZodObject<typeof Filters>>
const By = { by: z.enum(BENEFIT_BY) }

const Org = z.strictObject({ orgId: Id })
const read = { method: 'GET', params: Org, auth: 'session_or_token', scope: 'org', scopes: ['usage:read'] } as const
const change = { params: Org, auth: 'session', scope: 'org' } as const
const PATH = '/api/v1/orgs/:orgId/benefit'

export const BENEFIT_ROUTES = {
  'benefit.get': defineRoute({ ...read, id: 'benefit.get', path: PATH, query: z.strictObject(Filters), response: BenefitReport }),
  'benefit.lines': defineRoute({
    ...read,
    id: 'benefit.lines',
    path: `${PATH}/lines`,
    query: z.strictObject({ ...By, ...Filters, q: z.string().max(200).optional(), cursor: z.string().min(1).max(512).optional() }),
    response: BenefitLines,
  }),
  'benefit.lines.csv': defineRoute({ ...read, id: 'benefit.lines.csv', path: `${PATH}/lines.csv`, query: z.strictObject({ ...By, ...Filters }).extend(SpreadsheetQuery.shape), response: { kind: 'stream', contentTypes: ['text/csv'] } }),
  'benefit.settings.set': defineRoute({
    ...change,
    id: 'benefit.settings.set',
    method: 'PUT',
    path: `${PATH}/settings`,
    body: BenefitSettings.omit({ version: true }).extend({ expectedVersion: z.number().int().min(1).max(2_147_483_647) }),
    response: z.strictObject({ settings: BenefitSettings }),
    idempotency: 'supported',
  }),
  'benefit.count': defineRoute({
    ...change,
    id: 'benefit.count',
    method: 'POST',
    path: `${PATH}/count`,
    /** From which month on they are worked out again. */
    body: z.strictObject({ from: BenefitMonth }),
    response: z.strictObject({ isCounting: z.literal(true) }),
  }),
  'benefit.peopleShown': defineRoute({ ...read, id: 'benefit.peopleShown', path: `${PATH}/people-shown`, response: z.strictObject({ isShown: z.boolean(), since: Timestamp.nullable() }) }),
} as const
