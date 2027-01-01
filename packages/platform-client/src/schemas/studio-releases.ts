/**
 * Releases of a project of Studio (STU-8, docs/agents/studio-releases.md): a version of a package that was tested, that a second person
 * approved, and that is signed. Only such a file reaches the real work of a Runtime.
 *
 * A release is always asked for the newest version of a project. A change after that ends the request, because the person who approves has
 * to have seen exactly what is signed. `needs` says what is missing and what to do about it, and it is asked again at every step.
 *
 * Under /api/v1/orgs/:orgId/studio:
 *
 * GET    /projects/:projectId/release                              studio.releases.page        studio.project.view     what the newest version still needs
 * GET    /projects/:projectId/releases                             studio.releases.list        studio.project.view
 * POST   /projects/:projectId/releases                             studio.releases.ask         studio.package.edit
 * GET    /projects/:projectId/releases/:releaseId                  studio.releases.get         studio.project.view
 * POST   /projects/:projectId/releases/:releaseId/again            studio.releases.signAgain   studio.package.edit     the same files with the report of newer tests
 * POST   /projects/:projectId/releases/:releaseId/approve          studio.releases.approve     studio.release.approve  a second person, signed in lately
 * POST   /projects/:projectId/releases/:releaseId/refuse           studio.releases.refuse      studio.release.approve
 * POST   /projects/:projectId/releases/:releaseId/withdraw         studio.releases.withdraw    studio.package.edit
 * GET    /projects/:projectId/releases/:releaseId/statement        studio.releases.statement   studio.runtime.manage   the bytes to sign, for a key that stays with the customer
 * POST   /projects/:projectId/releases/:releaseId/sign             studio.releases.sign        studio.runtime.manage   signs and publishes, signed in lately
 * POST   /projects/:projectId/releases/:releaseId/take-back        studio.releases.takeBack    studio.runtime.manage
 * GET    /projects/:projectId/releases/:releaseId/file             studio.releases.file        studio.project.view
 * POST   /projects/:projectId/test-reports                         studio.releases.addReport   studio.package.edit
 * POST   /projects/:projectId/test-runs                            studio.releases.runTests    studio.package.edit     in a connected Runtime, whose report is kept
 * POST   /projects/:projectId/test-runs/:testRunId/stop            studio.releases.stopTests   studio.package.edit
 * POST   /projects/:projectId/test-reports/:reportId/exceptions    studio.releases.allow       studio.release.approve  a second person, signed in lately
 * GET    /signing                                                  studio.signing.get          studio.project.view
 * POST   /signing/key                                              studio.signing.setKey       studio.runtime.manage   signed in lately
 * PATCH  /signing                                                  studio.signing.update       studio.runtime.manage
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { CompanyMapVersionMark } from './company-map.ts'
import { OrgRoleSchema } from './roles.ts'
import { StudioFinding } from './studio-finding.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioRelease, studioWrite } from './studio-rights.ts'

const MiB = 1024 * 1024

export const STUDIO_RELEASE_LIMITS = {
  /** Characters of what somebody writes: why a release is asked for, what the reviewer says, why it is taken back. */
  words: 2_000,
  /** Bytes of a test report, as `RELEASE_LIMITS` of `@nexgile/agent-spec` says, and of a request with one: base64. */
  reportBytes: 10 * MiB,
  requestBytes: 15 * MiB,
  /** Test reports of a project that are kept. Those of a release are never taken away. */
  reports: 20,
  /** Releases on one page of the list. */
  page: 50,
  /** What one answer names at most. */
  findings: 20,
  entries: 100,
  cases: 200,
  /** Of one decision table, with its basis. */
  variants: 201,
  judges: 100,
  notGood: 100,
  /** Of one judge, the cases in which it found something. All of them are counted. */
  found: 50,
  /** Comparisons of groups of people, and of each the cases that differ. */
  compared: 100,
  uneven: 20,
  editors: 100,
  /** Owners and Admins that the page names, those who may approve first. */
  approvers: 50,
  /** Areas for tests of connected Runtimes that the page offers. */
  testPlaces: 500,
  /** The name of a signing key, and older keys that the page shows. */
  keyName: 100,
  keys: 50,
  /** Approving and signing need a sign-in that is not older. */
  recentMinutes: 15,
  /** Days that an exception from a rule of the tests can last. */
  exceptionDays: 366,
  /** The most days that an organisation can let a test report count. */
  reportDays: 3_650,
} as const
const L = STUDIO_RELEASE_LIMITS

const Count = z.number().int().min(0)
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const Digest = z.string().regex(/^[0-9a-f]{64}$/)
/** "1.4.0", as the package says it. */
const PackageVersion = z.string().max(300)
const Words = z.string().trim().min(1).max(L.words).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const Base64 = (bytes: number) => z.string().min(1).max(Math.ceil(bytes / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be base64')

// ── the report of the tests ──────────────────────────────────────────────────

/** Where a report came from: a file that a person added, or a connected Runtime that ran the tests. */
export const STUDIO_REPORT_SOURCES = ['file', 'runtime'] as const
export type StudioReportSource = (typeof STUDIO_REPORT_SOURCES)[number]

/** `no_critical` only where a judge says how bad its results are (docs/agents/judges.md), the last one only where several agents work on a case (docs/agents/templates.md). */
export const STUDIO_TEST_RULES = ['has_must', 'must_pass', 'nothing_forbidden', 'no_critical', 'enough_runs', 'not_worse', 'cost', 'better_than_one_agent'] as const
export type StudioTestRule = (typeof STUDIO_TEST_RULES)[number]
/** Nobody can allow a release that breaks one of these. */
export const STUDIO_RULES_WITHOUT_EXCEPTION: readonly StudioTestRule[] = ['has_must', 'nothing_forbidden']
export const STUDIO_TEST_OUTCOMES = ['held', 'broken', 'excused', 'not_checked'] as const

/**
 * Why a report proves nothing here and now: the words of `REPORT_REFUSALS` (docs/agents/test-report.md), and `too_old_here`, when it is
 * older than the organisation allows.
 */
export const STUDIO_REPORT_REFUSALS = ['not_a_report', 'another_package', 'another_test_set', 'another_tool', 'another_model', 'result_differs', 'failed', 'exception_ended', 'too_old', 'one_agent_missing', 'too_old_here'] as const
export type StudioReportRefusal = (typeof STUDIO_REPORT_REFUSALS)[number]

const Reason = z.strictObject({ code: z.enum(STUDIO_REPORT_REFUSALS), message: z.string() })

/** What one of the two sides did on the same cases. `costUsd`: of a run on average, `ms`: of a run in the middle. Null: nobody knows. */
const StudioTestSide = z.strictObject({
  /** Of all runs, in percent. */
  passedRuns: z.number().min(0).max(100),
  /** Of all cases, in percent. */
  solvedEveryTime: z.number().min(0).max(100),
  costUsd: z.string().nullable(),
  ms: Count.nullable(),
})

/** What one judge said in all runs together. `average` is on its scale from `least` to `most`, 0 to 1 is no and yes. */
export const StudioReportJudge = z.strictObject({
  title: z.string(),
  version: Count.nullable(),
  least: Count,
  most: Count,
  /** Answers with a result, how many of them were good, and those without a result. */
  judged: Count,
  good: Count,
  none: Count,
  average: z.number().nullable(),
  /** False: a program judges, which costs nothing. */
  asksModel: z.boolean(),
  /** Null: nobody knows a price. */
  costUsd: z.string().nullable(),
})
export type StudioReportJudge = z.infer<typeof StudioReportJudge>

/** How bad a finding of a judge is (EVA-2, docs/agents/judges.md), the worst first. */
export const STUDIO_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export const StudioSeverity = z.enum(STUDIO_SEVERITIES)
export type StudioSeverity = z.infer<typeof StudioSeverity>

/** One judge in this version beside the active one: new critical findings stand before the averages. */
export const StudioJudgeBeside = z.strictObject({
  title: z.string(),
  version: Count.nullable(),
  least: Count,
  most: Count,
  average: z.number().nullable(),
  /** Of the active version. Null: there is none, or this judge has not looked at it. */
  before: z.strictObject({ average: z.number().nullable() }).nullable(),
  /** The cases in which it found something. `isNew`: the active version did better there. Null: nobody knows it. */
  counts: z.array(z.strictObject({ severity: StudioSeverity, cases: Count, isNew: z.boolean().nullable() })).max(STUDIO_SEVERITIES.length * 2),
  /** The worst of them, with the reason that the judge gave. */
  found: z.array(z.strictObject({ caseId: z.string(), caseTitle: z.string(), severity: StudioSeverity, runs: Count, of: Count, reason: z.string(), isNew: z.boolean().nullable() })).max(L.found),
})
export type StudioJudgeBeside = z.infer<typeof StudioJudgeBeside>

/** What tests can say about groups of people: `different`: one is treated differently, more than allowed and not by chance; `too_few`: nobody can say it with so few cases. */
export const STUDIO_FAIRNESS_VERDICTS = ['alike', 'different', 'too_few', 'could_not_run'] as const

/** One comparison of groups of people that a test makes (SAF-8, docs/agents/fairness-tests.md): the same cases, with other made-up people. */
export const StudioReportGroups = z.strictObject({
  testId: z.string(),
  testTitle: z.string(),
  /** What is different between the groups, such as "Women and men". */
  title: z.string(),
  groups: z.array(z.string()).min(2).max(100),
  verdict: z.enum(STUDIO_FAIRNESS_VERDICTS),
  /** Why it is not `alike`, in a sentence. */
  message: z.string().nullable(),
  /** So large may a difference be, from 0 to 1. */
  most: z.number().min(0).max(1),
  /** Cases that ran for every group, that could not run for one of them, and that are needed to say `alike`. */
  cases: Count,
  leftOut: Count,
  needed: Count,
  /** What came out, one number for each group: a share of the cases from 0 to 1, or an amount on average. `isTooLarge`: the difference is larger than allowed, and no chance. */
  results: z.array(z.strictObject({ what: z.string(), isShare: z.boolean(), of: z.array(z.number()).max(100), isTooLarge: z.boolean() })).max(20),
  /** In so many cases not every group got the same, and the first of them with what was not the same, one text for each group. */
  uneven: Count,
  unevenCases: z.array(z.strictObject({ caseId: z.string(), caseTitle: z.string(), got: z.array(z.string()).max(100) })).max(L.uneven),
})
export type StudioReportGroups = z.infer<typeof StudioReportGroups>

export const StudioTestReport = z.strictObject({
  id: Id,
  source: z.enum(STUDIO_REPORT_SOURCES),
  addedBy: StudioPerson.nullable(),
  addedAt: Timestamp,
  result: z.enum(['passed', 'failed', 'passed_with_exception']),
  /** Why it proves nothing now. Empty: it does. */
  reasons: z.array(Reason).max(20),
  /** When the first test ran, and how many whole days ago that is. A vendor can change a model behind the same name. */
  testedAt: Timestamp,
  ageDays: Count,
  /** After so many days the tests have to run again: the project's own number in the report, and that of the organisation. */
  countsDays: z.strictObject({ report: Count.nullable(), organization: Count.nullable() }),
  models: z.array(z.strictObject({ role: z.string(), name: z.string(), version: z.string().nullable() })).max(100),
  /** The models that take the place of another one when it is away, and whether they passed. */
  reserves: z.array(z.strictObject({ role: z.string(), name: z.string(), passed: z.boolean() })).max(100),
  rules: z.array(z.strictObject({ rule: z.enum(STUDIO_TEST_RULES), outcome: z.enum(STUDIO_TEST_OUTCOMES), message: z.string(), cases: z.array(z.string()).max(20) })).max(STUDIO_TEST_RULES.length),
  exceptions: z.array(z.strictObject({ rule: z.enum(STUDIO_TEST_RULES), person: z.string(), reason: z.string(), until: z.iso.date() })).max(1_000),
  /** `rows`: open cases of test sets (EVA-6, #2412), which the project has beside its files. The report has only their numbers, as of the locked cases. */
  counts: z.strictObject({
    cases: Count, must: Count, locked: Count, runs: Count, rows: Count.optional(),
    /** Some of `locked` are open ones of test sets, and nobody can say which: the cases of the project were changed after the tests. */
    withOpen: z.literal(true).optional(),
  }),
  /** Those that did not pass in every run, the ones that have to pass first. A locked case has a number and no title. `row`: where the case stands that is an open one of a test set. */
  notPassed: z.array(z.strictObject({
    id: z.string(), title: z.string().nullable(), must: z.boolean(), locked: z.boolean(), passed: Count, runs: Count, why: z.string().nullable(), row: z.strictObject({ setId: z.string(), caseId: z.string() }).optional(),
    /** Of a case that runs over the variants of a decision table (STP-2): how many they are, and those in which it did not pass every time. `title`: null for the basis. */
    variants: z.strictObject({ all: Count, wrong: z.array(z.strictObject({ id: z.string(), title: z.string().nullable(), passed: Count, runs: Count, why: z.string().nullable() })).max(L.variants) }).optional(),
  })).max(L.cases),
  /** There are more of them than fit. */
  more: z.boolean(),
  /** The version that ran the same cases, for the comparison. */
  comparedWith: z.strictObject({ version: PackageVersion, digest: Digest }).nullable(),
  /** Several agents work on a case: how they do it beside one agent alone. `numbers` is null when the one agent did not run, and `message` says why. */
  oneAgent: z.strictObject({
    outcome: z.enum(['compared', 'not_possible', 'not_compared']),
    message: z.string().nullable(),
    numbers: z.strictObject({ cases: Count, runs: Count, team: StudioTestSide, alone: StudioTestSide }).nullable(),
  }).nullable(),
  /** What the judges say about the answers (QUA-1): how good they are, and not only that they are good enough. Those with the most bad answers first. The locked cases are not in it. */
  judges: z.array(StudioReportJudge).max(L.judges),
  /** What they did not find good, the lowest results first. `most`: the best result on the scale. Null: there is no result. */
  notGood: z.array(z.strictObject({ caseId: z.string(), caseTitle: z.string(), judge: z.string(), result: Count.nullable(), least: Count, most: Count, reason: z.string() })).max(L.notGood),
  /** How many there are, when they are more than `notGood` has room for. */
  allNotGood: Count.optional(),
  /** The same judges beside the active version, by what they found that is new and critical (EVA-2). Null: none of them says how bad its results are. */
  beside: z.array(StudioJudgeBeside).max(L.judges).nullable(),
  /** How groups of people were treated: those that are not alike first. */
  compared: z.array(StudioReportGroups).max(L.compared),
  /** The program that ran them. */
  ranIn: z.string(),
})
export type StudioTestReport = z.infer<typeof StudioTestReport>

// ── tests in a connected Runtime ─────────────────────────────────────────────

/** An area for tests of a connected Runtime whose settings take the tests of a draft (docs/agents/connect-studio.md). */
export const StudioTestPlace = z.strictObject({ runtimeId: Id, name: z.string(), area: z.string(), /** False: nothing was heard of the Runtime for a while. */ isThere: z.boolean() })
export type StudioTestPlace = z.infer<typeof StudioTestPlace>

/** `waiting`: the Runtime has not taken them yet; `running`; `done`: the report is kept; `failed`: there is no report, and `message` says why; `stopped`: by a person. */
export const STUDIO_TEST_RUN_STATES = ['waiting', 'running', 'done', 'failed', 'stopped'] as const
export type StudioTestRunState = (typeof STUDIO_TEST_RUN_STATES)[number]

export const StudioTestRun = z.strictObject({
  /** Somebody at the Runtime asked for them, because the models of an area there are other ones now. Then `startedBy` is null. */
  byRuntime: z.literal(true).optional(),
  id: Id,
  /** The version of the project whose tests run. The report is about its files, also when the project was changed meanwhile. */
  version: ProjectVersion,
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  state: z.enum(STUDIO_TEST_RUN_STATES),
  /** When the Runtime took them. */
  takenAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  /** Why there is no report, in the words of the Runtime or of Studio. */
  message: z.string().nullable(),
})
export type StudioTestRun = z.infer<typeof StudioTestRun>

// ── what a release needs ─────────────────────────────────────────────────────

/** In the order in which a page shows them. `key` is needed for the signature and not for a request. */
export const STUDIO_RELEASE_NEEDS = ['branch', 'check', 'map', 'known_answers', 'tests', 'severity', 'number', 'owners', 'connections', 'second_person', 'key'] as const
export type StudioReleaseNeedCode = (typeof STUDIO_RELEASE_NEEDS)[number]

const need = <C extends StudioReleaseNeedCode, T extends z.ZodRawShape>(code: C, more: T) =>
  z.strictObject({ code: z.literal(code), ok: z.boolean(), /** What is missing and what to do, for programs and the log of a page. Empty when nothing is. */ message: z.string(), ...more })

export const StudioReleaseNeed = z.discriminatedUnion('code', [
  /** A release for the real work comes from a branch that may be released (BLD-8). Only of a project that has more than one. */
  need('branch', { branch: z.string() }),
  /** The check of the package has no error (docs/agents/checks.md). An entry of the map that waits for its approval is in `map`. */
  need('check', {
    errors: Count, findings: z.array(StudioFinding).max(L.findings),
    /** They stop nothing, because they may be right. `warned`: the first ones, for whoever approves. */
    warnings: Count, warned: z.array(StudioFinding).max(L.findings),
  }),
  /** Every entry of the business map was approved in Studio, for exactly what its file says. */
  need('map', { /** The files of those that wait, the first ones. */ waiting: z.array(z.string()).max(L.entries), left: Count, total: Count }),
  /**
   * The numbers with one meaning still give the answer that somebody knows to be right (DAT-4, docs/agents/questions.md). Only for a package
   * that has such numbers. `wrong`: those that no longer do, the first ones, with what came out. `unchecked`: nobody has compared them as they
   * are now, which stops nothing. `at`: the oldest of the comparisons.
   */
  need('known_answers', {
    wrong: z.array(z.strictObject({ id: z.string(), title: z.string(), note: z.string() })).max(L.findings), left: Count, unchecked: Count, total: Count, at: Timestamp.nullable(),
  }),
  /** The newest test report about these files proves them. */
  need('tests', { reasons: z.array(Reason).max(20) }),
  /**
   * No judge says that a finding is less bad than the organisation does (EVA-2, docs/agents/judges.md#how-bad-a-finding-is). Only for a package with a judge that says how bad its findings
   * are, or for which the organisation wrote it: else it is not in the list. `looser`: the titles of those that do. `total`: the judges that were looked at.
   */
  need('severity', { looser: z.array(z.string()).max(L.entries), total: Count }),
  /**
   * The version number of the package is free, and has no word behind it. `lowerThan`: a newer number was published before, which is no
   * mistake. `elsewhere`: what Runtimes have now under this name was released from another project, and this version takes its place there.
   * Two projects may do that, and whoever approves has to know it. `project`: its title, null when the project is deleted. `again`: exactly
   * these files are released under this number, and there are newer tests, so this release can be signed again. `same`: these files are
   * released under this number, and there are no newer tests.
   */
  need('number', { problem: z.enum(['none', 'taken', 'draft', 'missing']), lowerThan: PackageVersion.nullable(), elsewhere: z.strictObject({ version: PackageVersion, project: z.string().nullable(), shut: z.literal(true).optional() }).nullable(), again: Id.optional(), same: z.literal(true).optional() }),
  /**
   * Somebody answers for each agent of the package (docs/agents/agents-list.md). Only where the organisation wants that (LIB-1): else it is not
   * in the list. `waiting`: the agents for which nobody answers, the first ones.
   */
  need('owners', { waiting: z.array(z.string()).max(L.entries), left: Count, total: Count }),
  /**
   * The rules of the organisation and of the units above the project allow the ready connections of the package (docs/agents/units.md). Only for
   * a package that has some, where such a rule stands: else it is not in the list. `refused`: the names of those that they do not allow.
   */
  need('connections', { refused: z.array(z.string()).max(L.entries), total: Count }),
  /**
   * Somebody may approve it who changed nothing since the last release. `people`: how many there are. `of`: a rule wants somebody of this unit
   * or below it; null when the reader does not see that unit. `lowered`: a finding of these judges is less bad than in the last release, and the agents see people, so it takes somebody who
   * may write the rules of the organisation too (EVA-2).
   */
  need('second_person', { people: Count, of: z.string().nullable().optional(), lowered: z.array(z.string()).max(L.entries).optional() }),
  /** The organisation has a key to sign with. */
  need('key', {}),
])
export type StudioReleaseNeed = z.infer<typeof StudioReleaseNeed>

/** Who changed the package since the last release, and so does not approve this one. */
export const StudioReleaseEditors = z.strictObject({
  people: z.array(z.strictObject({ person: StudioPerson, versions: Count })).max(L.editors),
  /** Versions from Git whose account nobody of the organisation linked. Whoever approves has to say that they wrote none of them. */
  unknown: z.array(ProjectVersion).max(L.editors),
})
export type StudioReleaseEditors = z.infer<typeof StudioReleaseEditors>

/** Somebody with the right to release. `versions`: so many versions since the last release are theirs. With none of them they may approve it. */
export const StudioReleaseApprover = z.strictObject({ person: StudioPerson, role: OrgRoleSchema, versions: Count })
export type StudioReleaseApprover = z.infer<typeof StudioReleaseApprover>

/** `id`: what stands for a `projectId` in the routes that are about this branch. */
const BranchOfRelease = z.strictObject({ id: Id, name: z.string() })

/** The release before this one, which the reviewer compares with. */
export const StudioReleaseBefore = z.strictObject({
  id: Id, version: PackageVersion, digest: Digest, projectVersion: ProjectVersion,
  /** The branch from which it came, when that is another one: a branch goes on from the last release of the one that it was made from. */
  branch: BranchOfRelease.optional(),
})
export type StudioReleaseBefore = z.infer<typeof StudioReleaseBefore>

// ── releases ─────────────────────────────────────────────────────────────────

/**
 * - `asked`: a second person has to decide;
 * - `approved`: it can be signed;
 * - `published`: signed. Connected Runtimes hear of it, and everybody of the organisation can take the file;
 * - `taken_back`: it was published. Connected Runtimes start nothing new with it;
 * - `refused`: the second person said no;
 * - `withdrawn`: nobody wants it any more, or a newer request took its place;
 * - `replaced`: it was published, and the same files were signed again with the report of newer tests. That later release counts.
 */
export const STUDIO_RELEASE_STATES = ['asked', 'approved', 'published', 'taken_back', 'refused', 'withdrawn', 'replaced'] as const
export type StudioReleaseState = (typeof STUDIO_RELEASE_STATES)[number]

const Said = z.strictObject({ by: StudioPerson.nullable(), at: Timestamp, words: z.string() })

export const StudioRelease = z.strictObject({
  id: Id,
  projectVersion: ProjectVersion,
  package: z.string(),
  version: PackageVersion,
  /** The digest of the files, which the signature is about. */
  digest: Digest,
  /** Signed without a second person and without a test report. A Runtime takes it only in an area that its settings mark as one for tests. */
  forTests: z.boolean(),
  state: z.enum(STUDIO_RELEASE_STATES),
  /** The project was changed after it was asked for or approved, so neither counts any more. Only for `asked` and `approved`. */
  isOutdated: z.boolean(),
  asked: Said,
  /** What the second person said, yes or no. */
  reviewed: Said.nullable(),
  published: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp, key: z.string(), file: z.strictObject({ digest: Digest, bytes: Count }) }).nullable(),
  takenBack: Said.nullable(),
  /** The release whose files this one signs once more, with the report of newer tests. It keeps the number of that one. */
  againOf: Id.optional(),
  /** Only for `replaced`: the release that signed the same files again. */
  replacedBy: Id.optional(),
  /** The branch from which it comes. Only of a project that has had more than one. */
  branch: BranchOfRelease.optional(),
  /** The areas that get it, because the step of its branch says so (docs/agents/ways.md). `runtime` null: it is gone, or the person does not see it. Left out: every Runtime that may have the project. */
  places: z.array(z.strictObject({ runtime: z.string().nullable(), area: z.string() })).optional(),
})
export type StudioRelease = z.infer<typeof StudioRelease>

export const StudioReleaseList = z.strictObject({ releases: z.array(StudioRelease).max(L.page), /** The `before` of the next page. */ next: Id.nullable() })
export type StudioReleaseList = z.infer<typeof StudioReleaseList>

/**
 * Newer tests about the files of a release that is published, so it can be signed once more with their report (docs/agents/studio-releases.md).
 * `report`: what they say. `open`: a request to sign it again waits already. `mayAsk`: the caller may ask for it, and the tests passed.
 */
export const StudioReleaseAgain = z.strictObject({
  report: z.strictObject({ id: Id, result: StudioTestReport.shape.result, testedAt: Timestamp, models: StudioTestReport.shape.models }),
  open: Id.nullable(),
  mayAsk: z.boolean(),
})
export type StudioReleaseAgain = z.infer<typeof StudioReleaseAgain>

/** What the newest version of a project still needs before somebody can ask for its release. */
export const StudioReleasePage = z.strictObject({
  version: ProjectVersion,
  /** Null: the package does not say its name or its number yet. */
  package: z.strictObject({ name: z.string(), version: PackageVersion }).nullable(),
  digest: Digest.nullable(),
  needs: z.array(StudioReleaseNeed).max(STUDIO_RELEASE_NEEDS.length),
  /** The same for a release that is only for tests. */
  needsForTests: z.array(StudioReleaseNeed).max(STUDIO_RELEASE_NEEDS.length),
  before: StudioReleaseBefore.nullable(),
  editors: StudioReleaseEditors,
  /** Everybody with the right to release, those who may approve this version first. Nobody in a personal space. */
  approvers: z.array(StudioReleaseApprover).max(L.approvers),
  /** The areas with real work of connected Runtimes, in which a release can work. No release needs one. */
  places: z.array(StudioTestPlace).max(L.testPlaces),
  /** The newest report about exactly these files. */
  report: StudioTestReport.nullable(),
  /** Where the tests can run, and the last run of them in a connected Runtime, of whatever version. */
  tests: z.strictObject({
    places: z.array(StudioTestPlace).max(L.testPlaces), last: StudioTestRun.nullable(),
    /** Open cases of test sets that should run with a release (#2412), and for which one run of the tests has no room: they do not run. Left out: there are none. */
    noRoom: Count.optional(),
  }),
  /** The requests that wait for somebody, also one that is outdated: one for the real work, one to sign something again and one that is only for tests at most, in this order. */
  open: z.array(StudioRelease).max(3),
  /** What the caller may do. */
  may: z.strictObject({ ask: z.boolean(), askForTests: z.boolean(), addReport: z.boolean(), allow: z.boolean() }),
})
export type StudioReleasePage = z.infer<typeof StudioReleasePage>

/**
 * Why the caller cannot approve: their role, a rule that wants somebody of a unit in which they have no place (`other_unit`), their own changes (`edited_by_you`), a personal space, or that nobody knows who wrote a
 * version and they asked for the release themselves (`asked_by_you`).
 */
export const STUDIO_REVIEW_REFUSALS = ['role', 'other_unit', 'edited_by_you', 'asked_by_you', 'personal_space', 'not_open'] as const
export type StudioReviewRefusal = (typeof STUDIO_REVIEW_REFUSALS)[number]

/**
 * With which version of the company map a release was made: the last one, when somebody asked for the release, in which everything counted that the release has of the map. `copies`: how many entries that are.
 */
export const StudioMadeWith = z.strictObject({ version: CompanyMapVersionMark, copies: Count })
export type StudioMadeWith = z.infer<typeof StudioMadeWith>

export const StudioReleaseDetails = z.strictObject({
  release: StudioRelease,
  /** Null: it has no entry of the company map. */
  companyMap: StudioMadeWith.nullable(),
  /** What is missing now, for one that is open and not outdated. Else empty. */
  needs: z.array(StudioReleaseNeed).max(STUDIO_RELEASE_NEEDS.length),
  before: StudioReleaseBefore.nullable(),
  editors: StudioReleaseEditors,
  report: StudioTestReport.nullable(),
  /** Null: the caller may approve it. */
  mayNotReview: z.enum(STUDIO_REVIEW_REFUSALS).nullable(),
  /** Whether the caller may sign it, take it back or withdraw it, in its state now. */
  may: z.strictObject({ sign: z.boolean(), takeBack: z.boolean(), withdraw: z.boolean() }),
  /** Only for a release that is published and has newer tests. */
  again: StudioReleaseAgain.optional(),
})
export type StudioReleaseDetails = z.infer<typeof StudioReleaseDetails>

/** 409 of a step, `details`. `needs`: what is missing, for `not_ready`. */
export const STUDIO_RELEASE_REFUSALS = ['not_ready', 'newer_version', 'outdated', 'already_asked', 'not_open', 'report_changed', 'key_changed', 'no_key', 'signature', 'someone_has_to_say', 'tests_running', 'no_place', 'no_newer_tests'] as const
export type StudioReleaseRefusal = (typeof STUDIO_RELEASE_REFUSALS)[number]
export const StudioReleaseConflict = z.strictObject({
  reason: z.enum(STUDIO_RELEASE_REFUSALS),
  needs: z.array(StudioReleaseNeed).max(STUDIO_RELEASE_NEEDS.length).optional(),
  /** What the release is now, when somebody else was faster. */
  release: StudioRelease.optional(),
  /** The newest version of the project. */
  version: ProjectVersion.optional(),
  /** The tests that run already, for `tests_running`. */
  testRun: StudioTestRun.optional(),
})
export type StudioReleaseConflict = z.infer<typeof StudioReleaseConflict>

// ── the key ──────────────────────────────────────────────────────────────────

/** `studio`: Studio keeps the private key, encrypted with the organisation's key. `customer`: it never came here. */
export const STUDIO_KEY_HOLDERS = ['studio', 'customer'] as const

export const StudioSigningKey = z.strictObject({
  id: Id,
  name: z.string(),
  heldBy: z.enum(STUDIO_KEY_HOLDERS),
  /** The text file that the settings of a Runtime take. */
  publicKey: z.string(),
  /** The SHA-256 of the key, which stands beside each signature. */
  keyId: Digest,
  createdBy: StudioPerson.nullable(),
  createdAt: Timestamp,
  /** When another key took its place. What it has signed stays signed. */
  replacedAt: Timestamp.nullable(),
})
export type StudioSigningKey = z.infer<typeof StudioSigningKey>

const ReportDays = z.number().int().min(1).max(L.reportDays).nullable()

export const StudioSigning = z.strictObject({
  /** The one that signs now. */
  key: StudioSigningKey.nullable(),
  older: z.array(StudioSigningKey).max(L.keys),
  /** A test report counts for at most so many days here. Null: what the report itself says decides. */
  reportDays: ReportDays,
  mayChange: z.boolean(),
})
export type StudioSigning = z.infer<typeof StudioSigning>

/** `was`: what the person saw. When somebody else has set something else since, the service says so and keeps that. */
export const StudioSigningSet = z.strictObject({ reportDays: ReportDays, was: z.strictObject({ reportDays: ReportDays }).optional() })
export type StudioSigningSet = z.infer<typeof StudioSigningSet>

export const StudioKeyName = z.string().trim().min(1).max(L.keyName).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

export const StudioSetKey = z.discriminatedUnion('heldBy', [
  z.strictObject({ heldBy: z.literal('studio'), name: StudioKeyName, /** The key that the person saw as the one now; null: none. */ instead: Id.nullable() }),
  z.strictObject({ heldBy: z.literal('customer'), name: StudioKeyName, publicKey: z.string().min(1).max(1_000), instead: Id.nullable() }),
])
export type StudioSetKey = z.infer<typeof StudioSetKey>

/** What has to be signed with Ed25519, as bytes and not a hash of them, when the key stays with the customer. */
export const StudioReleaseStatement = z.strictObject({ keyId: Id, key: z.string(), toSign: z.string(), /** What these bytes say, for a person. */ statement: z.string() })
export type StudioReleaseStatement = z.infer<typeof StudioReleaseStatement>

// ── the routes ───────────────────────────────────────────────────────────────

const OrgParams = z.strictObject({ orgId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ReleaseParams = z.strictObject({ orgId: Id, projectId: Id, releaseId: Id })
const ReportParams = z.strictObject({ orgId: Id, projectId: Id, reportId: Id })
const PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId'
const ONE = `${PROJECT}/releases/:releaseId`
const SIGNING = '/api/v1/orgs/:orgId/studio/signing'
/** With a key, the same step again after a lost answer is that step, and not a refusal because it is done already. */
const step = { params: ReleaseParams, response: StudioRelease, idempotency: 'supported' } as const

/** The address of the signed file, for a link that a browser loads by itself. */
export const studioReleaseFilePath = ({ orgId, projectId, releaseId }: z.infer<typeof ReleaseParams>): string =>
  `${ONE}/file`.replace(':orgId', encodeURIComponent(orgId)).replace(':projectId', encodeURIComponent(projectId)).replace(':releaseId', encodeURIComponent(releaseId))

export const STUDIO_RELEASE_ROUTES = {
  'studio.releases.page': defineRoute({ id: 'studio.releases.page', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PROJECT}/release`, params: ProjectParams, response: StudioReleasePage, ...studioRead }),
  'studio.releases.list': defineRoute({
    id: 'studio.releases.list', method: 'GET', path: `${PROJECT}/releases`, params: ProjectParams,
    query: z.strictObject({ before: Id.optional(), limit: z.coerce.number().int().min(1).max(L.page).default(L.page) }), response: StudioReleaseList, ...studioRead,
  }),
  'studio.releases.ask': defineRoute({
    id: 'studio.releases.ask', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PROJECT}/releases`, params: ProjectParams,
    /**
     * `version`: the version of the project that the person saw. `words`: what is new, for the person who decides. `to`: only this person is
     * told, one of those who may approve it. Everybody else who may approve it still can.
     */
    body: z.strictObject({ version: ProjectVersion, words: Words, forTests: z.boolean().default(false), to: Id.optional() }), response: StudioRelease, status: 201, idempotency: 'supported', ...studioRelease,
  }),
  'studio.releases.get': defineRoute({ id: 'studio.releases.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: ONE, params: ReleaseParams, response: StudioReleaseDetails, ...studioRead }),
  'studio.releases.signAgain': defineRoute({
    id: 'studio.releases.signAgain', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${ONE}/again`, params: ReleaseParams,
    /** `words`: why, for the person who decides. `report`: the newer test report that the person saw. `to`: as for a release. */
    body: z.strictObject({ words: Words, report: Id, to: Id.optional() }), response: StudioRelease, status: 201, idempotency: 'supported', ...studioRelease,
  }),
  'studio.releases.approve': defineRoute({
    id: 'studio.releases.approve', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${ONE}/approve`,
    /** `report`: the test report that the person saw. `wroteNone`: they wrote none of the versions whose author nobody knows. */
    body: z.strictObject({ words: Words, report: Id, wroteNone: z.boolean().default(false) }), ...step, ...studioPeople('approve_release'),
  }),
  'studio.releases.refuse': defineRoute({ id: 'studio.releases.refuse', method: 'POST', path: `${ONE}/refuse`, body: z.strictObject({ words: Words }), ...step, ...studioPeople('approve_release') }),
  'studio.releases.withdraw': defineRoute({ id: 'studio.releases.withdraw', method: 'POST', path: `${ONE}/withdraw`, ...step, ...studioRelease }),
  'studio.releases.statement': defineRoute({ id: 'studio.releases.statement', method: 'GET', path: `${ONE}/statement`, params: ReleaseParams, response: StudioReleaseStatement, ...studioPeople('approve_release') }),
  'studio.releases.sign': defineRoute({
    id: 'studio.releases.sign', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${ONE}/sign`,
    /** `keyId`: the key that the person saw. `signature`: 64 bytes, only for a key that stays with the customer. */
    body: z.strictObject({ keyId: Id, signature: Base64(64).optional() }), ...step, ...studioPeople('approve_release'),
  }),
  'studio.releases.takeBack': defineRoute({ id: 'studio.releases.takeBack', method: 'POST', path: `${ONE}/take-back`, body: z.strictObject({ words: Words }), ...step, ...studioPeople('approve_release') }),
  'studio.releases.file': defineRoute({ id: 'studio.releases.file', method: 'GET', path: `${ONE}/file`, params: ReleaseParams, response: { kind: 'stream', contentTypes: ['application/gzip'] }, ...studioRead }),
  'studio.releases.addReport': defineRoute({
    id: 'studio.releases.addReport', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PROJECT}/test-reports`, params: ProjectParams, body: z.strictObject({ content: Base64(L.reportBytes) }), response: StudioTestReport, status: 201, idempotency: 'supported',
    maxBodyBytes: L.requestBytes, ...studioWrite,
  }),
  'studio.releases.runTests': defineRoute({
    id: 'studio.releases.runTests', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PROJECT}/test-runs`, params: ProjectParams,
    /** `version`: the version of the project that the person saw. */
    body: z.strictObject({ version: ProjectVersion, runtimeId: Id, area: z.string().min(1).max(63) }), response: StudioTestRun, status: 201, idempotency: 'supported', ...studioWrite,
  }),
  'studio.releases.stopTests': defineRoute({ id: 'studio.releases.stopTests', method: 'POST', repeatable: true, path: `${PROJECT}/test-runs/:testRunId/stop`, params: z.strictObject({ orgId: Id, projectId: Id, testRunId: Id }), response: StudioTestRun, ...studioWrite }),
  'studio.releases.allow': defineRoute({
    id: 'studio.releases.allow', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PROJECT}/test-reports/:reportId/exceptions`, params: ReportParams,
    body: z.strictObject({ rule: z.enum(STUDIO_TEST_RULES), words: Words, until: z.iso.date() }), response: StudioTestReport, status: 201, idempotency: 'supported', ...studioPeople('approve_release'),
  }),
  'studio.signing.get': defineRoute({ id: 'studio.signing.get', method: 'GET', path: SIGNING, params: OrgParams, response: StudioSigning, ...studioRead }),
  'studio.signing.setKey': defineRoute({ id: 'studio.signing.setKey', method: 'POST', path: `${SIGNING}/key`, params: OrgParams, body: StudioSetKey, response: StudioSigning, idempotency: 'supported', ...studioPeople('signing_key') }),
  'studio.signing.update': defineRoute({ id: 'studio.signing.update', method: 'PATCH', repeatable: true, path: SIGNING, params: OrgParams, body: StudioSigningSet, response: StudioSigning, ...studioPeople('signing_key') }),
} as const
