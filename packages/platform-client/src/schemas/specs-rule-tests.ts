/**
 * RUL-8: test cases for the rules of feature documents, and test runs on the system that runs today
 * (docs/specs/tests.md, "Cases for the rules of a feature").
 *
 * - The link of a case to a rule (specs-test-rules.ts) says, for a rule with a limit, which side of it the case is on, and
 *   whether the rule says something else since.
 * - A test run says which system it tests (`system`). Only a result on the new system counts as one of the product.
 * - What a run on the old system showed stands beside the rule (`FeatureRuleTests`): it was seen there, or the system does
 *   something else, which makes an open point.
 *
 * POST /api/v1/orgs/:orgId/test-runs/:runId/results       specs.testRuns.importResults  tests.write (a CSV of results by case number)
 * GET  /api/v1/orgs/:orgId/test-runs/:runId/cases.csv     specs.testRuns.exportCases    tests.read (the run's cases as a table: input and expected result)
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/test-environments  specs.testAccounts.environments  tests.write
 *
 * While the kill switch `specs.rule_tests` is off, no limit is named, nothing is said beside a rule and the three
 * routes answer 403 `feature_disabled`; a run does not say which system it tests.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, TABLE_FILE_CONTENT_TYPES, TABLE_FILE_FAULTS, Timestamp } from './common.ts'

export const RULE_TEST_LIMITS = {
  /** The name of another system. */
  systemNameChars: 100,
  /** A limit as a case names it: `50 EUR`. */
  limitChars: 60,
  /** The file of results: its size and its rows. A run holds at most 500 cases, and the table of its cases has a row for each of their 50 steps. */
  importBytes: 2 * 1024 * 1024,
  importRows: 25_000,
  /** Refused rows an answer lists; `refusedRows` counts them all. */
  refusedListed: 200,
  /** `list_test_cases` with a feature: the rules without all their cases that one answer names, the characters of each and its places in the code. */
  neededListed: 40,
  neededRuleChars: 1000,
  neededCode: 3,
} as const

// ---- which system ----

/** The product, the system that runs today, or another one with a name. */
export const TEST_SYSTEMS = ['new', 'old', 'other'] as const
export type TestSystem = (typeof TEST_SYSTEMS)[number]
/** At most four times the limit, as the other texts of a run: the server counts characters. */
export const TestSystemName = z.string().max(RULE_TEST_LIMITS.systemNameChars * 4)

// ---- the limits of rules ----

/** On which side of a rule's limit a case is. */
export const TEST_LIMIT_SIDES = ['below', 'at', 'above'] as const
export type TestLimitSide = (typeof TEST_LIMIT_SIDES)[number]

// ---- beside a rule ----

/** What the runs on the old system showed of a rule, with the words it has now. */
export const FeatureRuleSeen = z.strictObject({
  /** `seen`: every case that was run passed. `differs`: one did not. */
  state: z.enum(['seen', 'differs']),
  at: Timestamp,
  /** Cases by their last result there. */
  passed: z.number().int().min(0),
  failed: z.number().int().min(0),
  /** The result it says so by: the newest one, for `differs` the newest that failed. Null for who may not open runs. */
  execution: z.strictObject({ id: Id, runId: Id, runName: z.string().max(800), caseKey: z.string().max(20) }).nullable(),
  /** The number of the open point about it. */
  point: z.number().int().min(1).nullable(),
})
export type FeatureRuleSeen = z.infer<typeof FeatureRuleSeen>
export const FeatureRuleTests = z.strictObject({
  /** Cases that test the rule, deprecated ones left out, and how many of them are Active. */
  cases: z.number().int().min(0),
  active: z.number().int().min(0),
  /** Limits of the rule with a side that no case is on. */
  limits: z.array(z.strictObject({ limit: z.string().max(200), sides: z.array(z.enum(TEST_LIMIT_SIDES)).max(3) })).max(50),
  seen: FeatureRuleSeen.nullable(),
})
export type FeatureRuleTests = z.infer<typeof FeatureRuleTests>

/** A case that did not pass on the old system, beside the open point about its rule: what it found is on its page. */
export const OpenPointTest = z.strictObject({
  executionId: Id,
  runId: Id,
  runName: z.string().max(800),
  caseKey: z.string().max(20),
  caseTitle: z.string().max(1200),
  /** What it says now: `none` once the result was taken back. */
  result: z.enum(['pass', 'fail', 'none']),
  at: Timestamp,
  /** Its evidence: screenshots, recordings and other files. */
  files: z.number().int().min(0),
})
export type OpenPointTest = z.infer<typeof OpenPointTest>
/** Of one point, the newest first. */
export const OPEN_POINT_TESTS_LISTED = 20

// ---- results from a file ----

/** The columns that are read of a file of results; others are ignored. */
export const TEST_RESULT_COLUMNS = ['case', 'result', 'comment'] as const
export type TestResultColumn = (typeof TEST_RESULT_COLUMNS)[number]
/** Why nothing of a file was read (400 `validation_failed`, `details.reason`). */
export const TEST_RESULTS_FILE_FAULTS = [...TABLE_FILE_FAULTS, 'not_a_table', 'column_missing', 'column_twice', 'too_many_rows'] as const
export type TestResultsFileFault = (typeof TEST_RESULTS_FILE_FAULTS)[number]
/** Why a row was refused; the other rows were taken. */
export const TEST_RESULT_ROW_FAULTS = ['cells', 'case_missing', 'case_unknown', 'case_twice', 'result_unknown', 'comment_missing', 'comment_too_long', 'comment_secret', 'comment_personal_data', 'characters', 'not_yours'] as const
export type TestResultRowFault = (typeof TEST_RESULT_ROW_FAULTS)[number]
export const RefusedTestResult = z.strictObject({
  /** The row of the file, its header being row 1. */
  row: z.number().int().min(1),
  /** What the row has as its case, cut. */
  case: z.string().max(40),
  reason: z.enum(TEST_RESULT_ROW_FAULTS),
})
export type RefusedTestResult = z.infer<typeof RefusedTestResult>
export const ImportedTestResults = z.strictObject({
  /** Results that were recorded or changed. */
  recorded: z.number().int().min(0),
  /** Rows that say what the run has already: the same file again changes nothing. */
  unchanged: z.number().int().min(0),
  refusedRows: z.number().int().min(0),
  refused: z.array(RefusedTestResult).max(RULE_TEST_LIMITS.refusedListed),
})
export type ImportedTestResults = z.infer<typeof ImportedTestResults>

// ---- where an agent may test ----

const ENVIRONMENT_KINDS = ['local', 'dev', 'staging', 'preview', 'production'] as const
/** An environment of the project's `.nexgile/browser.json`: a production one is never tested. */
export const TestEnvironment = z.strictObject({
  name: z.string().max(32),
  kind: z.enum(ENVIRONMENT_KINDS),
  url: z.string().max(300).nullable(),
  sites: z.array(z.string().max(300)).max(200),
})
export type TestEnvironment = z.infer<typeof TestEnvironment>
/** `read`: false when the project's agent has no workspace yet, or no repository to read the file from. */
export const TestEnvironments = z.strictObject({ read: z.boolean(), environments: z.array(TestEnvironment).max(50) })
export type TestEnvironments = z.infer<typeof TestEnvironments>

/** The host of an address or of a site as the file names it (`https://shop.example/x`, `*.shop.example`). */
function hostOf(site: string): string {
  const bare = site.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  return bare.replace(/[/?#].*$/, '').replace(/^.*@/, '').replace(/:\d+$/, '').replace(/\.$/, '').replace(/^www\./, '')
}
/** How closely a site names the host: 2 as it is, 1 with a pattern, 0 not. */
function names(site: string, host: string): 0 | 1 | 2 {
  const s = hostOf(site)
  if (s === '' || host === '') return 0
  if (s === host) return 2
  return s.startsWith('*.') && host.endsWith(s.slice(1)) ? 1 : 0
}

/**
 * The production environment that a run of the agent would test, if any: the one it is given by name, or the one whose
 * address or sites name the host. A test system that names the host more closely than production does wins: with
 * `*.shop.example` as production and `staging.shop.example` as staging, staging may be tested.
 */
export function productionEnvironment(environments: readonly TestEnvironment[], address: string, name: string | null): TestEnvironment | null {
  const chosen = name ? environments.find((e) => e.name.toLowerCase() === name.trim().toLowerCase()) : undefined
  if (chosen?.kind === 'production') return chosen
  const host = hostOf(address)
  const closest = (production: boolean) => {
    let best: { environment: TestEnvironment; how: number } | null = null
    for (const environment of environments) {
      if ((environment.kind === 'production') !== production) continue
      const how = Math.max(environment.url ? names(environment.url, host) : 0, ...environment.sites.map((s) => names(s, host)))
      if (how > (best?.how ?? 0)) best = { environment, how }
    }
    return best
  }
  const production = closest(true)
  return production && production.how >= (closest(false)?.how ?? 0) ? production.environment : null
}

const RunParams = z.strictObject({ orgId: Id, runId: Id })
export const SPECS_RULE_TESTS_ROUTES = {
  'specs.testRuns.importResults': defineRoute({
    id: 'specs.testRuns.importResults',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/results',
    params: RunParams,
    response: ImportedTestResults,
    idempotency: { refuse: 'the results are the key: the same file again changes nothing' },
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    maxBodyBytes: RULE_TEST_LIMITS.importBytes,
    rawBody: { contentTypes: TABLE_FILE_CONTENT_TYPES, timeoutSeconds: 120 },
  }),
  'specs.testRuns.exportCases': defineRoute({
    id: 'specs.testRuns.exportCases',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/cases.csv',
    params: RunParams,
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testAccounts.environments': defineRoute({
    id: 'specs.testAccounts.environments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-environments',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: TestEnvironments,
    auth: 'session',
    scope: 'org',
  }),
} as const
