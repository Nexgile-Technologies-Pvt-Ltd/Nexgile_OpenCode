/**
 * All test reports of a project, as numbers: whether it gets better over its versions (QUA-6, docs/agents/test-report.md, "Over all versions").
 * Studio keeps the newest reports themselves, and the numbers of all of them.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId:
 *
 * GET    /test-reports              studio.testReports.list  studio.project.view
 * GET    /test-reports/:reportId    studio.testReports.get   studio.project.view
 * GET    /test-reports-table        studio.testReports.file  studio.project.view   as CSV or JSON
 *
 * POST /test-reports, which adds one, is a route of releases.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, SpreadsheetQuery, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS } from './studio-projects.ts'
import { STUDIO_FAIRNESS_VERDICTS, STUDIO_REPORT_SOURCES, StudioReportJudge, StudioTestReport } from './studio-releases.ts'
import { studioRead } from './studio-rights.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_TREND_LIMITS = {
  /** Reports of a project whose numbers are kept. Those of a release are never taken away. */
  reports: 1_000,
  /** Tests that one line names, of those that began to fail and of those that began to pass. The report itself names them all. */
  named: 5,
  /** Which test was right is kept up to so many tests. */
  tests: 10_000,
  /** Judges whose average one line has. */
  judges: 20,
  /** Tests that compare groups of people whose result one line has. */
  fairness: 100,
} as const
const L = STUDIO_TREND_LIMITS

const Count = z.number().int().min(0)
const VersionNumber = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)

/** A locked case has a number and no title. */
const TestName = z.strictObject({ id: z.string(), title: z.string().nullable() })

export const StudioTrendNumbers = z.strictObject({
  /** The tests, and those that passed in every run. */
  tests: Count,
  right: Count,
  runs: Count,
  rightRuns: Count,
  /** US dollars of a run on average. Null: nobody knows a price. */
  costUsd: z.number().min(0).nullable(),
  /** The time of the run in the middle. Null: nothing ran. */
  ms: z.number().min(0).nullable(),
  /** Those with the most bad answers first. `file`: the file of the judge in the package. Null: a check that stands in a test. */
  judges: z.array(StudioReportJudge.pick({ title: true, least: true, most: true, judged: true, good: true, average: true }).extend({ file: z.string().nullable() })).max(L.judges),
  /** What each test says that compares groups of people (SAF-8). Left out: none does. */
  fairness: z.array(z.enum(STUDIO_FAIRNESS_VERDICTS)).max(L.fairness).optional(),
})
export type StudioTrendNumbers = z.infer<typeof StudioTrendNumbers>

/** What is different from the report of the version before, among those with a report. */
export const StudioTrendChanges = z.strictObject({
  /** The version that it is compared with. */
  since: VersionNumber,
  /** Other tests ran than before, or one was changed. The numbers of the two are not the same thing. */
  testsChanged: z.boolean(),
  /** Those that began to fail, and to pass. The names are the first ones. Null: a report has too many tests to say so. */
  fell: Count.nullable(),
  rose: Count.nullable(),
  fellNames: z.array(TestName).max(L.named),
  roseNames: z.array(TestName).max(L.named),
})
export type StudioTrendChanges = z.infer<typeof StudioTrendChanges>

export const StudioTrendReport = z.strictObject({
  id: Id,
  /** The version of the project that the tests were about. */
  version: VersionNumber,
  source: z.enum(STUDIO_REPORT_SOURCES),
  addedAt: Timestamp,
  /** It is the newest one about its version: the one that counts. */
  counts: z.boolean(),
  /** Studio still has the report itself. */
  isKept: z.boolean(),
  /** The release that was made of this version. */
  release: z.strictObject({ version: z.string(), takenBack: z.boolean() }).nullable(),
  /** Null: the report cannot be read, so nobody knows how the tests came out. */
  read: z.strictObject({
    testedAt: Timestamp,
    result: z.enum(['passed', 'failed', 'passed_with_exception']),
    numbers: StudioTrendNumbers,
    /** Null: there is no earlier version with a report. */
    changes: StudioTrendChanges.nullable(),
  }).nullable(),
})
export type StudioTrendReport = z.infer<typeof StudioTrendReport>

/** All of them: the newest version first, and of one version the newest report first. */
export const StudioTrend = z.strictObject({ reports: z.array(StudioTrendReport) })
export type StudioTrend = z.infer<typeof StudioTrend>

export const StudioTrendDetails = StudioTrendReport.extend({
  /** The tests that began to fail and to pass, all of them, and how many tests only one of the two reports has. Null: nobody can say. */
  tests: z.strictObject({ fell: z.array(TestName), rose: z.array(TestName), added: Count, removed: Count }).nullable(),
  /** Those that did not pass in every run. Null: there were too many tests to keep that, or the report cannot be read. */
  wrong: z.array(TestName).nullable(),
  /** Null: Studio does not keep the report itself any more, or cannot read it. */
  report: StudioTestReport.nullable(),
})
export type StudioTrendDetails = z.infer<typeof StudioTrendDetails>

export const STUDIO_TREND_FORMATS = ['csv', 'json'] as const
export type StudioTrendFormat = (typeof STUDIO_TREND_FORMATS)[number]

const PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })

export const STUDIO_TREND_ROUTES = {
  'studio.testReports.list': defineRoute({ ...studioRead, id: 'studio.testReports.list', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PROJECT}/test-reports`, params: ofProject, response: StudioTrend }),
  'studio.testReports.get': defineRoute({ ...studioRead, id: 'studio.testReports.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PROJECT}/test-reports/:reportId`, params: ofProject.extend({ reportId: Id }), response: StudioTrendDetails }),
  'studio.testReports.file': defineRoute({
    ...studioRead, id: 'studio.testReports.file', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PROJECT}/test-reports-table`, params: ofProject,
    query: SpreadsheetQuery.extend({ format: z.enum(STUDIO_TREND_FORMATS), /** That of the times in a table. Left out, they stay as they are in JSON. */ timeZone: TimeZone.optional() }), response: { kind: 'stream', contentTypes: ['text/csv', 'application/json'] },
  }),
} as const
