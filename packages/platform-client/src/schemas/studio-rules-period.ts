/**
 * How it stood with the ready sets of rules in a time (GRD-1, docs/agents/rules-for-laws.md#the-report-for-a-time): on which days each rule held, how many
 * events of the record prove it, how many of them were an exception, and which days nobody told of. It is worked out from what the connected Runtimes told
 * of each day. Numbers, days and links: no text of a case has a place here.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switch `studio.gaps.saf`, for Owners, Admins and auditors, and for programs with the right `audit:read`:
 *
 * GET    /content-rules/report                       studio.contentRules.timeReport    audit.read
 * GET    /content-rules/report/file                  studio.contentRules.timeFile      audit.read
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ForSpreadsheet, Id, Timestamp } from './common.ts'
import { STUDIO_CONTENT_RULES_LIMITS } from './studio-content-rules.ts'
import { studioAudit } from './studio-rights.ts'
import { STUDIO_FACT_CHANGES, StudioRuleSetProject } from './studio-rule-sets.ts'
import { STUDIO_RUNTIME_LIMITS } from './studio-runtimes.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_RULES_PERIOD_LIMITS = {
  /** Days of one report: a year, and a little over it. */
  days: 400,
  /** Areas of one report. An organisation with more of them makes one for each Runtime. */
  areas: 1_000,
  /** Areas times days, so that a report is made in half a minute. */
  areaDays: 200_000,
  /** Areas that the page names for one rule, those with something wrong first. The files name every one. */
  areasShown: 50,
  /** Requests of people that the page and the JSON name, those that are late first. The archive names as many as `requestsInFile`. */
  requestsShown: 500,
  requestsInFile: 50_000,
  reportSeconds: 100,
} as const
const L = STUDIO_RULES_PERIOD_LIMITS

const Count = z.number().int().min(0)
const RulesNumber = z.number().int().min(1).max(STUDIO_CONTENT_RULES_LIMITS.number)
const Digest = z.string().regex(/^[0-9a-f]{64}$/)
const Name = z.string().nullable()
const Day = z.iso.date()

export const STUDIO_RULES_PERIOD = 'nexgile.rules-period/v1'
export const STUDIO_RULES_PERIOD_FORMATS = ['pdf', 'csv', 'zip', 'json'] as const
export type StudioRulesPeriodFormat = (typeof STUDIO_RULES_PERIOD_FORMATS)[number]

/**
 * - `held`: on every day and in every area, and the record holds no exception
 * - `exceptions`: it held, and the record holds cases that somebody should look at
 * - `broken`: on at least one day a setting, a version of the rules or an answer was not as the rule wants it
 * - `not_proven`: nobody told of at least one day
 * - `said`: only a person can answer it, and somebody did
 * - `needs_answer`: nobody answered, or the answer is old
 */
export const STUDIO_PERIOD_VERDICTS = ['broken', 'not_proven', 'needs_answer', 'exceptions', 'said', 'held', 'not_ours'] as const
export type StudioPeriodVerdict = (typeof STUDIO_PERIOD_VERDICTS)[number]
const Verdict = z.enum(STUDIO_PERIOD_VERDICTS)
export const STUDIO_POINT_LISTS = ['product', 'to_set', 'yours', 'not_touched'] as const
export type StudioPointList = (typeof STUDIO_POINT_LISTS)[number]

const ProofSum = z.strictObject({
  kind: z.string(), title: z.string(), count: Count,
  exceptions: Count.nullable().describe('How many of them were an exception. Null: nothing in the record could be one.'),
})
export type StudioPeriodProof = z.infer<typeof ProofSum>

export const StudioPeriodRuleArea = z.strictObject({
  runtime: z.string(),
  area: z.string(),
  right: Count.describe('Days on which it was as the rule wants it.'),
  wrong: Count.describe('Days on which it was not, for a part of the day or all of it.'),
  missing: Count.describe('Days of which nobody told.'),
  wrong_days: z.array(Day).max(31).describe('The first days on which it was wrong.'),
  value: z.strictObject({ least: z.number().nullable(), most: z.number().nullable() }).nullable().describe('What the setting was in this time. Null in it: without end. Null: the rule looks at none.'),
  words: z.string().nullable().describe('The same in words.'),
  changed: z.strictObject({ at: Timestamp, how: z.enum(STUDIO_FACT_CHANGES), by: Name }).nullable().describe('The last change of the setting, when it was in this time or after it.'),
  proof: z.array(ProofSum),
  evidence: z.string().nullable().describe('The page of the Console with the events themselves, for whoever has a role there. Null: the Runtime does not let Studio know its address.'),
})
export type StudioPeriodRuleArea = z.infer<typeof StudioPeriodRuleArea>

export const StudioPeriodRule = z.strictObject({
  id: z.string(),
  place: z.string().describe('Where the rule stands in the standard.'),
  points: z.array(z.string()),
  url: z.string(),
  title: z.string(),
  asks: z.array(z.string()).describe('What is asked for, in our own words.'),
  here: z.string(),
  held_by: z.enum(['texts', 'program', 'person', 'days', 'fact', 'groups']).describe('Who can say whether it is kept.'),
  verdict: Verdict,
  why: z.string().nullable(),
  wanted: z.string().nullable().describe('What the setting has to be.'),
  is_own: z.boolean().describe('The number is one of the organization, because the standard names none.'),
  question: z.string().nullable(),
  answer: z.strictObject({ says: z.enum(['yes', 'no', 'not_ours']), words: z.string(), by: Name, at: Timestamp.nullable(), on: Day.nullable(), value: z.number().int().nullable() }).nullable(),
  proof: z.array(ProofSum),
  areas: z.array(StudioPeriodRuleArea).describe('Those with something wrong first.'),
  more_areas: Count.describe('Areas that are not named here.'),
  test: z.strictObject({ file: z.string(), name: z.string() }),
})
export type StudioPeriodRule = z.infer<typeof StudioPeriodRule>

export const StudioPeriodPoint = z.strictObject({
  id: z.string(), title: z.string(), list: z.enum(STUDIO_POINT_LISTS), verdict: Verdict.nullable().describe('Null: it has nothing to do with agents.'), rules: z.array(z.string()),
  answer: z.strictObject({ says: z.enum(['yes', 'no', 'not_ours']), words: z.string(), by: Name, at: Timestamp.nullable() }).nullable(),
})
export type StudioPeriodPoint = z.infer<typeof StudioPeriodPoint>

const Verdicts = z.strictObject(Object.fromEntries(STUDIO_PERIOD_VERDICTS.map((verdict) => [verdict, Count])) as Record<StudioPeriodVerdict, typeof Count>)
export const StudioPeriodSet = z.strictObject({
  id: z.string(),
  title: z.string(),
  law: z.string(),
  edition: z.number().int().min(1).describe('The edition of the set, as our program counts it.'),
  standard: z.string().nullable().describe('The edition of the standard itself.'),
  as_of: Day.describe('The day on which it was read.'),
  read_by: z.string(),
  lawyer: z.strictObject({ name: z.string(), on: Day }).nullable(),
  in_use: z.strictObject({ number: RulesNumber, at: Timestamp, by: Name, or_earlier: z.boolean() }).describe('The version with which it came into use. Days before it are no part of this report.'),
  first_day: Day.describe('The first day of this report on which it was in use.'),
  counts: Verdicts.describe('Rules.'),
  lists: z.strictObject(Object.fromEntries(STUDIO_POINT_LISTS.map((list) => [list, Count])) as Record<StudioPointList, typeof Count>).nullable().describe('Points of the standard, by who holds them. Null: a law, whose rules stand for themselves.'),
  rules: z.array(StudioPeriodRule),
  points: z.array(StudioPeriodPoint),
})
export type StudioPeriodSet = z.infer<typeof StudioPeriodSet>

export const StudioPeriodArea = z.strictObject({
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  is_there: z.boolean().describe('False: the settings of the Runtime do not have the area any more.'),
  kept_back: z.boolean().describe('The settings of the Runtime do not let Studio know any of it.'),
  first_day: Day.nullable().describe('The first day that counts for it. Null: none does.'),
  days: Count.describe('Days that somebody told as a whole.'),
  missing: z.array(z.strictObject({ from: Day, to: Day })).max(L.days).describe('Days of which nobody told, so nothing about them is proven.'),
  evidence: z.string().nullable(),
  check: z.string().describe('The command that looks through the whole record there.'),
})
export type StudioPeriodArea = z.infer<typeof StudioPeriodArea>

export const STUDIO_REQUEST_KINDS = ['know', 'copy', 'correct', 'delete', 'limit', 'no_sale', 'no_automation', 'explain'] as const
export const STUDIO_REQUEST_ANSWERS = ['done', 'partly', 'refused'] as const
/** A request of a person about their own data. Who it was is known in the area alone. */
export const StudioPeriodRequest = z.strictObject({
  runtime: z.string(),
  area: z.string(),
  number: z.number().int().min(1).describe('As the Console of the Runtime calls it.'),
  what: z.enum(STUDIO_REQUEST_KINDS),
  title: z.string(),
  laws: z.array(z.string()).describe('The sets by which it is answered.'),
  came: Day,
  due: Day.describe('By when the person had to have an answer.'),
  answered: Day.nullable(),
  answer: z.enum(STUDIO_REQUEST_ANSWERS).nullable(),
  done: Day.nullable().describe('When nothing of it was open any more: also what had to wait was deleted.'),
  late: z.boolean().describe('The answer came after its day, or its day is over without one.'),
})
export type StudioPeriodRequest = z.infer<typeof StudioPeriodRequest>
export const StudioPeriodRequests = z.strictObject({
  count: Count.describe('Requests that were open at some moment of this time.'),
  late: Count,
  open: Count.describe('Those without an answer at the end of this time.'),
  list: z.array(StudioPeriodRequest).max(L.requestsShown),
  more: Count.describe('Requests that are not named here.'),
  untold: Count.describe('More of them were noted or answered on days with very many, and nobody told their days.'),
})
export type StudioPeriodRequests = z.infer<typeof StudioPeriodRequests>

export const StudioRulesPeriod = z.strictObject({
  format: z.literal(STUDIO_RULES_PERIOD),
  made_at: Timestamp,
  made_by: Name,
  organization: z.strictObject({ id: Id, name: z.string() }),
  runtime: z.string().nullable().describe('The report is about this Runtime alone. Null: about all of them.'),
  from: Day,
  to: Day,
  last_whole_day: Day.nullable().describe('The last day of this time that is over everywhere. What is told of the days after it is how it stands until now. Null: none is over yet.'),
  notes: z.array(z.string()),
  version: z.strictObject({ number: RulesNumber, digest: Digest, key: z.string(), signed_at: Timestamp }).describe('The last version of the content rules that held in this time. The report is about its sets and its answers.'),
  versions: z.array(z.strictObject({ number: RulesNumber, signed_at: Timestamp, digest: Digest, written_by: z.array(Name), reason: z.string(), approved_by: Name, approved_at: Timestamp, approved_words: z.string(), sets: z.array(z.string()) }))
    .describe('Each version that held at some moment of this time, the newest first.'),
  sets: z.array(StudioPeriodSet),
  areas: z.array(StudioPeriodArea),
  projects: z.array(StudioRuleSetProject.omit({ id: true })),
  requests: StudioPeriodRequests.nullable().describe('What people asked about their own data. Null: no set of this report is a law that gives them this right.'),
})
export type StudioRulesPeriod = z.infer<typeof StudioRulesPeriod>

const SetIds = z.string().regex(/^[a-z][a-z0-9-]{0,39}(?:,[a-z][a-z0-9-]{0,39}){0,19}$/, 'is a list of sets with a comma between two')
/** `sets`: ids with a comma between two. Left out: every set of the version. `runtime`: only its areas. Both days count, in the time zone of each area. */
const PeriodQuery = z.strictObject({ sets: SetIds.optional(), from: Day, to: Day, runtime: Id.optional() })
export type StudioRulesPeriodQuery = z.infer<typeof PeriodQuery>
/** `timeZone`: that of the times in a PDF. `separator`: what stands between two cells of a table, as the spreadsheet of this person reads it. */
const FileQuery = z.strictObject({ ...PeriodQuery.shape, format: z.enum(STUDIO_RULES_PERIOD_FORMATS), timeZone: TimeZone.optional(), separator: ForSpreadsheet })
export type StudioRulesPeriodFileQuery = z.infer<typeof FileQuery>

const REPORT = '/api/v1/orgs/:orgId/studio/content-rules/report'
const params = z.strictObject({ orgId: Id })

/** So far back a report can begin: what is older is not kept. */
export const STUDIO_RULES_PERIOD_DAYS_BACK = STUDIO_RUNTIME_LIMITS.proofDays
export const STUDIO_RULES_PERIOD_ROUTES = {
  'studio.contentRules.timeReport': defineRoute({ id: 'studio.contentRules.timeReport', method: 'GET', path: REPORT, params, query: PeriodQuery, response: StudioRulesPeriod, answerSeconds: L.reportSeconds, ...studioAudit }),
  'studio.contentRules.timeFile': defineRoute({
    id: 'studio.contentRules.timeFile', method: 'GET', path: `${REPORT}/file`, params, query: FileQuery,
    response: { kind: 'stream', contentTypes: ['application/pdf', 'text/csv', 'application/zip', 'application/json'] }, answerSeconds: L.reportSeconds, ...studioAudit,
  }),
} as const
