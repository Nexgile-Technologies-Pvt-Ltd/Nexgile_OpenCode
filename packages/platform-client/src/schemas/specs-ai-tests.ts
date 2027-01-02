/**
 * The test sets of features that use AI (DSI-7, #1103, docs/specs/ai-features.md): a list of cases that somebody wrote down
 * before, in versions, and what came out of each run of it. Nexgile runs no model: the customer's own program does, and
 * its results are imported.
 *
 * GET    …/spec-projects/:projectId/ai-test-sets                                   specs.aiTestSets.list          tests.read
 * POST   …/spec-projects/:projectId/ai-test-sets/imports                           specs.aiTestSets.import        tests.write
 * GET    …/spec-projects/:projectId/ai-test-sets/:setId                            specs.aiTestSets.get           tests.read
 * PATCH  …/spec-projects/:projectId/ai-test-sets/:setId                            specs.aiTestSets.rename        tests.write
 * DELETE …/spec-projects/:projectId/ai-test-sets/:setId                            specs.aiTestSets.remove        tests.manage
 * GET    …/spec-projects/:projectId/ai-test-sets/:setId/cases                      specs.aiTestSets.cases         tests.read
 * GET    …/spec-projects/:projectId/ai-test-sets/:setId/cases.csv                  specs.aiTestSets.export        tests.read
 * POST   …/spec-projects/:projectId/ai-test-sets/:setId/results                    specs.aiTestSets.importResult  tests.write
 * POST   …/spec-projects/:projectId/ai-test-sets/:setId/results/:resultId/count    specs.aiTestSets.count         tests.write
 * DELETE …/spec-projects/:projectId/ai-test-sets/:setId/results/:resultId          specs.aiTestSets.removeResult  tests.write
 *
 * The body of both imports is the file itself, CSV or `.xlsx`. With `check=true` nothing is stored: the answer is what the
 * import would do.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { TEST_IMPORT_CONTENT_TYPES } from './specs-test-imports.ts'
import { TESTS_ACTIONS } from './specs-tests.ts'

export const AI_TEST_LIMITS = {
  setsPerProject: 50,
  versionsPerSet: 50,
  resultsPerSet: 500,
  /** Cases of a version. */
  cases: 5000,
  groups: 50,
  fileBytes: 5 * 1024 * 1024,
  nameChars: 100,
  /** What goes in, what is expected, and the rules for judging: each. */
  textChars: 4000,
  groupChars: 100,
  modelChars: 200,
  columns: 100,
  sheets: 100,
  /** Runs in the answer of a test set, the newest first. */
  resultsListed: 50,
  targetsListed: 200,
  casesPage: 50,
  problemsListed: 100,
  /** Rows with personal data that an import names. */
  personalListed: 20,
  shownCases: 5,
  searchChars: 200,
  filesPerMinute: 30,
} as const
const L = AI_TEST_LIMITS

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' })
export const AiTestSetName = line(L.nameChars)
export const AiModelName = line(L.modelChars)
const Day = z.iso.date()
const Count = z.number().int().min(0)
const Version = z.number().int().min(1)
/** Read text can be longer than what is accepted: a mark in the place of something hidden is longer than some values. */
const Text = z.string().max(L.textChars * 2)
const Group = z.string().max(L.groupChars)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })

/** The kinds of target (`AI_TARGET_KINDS` of `@nexgile/spec-model/ai-behavior`; a test keeps them equal, and so the verdicts). */
export const AI_TEST_TARGET_KINDS = ['right', 'dangerous', 'handed_over'] as const
export const AI_TEST_VERDICTS = ['reached', 'missed', 'too_few', 'unknown'] as const

const counts = {
  cases: Count,
  right: Count,
  /** Null: the run does not say which answers were dangerous. */
  dangerous: Count.nullable(),
  /** Null: the run does not say which cases went to a person. */
  handedOver: Count.nullable(),
}
export const AiTestCounts = z.strictObject(counts)
export type AiTestCounts = z.infer<typeof AiTestCounts>
export const AiTestGroupCounts = z.strictObject({ group: Group, ...counts })
export type AiTestGroupCounts = z.infer<typeof AiTestGroupCounts>

/** What a file cannot be read for: `details.reason` of 400 `validation_failed`. Never a value of the file. */
export const AI_TEST_FILE_FAULTS = [
  'unreadable',
  'empty',
  'one_column',
  'old_excel',
  'locked',
  'too_large',
  'too_many_rows',
  'too_many_columns',
  'too_many_groups',
  'no_rows',
  'no_cases',
  'sheet_unknown',
  'column_missing',
  'rows_unreadable',
] as const
export type AiTestFileFault = (typeof AI_TEST_FILE_FAULTS)[number]

/** The columns of a test set, and of a run by case and by group. */
export const AI_CASE_COLUMNS = ['input', 'expected', 'rules', 'group'] as const
export type AiCaseColumn = (typeof AI_CASE_COLUMNS)[number]
export const AI_RESULT_COLUMNS = ['case', 'result', 'dangerous', 'handed over'] as const
export const AI_GROUP_RESULT_COLUMNS = ['group', 'cases', 'right', 'dangerous', 'handed over'] as const

/** Why a row is left out of a test set, or refuses a run. */
export const AI_ROW_PROBLEMS = [
  'input_missing',
  'answer_missing',
  'too_long',
  'group_too_long',
  'personal_data',
  'case_unknown',
  'case_twice',
  'result_unknown',
  'yes_no_unknown',
  'group_unknown',
  'group_twice',
  'number_unreadable',
  'more_than_cases',
] as const
export type AiRowProblemKind = (typeof AI_ROW_PROBLEMS)[number]
export const AiRowProblem = z.strictObject({ row: z.number().int().min(1), problem: z.enum(AI_ROW_PROBLEMS), column: z.string().max(40).optional(), max: z.number().int().optional() })
export type AiRowProblem = z.infer<typeof AiRowProblem>

// ---- test sets ----

export const AiTestSetSummary = z.strictObject({
  id: Id,
  name: AiTestSetName,
  version: Version,
  /** Of the newest version. */
  cases: Count,
  updatedAt: Timestamp,
  /** The last run: the one of the latest day, then the one imported last. */
  latest: z.strictObject({ id: Id, model: AiModelName, ranOn: Day, version: Version, counts: AiTestCounts }).nullable(),
})
export type AiTestSetSummary = z.infer<typeof AiTestSetSummary>

const Allowed = z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length)
export const AiTestSets = z.strictObject({ items: z.array(AiTestSetSummary).max(L.setsPerProject), allowed: Allowed })
export type AiTestSets = z.infer<typeof AiTestSets>

export const AiTestSetVersion = z.strictObject({
  version: Version,
  cases: Count,
  /** Cells in which something was hidden before they were stored. */
  hidden: Count,
  /** Against the version before; null of the first one. */
  changes: z.strictObject({ added: Count, changed: Count, gone: Count }).nullable(),
  importedAt: Timestamp,
  importedBy: Person.nullable(),
})
export type AiTestSetVersion = z.infer<typeof AiTestSetVersion>

/** A target of a requirements document that names the test set. */
export const AiTestTarget = z.strictObject({
  specId: Id,
  specSlug: z.string().max(200),
  specTitle: z.string().max(1000),
  criterionId: z.string().max(40),
  kind: z.enum(AI_TEST_TARGET_KINDS),
  /** The criterion's sentence, cut to 500 characters. */
  text: z.string().max(1000),
  /** Of 100 cases; null: the sentence has no such number. */
  share: z.number().min(0).max(100).nullable(),
  isLeast: z.boolean(),
  minCases: Count.nullable(),
  /** Against the last run; null: there is none. */
  verdict: z.enum(AI_TEST_VERDICTS).nullable(),
  /** Whether the test case of the criterion says the same: it does not when the target is newer than the run, or was changed since. */
  isCounted: z.boolean(),
})
export type AiTestTarget = z.infer<typeof AiTestTarget>

export const AiTestResult = z.strictObject({
  id: Id,
  version: Version,
  model: AiModelName,
  ranOn: Day,
  counts: AiTestCounts,
  /** Cases of the version: more than `counts.cases` when some have no result. */
  ofCases: Count,
  groups: z.array(AiTestGroupCounts).max(L.groups + 1),
  /** Whether each case has its own result. */
  hasCases: z.boolean(),
  /** The test run that recorded it for the criteria. */
  testRunId: Id.nullable(),
  createdAt: Timestamp,
  createdBy: Person.nullable(),
})
export type AiTestResult = z.infer<typeof AiTestResult>

export const AiTestSetDetail = z.strictObject({
  id: Id,
  name: AiTestSetName,
  version: Version,
  versions: z.array(AiTestSetVersion).max(L.versionsPerSet),
  /** Of the newest version, in the order of the file. */
  groups: z.array(z.strictObject({ group: Group, cases: Count })).max(L.groups + 1),
  targets: z.array(AiTestTarget).max(L.targetsListed),
  /** What the documents of these targets say about the model, and whether the last run was with it (null: there is no run). */
  models: z.array(z.strictObject({ specId: Id, specSlug: z.string().max(200), specTitle: z.string().max(1000), said: z.string().max(1000), isOfLatest: z.boolean().nullable() })).max(L.targetsListed),
  /** The newest first, by the day of the run. */
  results: z.array(AiTestResult).max(L.resultsListed),
  resultCount: Count,
  allowed: Allowed,
})
export type AiTestSetDetail = z.infer<typeof AiTestSetDetail>

export const AiTestCase = z.strictObject({
  /** The number of the case in this version: a run names it. */
  position: z.number().int().min(1),
  group: Group,
  input: Text,
  expected: Text,
  rules: Text,
  /** In the run of the query; null: no run was asked for, or it has no result of this case. */
  outcome: z.enum(['right', 'wrong', 'dangerous']).nullable(),
  handedOver: z.boolean(),
})
export type AiTestCase = z.infer<typeof AiTestCase>
export const AiTestCases = z.strictObject({ items: z.array(AiTestCase).max(L.casesPage), total: Count, offset: Count })
export type AiTestCases = z.infer<typeof AiTestCases>

const Rows = { problems: z.array(AiRowProblem).max(L.problemsListed), problemCount: Count }
const File = { sheets: z.array(z.string().max(200)).max(L.sheets), sheet: z.string().max(200).nullable() }

export const AiTestSetImport = z.strictObject({
  /** False after `check=true`, and when the file has the cases of the newest version: then there is no new one. */
  isStored: z.boolean(),
  isSame: z.boolean(),
  setId: Id.nullable(),
  /** The version the file is, or would be. */
  version: Version,
  ...File,
  cases: Count,
  groups: z.array(z.strictObject({ group: Group, cases: Count })).max(L.groups + 1),
  changes: z.strictObject({ added: Count, changed: Count, gone: Count }).nullable(),
  /** Rows that are left out. */
  ...Rows,
  /** Cells in which a secret, or personal data that the organisation always hides, was hidden. */
  hidden: Count,
  /** Cases with personal data that the organisation asks about. */
  personal: Count,
  /** The rows of the file they are in, the first ones. */
  personalRows: z.array(Count).max(L.personalListed),
  /** Columns of the file that are not read. */
  ignored: z.array(z.string().max(200)).max(L.columns),
  first: z.array(AiTestCase.pick({ position: true, group: true, input: true, expected: true, rules: true })).max(L.shownCases),
})
export type AiTestSetImport = z.infer<typeof AiTestSetImport>

export const AiTestResultImport = z.strictObject({
  isStored: z.boolean(),
  resultId: Id.nullable(),
  version: Version,
  ...File,
  counts: AiTestCounts,
  ofCases: Count,
  groups: z.array(AiTestGroupCounts).max(L.groups + 1),
  hasCases: z.boolean(),
  /** Any of them refuses the file: a run with holes would count for more than it is. */
  ...Rows,
  /** False: a later run is there already. This one is kept to compare, and the criteria stay as that one left them. */
  isLatest: z.boolean(),
  targets: z.array(AiTestTarget).max(L.targetsListed),
  /** The test run that was made for the criteria. */
  testRunId: Id.nullable(),
})
export type AiTestResultImport = z.infer<typeof AiTestResultImport>

const Switch = z.enum(['true', 'false']).default('false')
const Sheet = z.string().min(1).max(200).optional()
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SetParams = ProjectParams.extend({ setId: Id })
const ResultParams = SetParams.extend({ resultId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/ai-test-sets'
const FILE = { contentTypes: TEST_IMPORT_CONTENT_TYPES, timeoutSeconds: 120 }

export const ImportAiTestSetQuery = z
  .strictObject({
    /** A new test set of this name, or `set`: a new version of that one. */
    name: AiTestSetName.optional(),
    set: Id.optional(),
    check: Switch,
    sheet: Sheet,
  })
  .refine((q) => q.set === undefined || q.name === undefined, { message: 'name or set, not both' })
export type ImportAiTestSetQuery = z.infer<typeof ImportAiTestSetQuery>

export const ImportAiTestResultQuery = z.strictObject({
  model: AiModelName,
  /** The day of the run; today when it is missing. */
  ranOn: Day.optional(),
  /** The version that ran; the newest one when it is missing. */
  version: z.coerce.number().int().min(1).optional(),
  check: Switch,
  sheet: Sheet,
})
export type ImportAiTestResultQuery = z.infer<typeof ImportAiTestResultQuery>

export const AiTestCasesQuery = z.strictObject({
  version: z.coerce.number().int().min(1).optional(),
  /** Exactly this group; an empty text finds the cases without one. */
  group: Group.optional(),
  search: z.string().trim().max(L.searchChars).optional(),
  /** A run: the cases carry its results, and are those of its version. */
  result: Id.optional(),
  /** With `result`: only the cases that are not right, or (with `before`, a run of the same version) those that were right then. */
  only: z.enum(['not_right', 'worse']).optional(),
  before: Id.optional(),
  offset: z.coerce.number().int().min(0).max(L.cases).default(0),
})
export type AiTestCasesQuery = z.infer<typeof AiTestCasesQuery>

const reads = { auth: 'session_or_token', scopes: ['specs:read'], scope: 'org' } as const
const writes = { auth: 'session_or_token', scopes: ['specs:write'], scope: 'org' } as const

export const SPECS_AI_TEST_ROUTES = {
  'specs.aiTestSets.list': defineRoute({ id: 'specs.aiTestSets.list', method: 'GET', path: PATH, params: ProjectParams, response: AiTestSets, ...reads }),
  'specs.aiTestSets.import': defineRoute({
    id: 'specs.aiTestSets.import',
    method: 'POST',
    path: `${PATH}/imports`,
    params: ProjectParams,
    query: ImportAiTestSetQuery,
    response: AiTestSetImport,
    ...writes,
    maxBodyBytes: L.fileBytes,
    rawBody: FILE,
  }),
  'specs.aiTestSets.get': defineRoute({ id: 'specs.aiTestSets.get', method: 'GET', path: `${PATH}/:setId`, params: SetParams, response: AiTestSetDetail, ...reads }),
  'specs.aiTestSets.rename': defineRoute({
    id: 'specs.aiTestSets.rename',
    method: 'PATCH',
    path: `${PATH}/:setId`,
    params: SetParams,
    body: z.strictObject({ name: AiTestSetName.refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }), /** What the person saw: 409 `conflict`, reason `changed_meanwhile`, when somebody else gave another name since. */ was: z.strictObject({ name: z.string().max(1000) }).optional() }),
    response: AiTestSetSummary,
    ...writes,
  }),
  'specs.aiTestSets.remove': defineRoute({ id: 'specs.aiTestSets.remove', method: 'DELETE', path: `${PATH}/:setId`, params: SetParams, response: z.strictObject({ deleted: z.literal(true) }), auth: 'session', scope: 'org' }),
  'specs.aiTestSets.cases': defineRoute({ id: 'specs.aiTestSets.cases', method: 'GET', path: `${PATH}/:setId/cases`, params: SetParams, query: AiTestCasesQuery, response: AiTestCases, ...reads }),
  'specs.aiTestSets.export': defineRoute({
    id: 'specs.aiTestSets.export',
    method: 'GET',
    path: `${PATH}/:setId/cases.csv`,
    params: SetParams,
    query: z.strictObject({ version: z.coerce.number().int().min(1).optional() }),
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    ...reads,
  }),
  'specs.aiTestSets.importResult': defineRoute({
    id: 'specs.aiTestSets.importResult',
    method: 'POST',
    path: `${PATH}/:setId/results`,
    params: SetParams,
    query: ImportAiTestResultQuery,
    response: AiTestResultImport,
    ...writes,
    maxBodyBytes: L.fileBytes,
    rawBody: FILE,
  }),
  'specs.aiTestSets.count': defineRoute({
    id: 'specs.aiTestSets.count',
    method: 'POST',
    path: `${PATH}/:setId/results/:resultId/count`,
    params: ResultParams,
    body: z.strictObject({}),
    response: AiTestSetDetail,
    ...writes,
  }),
  'specs.aiTestSets.removeResult': defineRoute({ id: 'specs.aiTestSets.removeResult', method: 'DELETE', path: `${PATH}/:setId/results/:resultId`, params: ResultParams, response: z.strictObject({ deleted: z.literal(true) }), ...writes }),
} as const
