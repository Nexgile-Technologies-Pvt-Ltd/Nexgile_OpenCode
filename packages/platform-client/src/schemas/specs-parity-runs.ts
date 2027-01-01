/**
 * RPL-6: what the old and the new system of a parity plan answered differently on the same input, run by run
 * (docs/specs/parallel-runs.md). A customer compares the two with their own tools and sends the differences of a day. Each is an
 * expected one (a rule with its reason covers it), a known one (of a kind that somebody decided on), or a new one.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/runs                 specs.parityRuns.get         specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/runs                 specs.parityRuns.import      specs.document.edit (201; also with an API token)
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/runs/:runId          specs.parityRuns.delete      specs.document.edit
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/runs/:runId/rows     specs.parityRuns.rows        specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/run-decisions        specs.parityRuns.decide      specs.document.edit (a bug: tests.write too)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/run-rules            specs.parityRuns.addRule     specs.document.edit (201)
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/run-rules/:ruleId    specs.parityRuns.changeRule  specs.document.edit
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/run-rules/:ruleId    specs.parityRuns.deleteRule  specs.document.edit
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/run-goal             specs.parityRuns.setGoal     specs.document.edit
 *
 * The import takes CSV (`case`, `field`, `old`, `new`, `group`) or the same as JSON. Amounts are texts and are compared as
 * decimals. A column that looks like names or email addresses is refused with its name. The rows are kept for 90 days, the sums
 * for good. The same file for the same day counts once; another one for a day that has a run needs `replace`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, TABLE_FILE_CONTENT_TYPES, TABLE_FILE_FAULTS, Timestamp } from './common.ts'
import { TEST_BUG_LIMITS } from './specs-tests.ts'

export const PARITY_RUN_LIMITS = {
  /** Differences of one run (400 `too_many_rows`). */
  rows: 100_000,
  /** Bytes of one import. */
  bytes: 24 * 1024 * 1024,
  /** Fields one run names. */
  fields: 200,
  caseChars: 64,
  fieldChars: 120,
  valueChars: 200,
  groupChars: 100,
  /** Cases a run says it compared. */
  cases: 100_000_000,
  /** Days the rows are kept. */
  keepDays: 90,
  /** Expected differences of one plan (422 `limit_reached`, `parity_run_rules`). */
  rules: 200,
  /** Values on one side of a rule's list. */
  ruleValues: 200,
  /** Groups of cases a rule names. */
  ruleGroups: 50,
  reasonChars: 2_000,
  /** Patterns of values found anew in one run; what is left goes by its kind. */
  patterns: 200,
  /** Kinds of differences one plan keeps; more of them go by their kind only. */
  groups: 5_000,
  /** Kinds of differences one decision is for. */
  decided: 50,
  /** Runs, and kinds of differences of each sort, one answer lists. */
  runsListed: 100,
  groupsListed: 300,
  /** Groups of cases listed with a kind of difference. */
  factsListed: 5,
  /** Rows of one page. */
  rowsPage: 50,
  /** The most runs in a row a team can ask for. */
  goal: 365,
  /** The agent's sentence. */
  suggestionChars: 500,
} as const

/** The same lists as `@nexgile/spec-model/run-differences`. */
export const RUN_DIFFERENCE_KINDS = ['emptied', 'filled', 'to_zero', 'from_zero', 'larger', 'smaller', 'date', 'text'] as const

/**
 * `open`: nobody decided. `unknown`: somebody looked and does not know yet; it counts as not decided. `expected`: a rule covers it.
 * `new_wrong`: the new system is wrong, with a bug. `old_wrong`: the old system was wrong, the new one is right.
 */
export const RUN_GROUP_STATES = ['open', 'unknown', 'expected', 'new_wrong', 'old_wrong'] as const
export type RunGroupState = (typeof RUN_GROUP_STATES)[number]
/**
 * Why a kind that was decided is open again: its rule ended, the bug is resolved and the difference is still there, or the open point
 * about the old system's rule was answered with "it stays as it is".
 */
export const RUN_GROUP_AGAIN = ['rule_over', 'bug_resolved', 'rule_stays'] as const
export type RunGroupAgain = (typeof RUN_GROUP_AGAIN)[number]

/** What the activity and the audit log say about a change (`specs.parity_runs.changed`). */
export const PARITY_RUN_CHANGES = ['imported', 'replaced', 'run_deleted', 'decided', 'rule_added', 'rule_changed', 'rule_deleted', 'goal_set', 'suggested'] as const
export type ParityRunChange = (typeof PARITY_RUN_CHANGES)[number]

/** Why a request is refused (409 `conflict`, `details.reason`): the day has another run already. */
export const PARITY_RUN_REFUSALS = ['parity_run_exists'] as const
/**
 * What is wrong with a file (400 `validation_failed`; `details` has the reason, and the name of the column or the line, never a value):
 * no table or JSON of the form (`not_a_table`), nothing in it (`too_large` is 413), a column that is needed is missing or there twice, one that is not
 * known, a column or field that looks like names or email addresses, a value that is too long, a case without a key or with one
 * that is no number or code, a long number that a spreadsheet has rounded, a line with too many or too few cells, more differences or fields than one run may have, more
 * cases with a difference than cases compared, JSON with a number in place of a text.
 */
export const PARITY_RUN_FAULTS = [
  ...TABLE_FILE_FAULTS,
  'not_a_table',
  'column_missing',
  'column_twice',
  'column_unknown',
  'personal_data',
  'too_long',
  'case_key',
  'rounded',
  'field_missing',
  'cells',
  'characters',
  'not_text',
  'too_many_rows',
  'too_many_fields',
  'cases_too_few',
] as const
export type ParityRunFault = (typeof PARITY_RUN_FAULTS)[number]
export const PARITY_RUN_COLUMNS = ['case', 'field', 'old', 'new', 'group'] as const
export type ParityRunColumn = (typeof PARITY_RUN_COLUMNS)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) => z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const cell = (max: number) => z.string().trim().max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' })
// eslint-disable-next-line no-control-regex
const TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !TEXT_CONTROLS.test(v), { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** From 2000 to 2099, so that a mistyped year is seen. */
const Day = z.iso.date().refine((d) => d >= '2000-01-01' && d < '2100-01-01', { message: 'must be between 2000 and 2099' })
const Amount = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/, { message: 'must be an amount such as 0.05' }).refine((v) => /[1-9]/.test(v), { message: 'must be more than 0' })
const Count = z.number().int().min(0)
const Person = z.strictObject({ id: Id, name: z.string().nullable() }).nullable()
const distinct = (list: readonly string[]) => new Set(list).size === list.length

/** What has to be true of the two values. In a list, an empty text stands for no value; a side without a list takes every value. */
export const RunRuleWhen = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('rounded'), places: z.number().int().min(0).max(6) }),
  z.strictObject({ kind: z.literal('below'), amount: Amount }),
  /** The new value is 0 (`from_zero`: the old one), and the other is below the amount. */
  z.strictObject({ kind: z.enum(['to_zero', 'from_zero']), amount: Amount }),
  z.strictObject({
    kind: z.literal('values'),
    old: z.array(cell(PARITY_RUN_LIMITS.valueChars)).min(1).max(PARITY_RUN_LIMITS.ruleValues).refine(distinct, { message: 'names one twice' }).nullable(),
    new: z.array(cell(PARITY_RUN_LIMITS.valueChars)).min(1).max(PARITY_RUN_LIMITS.ruleValues).refine(distinct, { message: 'names one twice' }).nullable(),
  }),
  /** Both are the same date, written in another way. */
  z.strictObject({ kind: z.literal('date') }),
  z.strictObject({ kind: z.literal('any') }),
])
export type RunRuleWhen = z.infer<typeof RunRuleWhen>

const RuleFields = {
  field: line(PARITY_RUN_LIMITS.fieldChars),
  when: RunRuleWhen,
  /** Only for cases of these groups; null: for all. */
  groups: z.array(line(PARITY_RUN_LIMITS.groupChars)).min(1).max(PARITY_RUN_LIMITS.ruleGroups).refine(distinct, { message: 'names one twice' }).nullable(),
  reason: text(PARITY_RUN_LIMITS.reasonChars),
  /** The item of the parity list it belongs to. */
  itemId: Id.nullable(),
  /** The last day it holds. */
  until: Day.nullable(),
}
/** A rule that would take every difference of a field hides new ones. */
const narrow = (r: { when?: RunRuleWhen | undefined; groups?: readonly string[] | null | undefined }) =>
  r.when === undefined || r.groups !== null || (r.when.kind !== 'any' && !(r.when.kind === 'values' && r.when.old === null && r.when.new === null))
const NARROW = { path: ['groups'], message: 'is needed for a rule that takes every value' }

export const AddRunRuleBody = z.strictObject(RuleFields).refine(narrow, NARROW)
export type AddRunRuleBody = z.infer<typeof AddRunRuleBody>
/** `when` and `groups` go together. */
export const ChangeRunRuleBody = z
  .strictObject({ version: z.number().int().min(1), when: RuleFields.when, groups: RuleFields.groups, reason: RuleFields.reason, itemId: RuleFields.itemId, until: RuleFields.until })
  .refine(narrow, NARROW)
export type ChangeRunRuleBody = z.infer<typeof ChangeRunRuleBody>

export const RunRule = z.strictObject({
  id: Id,
  version: z.number().int().min(1),
  field: z.string().max(PARITY_RUN_LIMITS.fieldChars),
  when: RunRuleWhen,
  groups: z.array(z.string().max(PARITY_RUN_LIMITS.groupChars)).nullable(),
  reason: z.string().max(PARITY_RUN_LIMITS.reasonChars),
  /** The item, with the names the plan shows. */
  item: z.strictObject({ id: Id, name: z.string().max(4_000).nullable() }).nullable(),
  until: z.iso.date().nullable(),
  by: Person,
  at: Timestamp,
  /** Its differences in the newest run. */
  rows: Count,
})
export type RunRule = z.infer<typeof RunRule>

export const RunPattern = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pair'), old: z.string().max(PARITY_RUN_LIMITS.valueChars).nullable(), new: z.string().max(PARITY_RUN_LIMITS.valueChars).nullable() }),
  z.strictObject({ kind: z.literal('by'), by: z.string().max(60) }),
  ...RUN_DIFFERENCE_KINDS.map((kind) => z.strictObject({ kind: z.literal(kind) })),
])
export type RunPattern = z.infer<typeof RunPattern>

/** What a kind of difference is about in one run: the groups of cases with their numbers, and the rule that would cover it. */
export const RunGroupFacts = z.strictObject({
  /** The largest first; null: cases without a group. */
  groups: z.array(z.strictObject({ name: z.string().max(PARITY_RUN_LIMITS.groupChars).nullable(), rows: Count })).max(PARITY_RUN_LIMITS.factsListed),
  /** Of all of them. */
  groupsInAll: Count,
  fits: z.strictObject({ when: RunRuleWhen, groups: z.array(z.string().max(PARITY_RUN_LIMITS.groupChars)).nullable() }),
})
export type RunGroupFacts = z.infer<typeof RunGroupFacts>

export const RunSuggestion = z.strictObject({ state: z.enum(['expected', 'new_wrong', 'old_wrong', 'unknown']), reason: z.string().max(PARITY_RUN_LIMITS.suggestionChars), itemId: Id.nullable(), at: Timestamp })
export type RunSuggestion = z.infer<typeof RunSuggestion>

/** One kind of difference: a field and a pattern. */
export const RunGroup = z.strictObject({
  id: Id,
  version: z.number().int().min(1),
  field: z.string().max(PARITY_RUN_LIMITS.fieldChars),
  pattern: RunPattern,
  state: z.enum(RUN_GROUP_STATES),
  again: z.enum(RUN_GROUP_AGAIN).nullable(),
  note: z.string().max(PARITY_RUN_LIMITS.reasonChars).nullable(),
  bug: z.strictObject({ id: Id, number: z.number().int().min(1), resolved: z.boolean() }).nullable(),
  /** The rule that looks wrong (`OP-n` of the old project, RUL-4) which the old system was wrong about. `stays`: it was decided to stay as it is. */
  point: z.strictObject({ id: Id, number: z.number().int().min(1), stays: z.boolean() }).nullable(),
  by: Person,
  at: Timestamp.nullable(),
  /** The first and the last run it was in. */
  firstDay: z.iso.date(),
  lastDay: z.iso.date(),
  /** The run `rows`, `cases` and `facts` are of: the last one it was in. Null once that run was deleted. */
  runId: Id.nullable(),
  rows: Count,
  cases: Count,
  facts: RunGroupFacts.nullable(),
  /** The agent's, for a person to use. */
  suggestion: RunSuggestion.nullable(),
})
export type RunGroup = z.infer<typeof RunGroup>

export const ParityRun = z.strictObject({
  id: Id,
  day: z.iso.date(),
  cases: Count,
  /** Cases without a difference. */
  equal: Count,
  /** Differences, and how many of them were expected, known or new when the run came: they add up. */
  rows: Count,
  expected: Count,
  known: Count,
  fresh: Count,
  /** Kinds of differences of this run that nobody decided on yet. */
  open: Count,
  by: Person,
  at: Timestamp,
  /** How often the day was sent again with other rows. */
  replaced: Count,
  /** Whether its rows are still there. */
  kept: z.boolean(),
})
export type ParityRun = z.infer<typeof ParityRun>

export const ParityRuns = z.strictObject({
  planId: Id,
  /** The kill switch `specs.parity_runs`. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  /** Whether the person may file a bug in the project. */
  mayFile: z.boolean(),
  /** The end condition: so many runs in a row without a new difference. */
  goal: z.number().int().min(1).max(PARITY_RUN_LIMITS.goal),
  /** How many there are, up to the newest, and since when. */
  quiet: z.strictObject({ count: Count, since: z.iso.date().nullable() }),
  /** The newest first; `runsInAll` counts all. */
  runs: z.array(ParityRun).max(PARITY_RUN_LIMITS.runsListed),
  runsInAll: Count,
  /** Kinds nobody decided on, the most differences first, and all that were decided on but by a rule. */
  open: z.array(RunGroup).max(PARITY_RUN_LIMITS.groupsListed),
  openInAll: Count,
  decided: z.array(RunGroup).max(PARITY_RUN_LIMITS.groupsListed),
  decidedInAll: Count,
  rules: z.array(RunRule).max(PARITY_RUN_LIMITS.rules),
})
export type ParityRuns = z.infer<typeof ParityRuns>

export const ParityRunRow = z.strictObject({
  n: z.number().int().min(1),
  case: z.string().max(PARITY_RUN_LIMITS.caseChars),
  field: z.string().max(PARITY_RUN_LIMITS.fieldChars),
  old: z.string().max(PARITY_RUN_LIMITS.valueChars).nullable(),
  new: z.string().max(PARITY_RUN_LIMITS.valueChars).nullable(),
  group: z.string().max(PARITY_RUN_LIMITS.groupChars).nullable(),
})
export type ParityRunRow = z.infer<typeof ParityRunRow>
/** `kept`: false once the rows are gone. */
export const ParityRunRows = z.strictObject({ kept: z.boolean(), items: z.array(ParityRunRow).max(PARITY_RUN_LIMITS.rowsPage), next: z.number().int().min(1).nullable() })
export type ParityRunRows = z.infer<typeof ParityRunRows>

export const ImportedRun = z.strictObject({
  run: ParityRun,
  /** The same file had been sent for this day: nothing changed. */
  already: z.boolean(),
  /** Rows whose two values are the same amount or the same words: they count as equal and are not kept. */
  same: Count,
})
export type ImportedRun = z.infer<typeof ImportedRun>

const targets = z
  .array(z.strictObject({ id: Id, version: z.number().int().min(1) }))
  .min(1)
  .max(PARITY_RUN_LIMITS.decided)
  .refine((list) => distinct(list.map((t) => t.id.toLowerCase())), { message: 'names one twice' })
/**
 * What a person decides on one or more kinds of differences. `expected` makes a rule for them (all of one field). `new_wrong` files a
 * bug, or names one the project has. `old_wrong` can name the open point about the rule. The others keep the reason; `open` takes a decision back.
 */
export const DecideRunGroupsBody = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('expected'), groups: targets, rule: AddRunRuleBody }),
  z.strictObject({
    state: z.literal('new_wrong'),
    groups: targets,
    note: text(PARITY_RUN_LIMITS.reasonChars).optional(),
    bug: z.union([
      z.strictObject({ title: line(TEST_BUG_LIMITS.titleChars), description: text(TEST_BUG_LIMITS.descriptionChars) }),
      z.strictObject({ number: z.number().int().min(1).max(999_999_999) }),
    ]),
  }),
  z.strictObject({
    state: z.literal('old_wrong'),
    groups: targets,
    note: text(PARITY_RUN_LIMITS.reasonChars),
    /** The open point about the rule the old system has wrong (`OP-n` of the plan's old project, of the kind `behaviour`). */
    point: z.number().int().min(1).max(999_999_999).optional(),
  }),
  z.strictObject({ state: z.literal('unknown'), groups: targets, note: text(PARITY_RUN_LIMITS.reasonChars) }),
  z.strictObject({ state: z.literal('open'), groups: targets }),
])
export type DecideRunGroupsBody = z.infer<typeof DecideRunGroupsBody>
/** `closed`: kinds that need no decision any more; `left`: differences of the chosen kinds that the new rule does not cover. */
export const DecidedRunGroups = z.strictObject({ runs: ParityRuns, closed: Count, left: Count, bug: z.strictObject({ id: Id, number: z.number().int().min(1) }).nullable() })
export type DecidedRunGroups = z.infer<typeof DecidedRunGroups>

export const SetRunGoalBody = z.strictObject({ goal: z.number().int().min(1).max(PARITY_RUN_LIMITS.goal) })
export type SetRunGoalBody = z.infer<typeof SetRunGoalBody>

const PlanParams = z.strictObject({ orgId: Id, projectId: Id, planId: Id })
const PLAN = '/api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PARITY_RUN_ROUTES = {
  'specs.parityRuns.get': defineRoute({ id: 'specs.parityRuns.get', method: 'GET', path: `${PLAN}/runs`, params: PlanParams, response: ParityRuns, ...session }),
  'specs.parityRuns.import': defineRoute({
    id: 'specs.parityRuns.import',
    method: 'POST',
    path: `${PLAN}/runs`,
    params: PlanParams,
    query: z.strictObject({
      day: Day,
      /** Cases compared, with and without a difference. */
      cases: z.coerce.number().int().min(0).max(PARITY_RUN_LIMITS.cases),
      /** How the file writes amounts: 4.90 or 4,90. */
      decimal: z.enum(['point', 'comma']).default('point'),
      replace: z.enum(['true', 'false']).default('false'),
    }),
    response: ImportedRun,
    status: 201,
    idempotency: { refuse: 'the day and the digest of the differences are the key: the same run again answers the one there is (already: true)' },
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    maxBodyBytes: PARITY_RUN_LIMITS.bytes,
    rawBody: { contentTypes: [...TABLE_FILE_CONTENT_TYPES, 'application/json'], timeoutSeconds: 120 },
  }),
  'specs.parityRuns.delete': defineRoute({ id: 'specs.parityRuns.delete', method: 'DELETE', path: `${PLAN}/runs/:runId`, params: PlanParams.extend({ runId: Id }), response: ParityRuns, ...session }),
  'specs.parityRuns.rows': defineRoute({
    id: 'specs.parityRuns.rows',
    method: 'GET',
    path: `${PLAN}/runs/:runId/rows`,
    params: PlanParams.extend({ runId: Id }),
    query: z.strictObject({ of: Id.optional(), after: z.coerce.number().int().min(0).max(PARITY_RUN_LIMITS.rows).optional() }),
    response: ParityRunRows,
    ...session,
  }),
  'specs.parityRuns.decide': defineRoute({ id: 'specs.parityRuns.decide', method: 'POST', path: `${PLAN}/run-decisions`, params: PlanParams, body: DecideRunGroupsBody, response: DecidedRunGroups, idempotency: 'supported', ...session }),
  'specs.parityRuns.addRule': defineRoute({ id: 'specs.parityRuns.addRule', method: 'POST', path: `${PLAN}/run-rules`, params: PlanParams, body: AddRunRuleBody, response: ParityRuns, status: 201, idempotency: 'supported', ...session }),
  'specs.parityRuns.changeRule': defineRoute({ id: 'specs.parityRuns.changeRule', method: 'PATCH', path: `${PLAN}/run-rules/:ruleId`, params: PlanParams.extend({ ruleId: Id }), body: ChangeRunRuleBody, response: ParityRuns, ...session }),
  'specs.parityRuns.deleteRule': defineRoute({ id: 'specs.parityRuns.deleteRule', method: 'DELETE', path: `${PLAN}/run-rules/:ruleId`, params: PlanParams.extend({ ruleId: Id }), response: ParityRuns, ...session }),
  'specs.parityRuns.setGoal': defineRoute({ id: 'specs.parityRuns.setGoal', method: 'PUT', path: `${PLAN}/run-goal`, params: PlanParams, body: SetRunGoalBody, response: ParityRuns, ...session }),
} as const
