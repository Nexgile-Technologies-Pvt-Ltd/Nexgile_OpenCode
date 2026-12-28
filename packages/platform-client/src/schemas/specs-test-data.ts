/**
 * OLD-8 (#1953): the test data of a project, made in one of three ways (docs/specs/test-data.md).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-data                    specs.testData.list
 * POST   …/test-data                                                               specs.testData.create
 * GET    /api/v1/orgs/:orgId/test-data/:setId                                      specs.testData.get
 * PATCH  …/:setId                                                                  specs.testData.update
 * DELETE …/:setId                                                                  specs.testData.delete
 * GET    …/:setId/tables/:table/rows                                               specs.testData.rows
 * GET    …/:setId/download                                                         specs.testData.download
 * PUT    …/:setId/plan                                                             specs.testData.setPlan
 * PUT    …/:setId/decisions                                                        specs.testData.decide
 * POST   …/:setId/keep                                                             specs.testData.keep
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/test-data                          specs.testData.ofCase
 * PUT    /api/v1/orgs/:orgId/test-cases/:caseId/test-data                          specs.testData.setOfCase
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/test-data/download                 specs.testData.downloadOfCase
 *
 * - **Made up** (`made_up`): a plan names the tables, their columns and the rules (`TestDataPlan`). Rows are made from it, for each
 *   limit of a rule those that meet it, lie on it and just miss it; the same plan and seed give the same rows. It is a `draft`
 *   until a person keeps it.
 * - **Made harmless** (`harmless`): CSV files are uploaded and read, and a person decides for each column what is done with it
 *   (`TEST_DATA_COLUMN_RULES`). What a check still finds stops it; small groups of people are listed. The files are deleted when the
 *   set is kept or deleted, at the latest 24 hours after they came.
 * - **Real** (`real`): an owner of the organisation says why and until when, and only when the organisation allows real data at all
 *   (off at the start). The rows are deleted after that day.
 *
 * No answer says a value of a file before a person kept what was made of it: kinds, counts and headings only.
 *
 * Everyone who reads the project's tests reads and downloads a set once it is `ready`, unless it is for editors only (`usedBy`); those
 * who write tests see the others too. A person decides, keeps and deletes in the web app; a program with a token can make a draft of
 * made-up rows. Whether real data is allowed at all is `orgs.realTestData.*`. While the kill switch `specs.test_data` is off, sets can
 * be read and deleted, and nothing is made (403 `feature_disabled`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { PERSONAL_DATA_KINDS } from './personal-data.ts'

export const TEST_DATA_WAYS = ['made_up', 'harmless', 'real'] as const
export type TestDataWay = (typeof TEST_DATA_WAYS)[number]

/**
 * - `draft`: made-up rows that nobody kept yet.
 * - `uploading`, `reading`: the files are on their way, or being read.
 * - `deciding`: a person decides about the columns.
 * - `working`: the rows are made harmless and checked.
 * - `stopped`: the check found something; the decisions must change.
 * - `checked`: nothing was found; a person looks at the small groups and keeps the set.
 * - `ready`: tests can use it.
 * - `failed`: the files could not be read, or are gone.
 */
export const TEST_DATA_STATES = ['draft', 'uploading', 'reading', 'deciding', 'working', 'stopped', 'checked', 'ready', 'failed'] as const
export type TestDataState = (typeof TEST_DATA_STATES)[number]

export const TEST_DATA_FAILURES = ['upload_rejected', 'upload_stopped', 'not_a_table', 'no_rows', 'too_many_rows', 'too_many_columns', 'damaged_row', 'too_slow', 'no_room', 'files_deleted', 'failed'] as const
export type TestDataFailure = (typeof TEST_DATA_FAILURES)[number]

const MiB = 1024 * 1024
export const TEST_DATA_LIMITS = {
  /** Sets of a project. */
  sets: 200,
  /** Tables of an uploaded set: a file each. */
  files: 10,
  /** Bytes of all files of a set. */
  bytes: 50 * MiB,
  /** Rows of all tables of an uploaded set. */
  rows: 500_000,
  columns: 200,
  nameChars: 100,
  reasonChars: 1_000,
  /** The least that says something. */
  reasonMinChars: 10,
  seedChars: 40,
  /** Days that real data is kept at most. */
  realDays: 90,
  /** Hours after which an uploaded file is gone, whatever happened. */
  originalHours: 24,
  /** Days after which a draft that nobody kept is gone. */
  draftDays: 7,
  /** Rows of one page, and rows that a test case names. */
  page: 100,
  caseRows: 50,
  /** Sets that one person begins in an hour. */
  setsPerHour: 60,
  /** Fewer people than this with the same values are a small group. */
  smallGroup: 5,
  /** Small groups that are listed. */
  groupsListed: 50,
} as const

const oneLine = (max: number) =>
  z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Count = z.number().int().min(0)
/** A cell as it is shown; a longer one is cut in the page, never in the file. */
const Cell = z.string().max(2_000)

// ---- what a column holds, and what is done with it ----

export const TEST_DATA_COLUMN_KINDS = [...PERSONAL_DATA_KINDS, 'number', 'date', 'code', 'list', 'text', 'empty'] as const
export type TestDataColumnKind = (typeof TEST_DATA_COLUMN_KINDS)[number]

/**
 * - `keep`: the values stay as they are.
 * - `mix`: the values of the column change places among the rows.
 * - `replace`: made-up values of the same shape; the same value gets the same one in all tables.
 * - `shift`: all dates of one person move by the same number of days.
 * - `round`: a number to the nearest 10, a date to the first of its month.
 * - `remove`: the column is empty afterwards.
 */
export const TEST_DATA_COLUMN_RULES = ['keep', 'mix', 'replace', 'shift', 'round', 'remove'] as const
export type TestDataColumnRule = (typeof TEST_DATA_COLUMN_RULES)[number]

export const TEST_DATA_NUMBER_STEPS = [1, 5, 10, 50, 100, 500, 1_000, 5_000, 10_000, 100_000] as const
export const TEST_DATA_DATE_STEPS = ['month', 'year'] as const
export const TestDataStep = z.union([z.literal(TEST_DATA_NUMBER_STEPS), z.enum(TEST_DATA_DATE_STEPS)])
export type TestDataStep = z.infer<typeof TestDataStep>

const At = z.number().int().min(0).max(TEST_DATA_LIMITS.columns)
export const TestDataColumn = z.strictObject({
  name: z.string().max(100),
  kind: z.enum(TEST_DATA_COLUMN_KINDS),
  /** How a date is written: `DD.MM.YYYY`. */
  format: z.string().max(20).nullable(),
  /** Rows that have a value, and how many different ones there are. */
  filled: Count,
  distinct: Count,
  /** Each row has one of its own. */
  isKey: z.boolean(),
  /** The column whose values these are: a customer's number in the table of policies. Both get the same rule. */
  link: z.strictObject({ table: At, column: At }).nullable(),
  rules: z.array(z.enum(TEST_DATA_COLUMN_RULES)).min(1),
  proposal: z.enum(TEST_DATA_COLUMN_RULES),
  /** Others can know it about somebody (age, town, job): it counts in the search for small groups. */
  known: z.boolean(),
})
export type TestDataColumn = z.infer<typeof TestDataColumn>

export const TestDataTableFacts = z.strictObject({
  name: z.string().max(100),
  rows: Count,
  /** The column that says whose row it is; null when nothing does: then the dates of all rows move by the same number of days. */
  person: At.nullable(),
  columns: z.array(TestDataColumn).max(TEST_DATA_LIMITS.columns),
})
export type TestDataTableFacts = z.infer<typeof TestDataTableFacts>

export const TestDataTableDecisions = z.strictObject({
  person: At.nullable(),
  columns: z
    .array(
      z.strictObject({
        rule: z.enum(TEST_DATA_COLUMN_RULES),
        /** Of `round`. */
        step: TestDataStep.nullable().default(null),
        known: z.boolean(),
      }),
    )
    .min(1)
    .max(TEST_DATA_LIMITS.columns),
})
export type TestDataTableDecisions = z.infer<typeof TestDataTableDecisions>

/** Why the decisions about the columns do not fit together: said with the place of the column (422 `invalid_test_data`, `details.problems`). */
export const TEST_DATA_DECISION_PROBLEMS = ['columns', 'rule', 'step', 'person', 'linked'] as const
export type TestDataDecisionProblem = (typeof TEST_DATA_DECISION_PROBLEMS)[number]

export const TestDataChecks = z.strictObject({
  /** Personal data that is still there: where, of which kind and how often. */
  found: z.array(z.strictObject({ table: At, column: At, kind: z.enum(PERSONAL_DATA_KINDS), count: Count })).max(1_000),
  /** Values of a column that was replaced or removed, seen in another one. */
  originals: z.array(z.strictObject({ table: At, column: At, from: z.strictObject({ table: At, column: At }), count: Count })).max(1_000),
  /** For each table with columns that others can know: groups of fewer than five with the same values in them. */
  groups: z
    .array(
      z.strictObject({
        table: At,
        columns: z.array(At).max(TEST_DATA_LIMITS.columns),
        /** Whether people were counted, or rows. */
        counts: z.enum(['people', 'rows']),
        groups: Count,
        size: Count,
        listed: z.array(z.strictObject({ values: z.array(Cell).max(TEST_DATA_LIMITS.columns), count: Count })).max(TEST_DATA_LIMITS.groupsListed),
      }),
    )
    .max(TEST_DATA_LIMITS.files),
})
export type TestDataChecks = z.infer<typeof TestDataChecks>

// ---- the plan of made-up rows ----

/** As `@nexgile/shared/test-data`, which this package cannot import; a test of platform-api holds them equal. */
export const TEST_DATA_PLAN_COLUMN_TYPES = ['id', 'link', 'whole', 'decimal', 'date', 'choice', 'text', 'name', 'email', 'phone', 'street', 'city', 'postcode', 'iban'] as const
export const TEST_DATA_COMPARISONS = ['over', 'at_least', 'at_most', 'under', 'equal', 'not_equal', 'empty', 'filled'] as const
export const TEST_DATA_PLAN_LIMITS = {
  tables: 12,
  columns: 60,
  rules: 50,
  conditions: 8,
  exceptions: 5,
  values: 50,
  nameChars: 60,
  valueChars: 200,
  outcomeChars: 120,
  ruleChars: 1_000,
  perRow: 50,
  rows: 5_000,
  more: 50,
  decimals: 6,
  number: 1_000_000_000_000,
} as const
const P = TEST_DATA_PLAN_LIMITS

const PlanName = oneLine(P.nameChars)
const PlanValue = z.union([z.string().max(P.valueChars), z.number().min(-P.number).max(P.number)])
const Outcome = oneLine(P.outcomeChars)

export const TestDataPlanColumn = z.strictObject({
  name: PlanName,
  type: z.enum(TEST_DATA_PLAN_COLUMN_TYPES),
  /** Of an `id`: `P-000` gives P-001, P-002 and so on. */
  shape: oneLine(40).optional(),
  /** Of a `link`: the table whose id it holds. */
  table: PlanName.optional(),
  /** Of `whole`, `decimal` and `date` (`2020-01-31`): the usual values. */
  from: PlanValue.optional(),
  to: PlanValue.optional(),
  decimals: z.number().int().min(0).max(P.decimals).optional(),
  /** Of a `choice`: its values; of a `text`: examples. */
  values: z.array(oneLine(P.valueChars)).max(P.values).optional(),
  mayBeEmpty: z.boolean().optional(),
})
export const TestDataPlanCondition = z.strictObject({
  /** The table that the rule's table links to, when the column is there. */
  table: PlanName.optional(),
  column: PlanName,
  /** Of a date: the days, or full years, from it to the plan's `day`. */
  since: z.enum(['days', 'years']).optional(),
  is: z.enum(TEST_DATA_COMPARISONS),
  value: PlanValue.optional(),
})
const Conditions = z.array(TestDataPlanCondition).min(1).max(P.conditions)
export const TestDataPlanRule = z.strictObject({
  text: z.string().trim().min(1).max(P.ruleChars),
  /** Its id in the feature document: `BR-4117`. */
  ref: oneLine(P.nameChars).optional(),
  table: PlanName,
  when: Conditions,
  then: Outcome,
  unless: z.array(z.strictObject({ when: Conditions, then: Outcome })).max(P.exceptions).optional(),
  otherwise: Outcome,
})
export const TestDataPlanTable = z.strictObject({
  name: PlanName,
  columns: z.array(TestDataPlanColumn).min(1).max(P.columns),
  /** So many rows for each row of a table that this one links to. */
  each: z.strictObject({ table: PlanName, from: z.number().int().min(0).max(P.perRow), to: z.number().int().min(0).max(P.perRow) }).optional(),
  rows: z.number().int().min(0).max(P.rows).optional(),
})
export const TestDataPlan = z.strictObject({
  /** The day on which the rows are looked at. */
  day: z.iso.date(),
  tables: z.array(TestDataPlanTable).min(1).max(P.tables),
  rules: z.array(TestDataPlanRule).max(P.rules),
  /** More rows like the one that has this id, as a person asked for them. */
  more: z.array(z.strictObject({ table: PlanName, id: oneLine(P.nameChars), rows: z.number().int().min(1).max(P.more) })).max(100).optional(),
})
export type TestDataPlan = z.infer<typeof TestDataPlan>

/** What a row of a made-up set is for. */
export const TestDataCase = z.strictObject({
  /** The rule by its place in the plan. */
  rule: Count,
  side: z.enum(['over', 'at', 'under', 'equal', 'other', 'ordinary', 'empty']),
  /** The column that stands beside the limit; null for an ordinary row. */
  column: z.string().max(P.nameChars).nullable(),
  limit: z.string().max(P.valueChars).nullable(),
  /** It is about an exception of the rule, by its place. */
  exception: Count.nullable(),
  outcome: z.enum(['then', 'otherwise', 'unless', 'unknown']),
  /** What should happen; null when nobody knows, since a field is empty. */
  expected: z.string().max(P.outcomeChars).nullable(),
  /** The values that the rule reads, as it counts them (days, not the date). */
  reads: z.array(z.strictObject({ column: z.string().max(P.nameChars), since: z.enum(['days', 'years']).nullable(), value: z.string().max(P.valueChars).nullable() })).max(100),
  isMore: z.boolean(),
  /** How many rows of the tables that link to this one are the row's own. */
  related: z.array(z.strictObject({ table: z.string().max(P.nameChars), rows: Count })).max(P.tables).optional(),
})
export type TestDataCase = z.infer<typeof TestDataCase>

// ---- a set ----

/** Who may read, download and use a set: everybody of the project, or those who edit its tests. */
export const TEST_DATA_USED_BY = ['project', 'editors'] as const
export type TestDataUsedBy = (typeof TEST_DATA_USED_BY)[number]

const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const Day = z.iso.date()

export const TestDataTable = z.strictObject({
  name: z.string().max(100),
  columns: z.array(z.string().max(100)).max(TEST_DATA_LIMITS.columns),
  rows: Count,
})
export type TestDataTable = z.infer<typeof TestDataTable>

export const TestDataSet = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(TEST_DATA_LIMITS.nameChars),
  way: z.enum(TEST_DATA_WAYS),
  state: z.enum(TEST_DATA_STATES),
  usedBy: z.enum(TEST_DATA_USED_BY),
  /** The day after which the set is deleted; always there for real data. */
  keepUntil: Day.nullable(),
  /** The tables that have rows by now. */
  tables: z.array(TestDataTable).max(P.tables),
  rows: Count,
  /** Test cases that use rows of it. */
  cases: Count,
  createdBy: Person.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  version: z.number().int().min(1),
})
export type TestDataSet = z.infer<typeof TestDataSet>

export const TestDataSetDetail = TestDataSet.extend({
  /** Of made-up rows. */
  plan: TestDataPlan.nullable(),
  seed: z.string().max(TEST_DATA_LIMITS.seedChars).nullable(),
  /** Of an uploaded set: what its columns hold, what was decided, and what the check found. */
  facts: z.array(TestDataTableFacts).max(TEST_DATA_LIMITS.files).nullable(),
  decisions: z.array(TestDataTableDecisions).max(TEST_DATA_LIMITS.files).nullable(),
  checks: TestDataChecks.nullable(),
  failure: z.strictObject({ code: z.enum(TEST_DATA_FAILURES), table: z.string().max(100).nullable(), row: Count.nullable() }).nullable(),
  /** Why real data is here. */
  reason: z.string().max(TEST_DATA_LIMITS.reasonChars).nullable(),
  /** The uploaded files: when they are deleted at the latest, or when they were. Both null for made-up rows. */
  filesDeletedBy: Timestamp.nullable(),
  filesDeletedAt: Timestamp.nullable(),
  keptBy: Person.nullable(),
  keptAt: Timestamp.nullable(),
  /** What the caller may do with it now. */
  may: z.strictObject({ edit: z.boolean(), delete: z.boolean() }),
})
export type TestDataSetDetail = z.infer<typeof TestDataSetDetail>

export const TestDataSetList = z.strictObject({
  items: z.array(TestDataSet).max(TEST_DATA_LIMITS.sets * 2),
  /** False while the kill switch is off. */
  enabled: z.boolean(),
  /** Whether the caller may make sets, and whether they may bring real data in: an owner, where the organisation allows it. */
  mayWrite: z.boolean(),
  /** Whether the caller may delete the sets of others too. */
  mayManage: z.boolean(),
  real: z.enum(['allowed', 'off', 'owners_only']),
})
export type TestDataSetList = z.infer<typeof TestDataSetList>

export const TestDataName = oneLine(TEST_DATA_LIMITS.nameChars)
export const TestDataSeed = oneLine(TEST_DATA_LIMITS.seedChars)
/** It is read by others and written to the audit log. */
export const TestDataReason = z.string().trim().min(TEST_DATA_LIMITS.reasonMinChars).max(TEST_DATA_LIMITS.reasonChars)

const TestDataFile = z.strictObject({
  /** What the table is called: the file's name without its ending. */
  table: oneLine(100),
  sizeBytes: z.number().int().min(1).max(TEST_DATA_LIMITS.bytes),
  /** Of the file, in small hex letters. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** The first row holds the names of the columns. */
  hasHeadings: z.boolean().default(true),
})
const Files = z.array(TestDataFile).min(1).max(TEST_DATA_LIMITS.files)

export const CreateTestDataBody = z.discriminatedUnion('way', [
  z.strictObject({ way: z.literal('made_up'), name: TestDataName, plan: TestDataPlan, seed: TestDataSeed.optional(), usedBy: z.enum(TEST_DATA_USED_BY).default('project') }),
  z.strictObject({ way: z.literal('harmless'), name: TestDataName, files: Files, usedBy: z.enum(TEST_DATA_USED_BY).default('project'), keepUntil: Day.nullable().default(null) }),
  z.strictObject({ way: z.literal('real'), name: TestDataName, files: Files, usedBy: z.enum(TEST_DATA_USED_BY).default('editors'), keepUntil: Day, reason: TestDataReason }),
])
export type CreateTestDataBody = z.input<typeof CreateTestDataBody>

export const TestDataUpload = z.strictObject({
  table: z.string().max(100),
  /** The object to complete once the bytes are sent (`objects.complete`). */
  objectId: Id,
  url: z.string().max(8192),
  method: z.literal('PUT'),
  headers: z.record(z.string().max(100), z.string().max(1024)),
  expiresAt: Timestamp,
})
export type TestDataUpload = z.infer<typeof TestDataUpload>

export const CreatedTestData = z.strictObject({ set: TestDataSetDetail, uploads: z.array(TestDataUpload).max(TEST_DATA_LIMITS.files) })
export type CreatedTestData = z.infer<typeof CreatedTestData>

const Version = z.number().int().min(1)
export const UpdateTestDataBody = z.strictObject({
  version: Version,
  name: TestDataName.optional(),
  usedBy: z.enum(TEST_DATA_USED_BY).optional(),
  keepUntil: Day.nullable().optional(),
})
export type UpdateTestDataBody = z.input<typeof UpdateTestDataBody>

export const SetTestDataPlanBody = z.strictObject({ version: Version, plan: TestDataPlan, seed: TestDataSeed.optional() })
export type SetTestDataPlanBody = z.input<typeof SetTestDataPlanBody>
export const DecideTestDataBody = z.strictObject({ version: Version, decisions: z.array(TestDataTableDecisions).min(1).max(TEST_DATA_LIMITS.files) })
export type DecideTestDataBody = z.input<typeof DecideTestDataBody>
export const KeepTestDataBody = z.strictObject({ version: Version })

export const TestDataRowsQuery = z.strictObject({
  /** The first row, from 0. */
  from: z.coerce.number().int().min(0).max(TEST_DATA_LIMITS.rows).default(0),
  limit: z.coerce.number().int().min(1).max(TEST_DATA_LIMITS.page).default(50),
})
export const TestDataRow = z.strictObject({
  /** From 0, the same as long as the set is there. */
  number: Count,
  cells: z.array(Cell).max(TEST_DATA_LIMITS.columns),
  /** Of a made-up set: what the row is for, for each rule that it is made for. */
  case: TestDataCase.nullable(),
})
export type TestDataRow = z.infer<typeof TestDataRow>
export const TestDataRows = z.strictObject({ table: TestDataTable, items: z.array(TestDataRow).max(TEST_DATA_LIMITS.page), next: Count.nullable() })
export type TestDataRows = z.infer<typeof TestDataRows>

export const TestDataDownloadQuery = z.strictObject({ format: z.enum(['csv', 'sql']), table: z.coerce.number().int().min(0).max(P.tables).optional() })

const CaseRows = z.array(z.strictObject({ setId: Id, table: z.number().int().min(0).max(P.tables), rows: z.array(Count).min(1).max(TEST_DATA_LIMITS.caseRows) })).max(10)
export const TestCaseDataBody = z.strictObject({
  items: CaseRows,
  /** What the case named when the caller read it: somebody else's change meanwhile is a 409 `conflict` then, and not lost. */
  was: CaseRows.optional(),
})
export type TestCaseDataBody = z.input<typeof TestCaseDataBody>
export const TestCaseData = z.strictObject({
  items: z
    .array(
      z.strictObject({
        setId: Id,
        setName: z.string().max(TEST_DATA_LIMITS.nameChars),
        way: z.enum(TEST_DATA_WAYS),
        keepUntil: Day.nullable(),
        table: z.number().int().min(0).max(P.tables),
        tableName: z.string().max(100),
        columns: z.array(z.string().max(100)).max(TEST_DATA_LIMITS.columns),
        rows: z.array(TestDataRow).max(TEST_DATA_LIMITS.caseRows),
      }),
    )
    .max(10),
  mayWrite: z.boolean(),
})
export type TestCaseData = z.infer<typeof TestCaseData>
/** The rows of a case as a file: SQL for all of them, CSV for one entry of `items` by its place. */
export const TestCaseDataDownloadQuery = z.strictObject({ format: z.enum(['csv', 'sql']), item: z.coerce.number().int().min(0).max(10).optional() })

// ---- routes ----

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SetParams = z.strictObject({ orgId: Id, setId: Id })
const CaseParams = z.strictObject({ orgId: Id, caseId: Id })
const read = { auth: 'session_or_token', scopes: ['specs:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['specs:write'], scope: 'org' } as const
const person = { auth: 'session', scope: 'org' } as const
const SET = '/api/v1/orgs/:orgId/test-data/:setId'

export const SPECS_TEST_DATA_ROUTES = {
  'specs.testData.list': defineRoute({ id: 'specs.testData.list', method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-data', params: ProjectParams, response: TestDataSetList, ...read }),
  'specs.testData.create': defineRoute({
    id: 'specs.testData.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-data',
    params: ProjectParams,
    body: CreateTestDataBody,
    response: CreatedTestData,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes: 1024 * 1024,
    ...write,
  }),
  'specs.testData.get': defineRoute({ id: 'specs.testData.get', method: 'GET', path: SET, params: SetParams, response: TestDataSetDetail, ...read }),
  'specs.testData.update': defineRoute({ id: 'specs.testData.update', method: 'PATCH', path: SET, params: SetParams, body: UpdateTestDataBody, response: TestDataSetDetail, ...person }),
  'specs.testData.delete': defineRoute({ id: 'specs.testData.delete', method: 'DELETE', path: SET, params: SetParams, response: z.strictObject({}), ...person }),
  'specs.testData.rows': defineRoute({
    id: 'specs.testData.rows',
    method: 'GET',
    path: `${SET}/tables/:table/rows`,
    params: SetParams.extend({ table: z.coerce.number().int().min(0).max(P.tables) }),
    query: TestDataRowsQuery,
    response: TestDataRows,
    ...read,
  }),
  'specs.testData.download': defineRoute({
    id: 'specs.testData.download',
    method: 'GET',
    path: `${SET}/download`,
    params: SetParams,
    query: TestDataDownloadQuery,
    response: { kind: 'stream', contentTypes: ['text/csv', 'application/sql'] },
    ...read,
  }),
  'specs.testData.setPlan': defineRoute({ id: 'specs.testData.setPlan', method: 'PUT', path: `${SET}/plan`, params: SetParams, body: SetTestDataPlanBody, response: TestDataSetDetail, maxBodyBytes: 1024 * 1024, ...write }),
  'specs.testData.decide': defineRoute({ id: 'specs.testData.decide', method: 'PUT', path: `${SET}/decisions`, params: SetParams, body: DecideTestDataBody, response: TestDataSetDetail, ...person }),
  'specs.testData.keep': defineRoute({ id: 'specs.testData.keep', method: 'POST', path: `${SET}/keep`, params: SetParams, body: KeepTestDataBody, response: TestDataSetDetail, ...person }),
  'specs.testData.ofCase': defineRoute({ id: 'specs.testData.ofCase', method: 'GET', path: '/api/v1/orgs/:orgId/test-cases/:caseId/test-data', params: CaseParams, response: TestCaseData, ...read }),
  'specs.testData.setOfCase': defineRoute({ id: 'specs.testData.setOfCase', method: 'PUT', path: '/api/v1/orgs/:orgId/test-cases/:caseId/test-data', params: CaseParams, body: TestCaseDataBody, response: TestCaseData, ...write }),
  'specs.testData.downloadOfCase': defineRoute({
    id: 'specs.testData.downloadOfCase',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId/test-data/download',
    params: CaseParams,
    query: TestCaseDataDownloadQuery,
    response: { kind: 'stream', contentTypes: ['text/csv', 'application/sql'] },
    ...read,
  }),
} as const
