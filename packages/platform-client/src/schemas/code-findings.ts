/**
 * The page Security of Cowork (SCN-1, docs/cloud/security-findings.md): what is weak in the code of an organisation, from every source, once.
 *
 * GET  /api/v1/orgs/:orgId/security/findings                        security.findings.list      security.read
 * GET  /api/v1/orgs/:orgId/security/findings/:findingId             security.findings.get       security.read
 * POST /api/v1/orgs/:orgId/security/findings/state                  security.findings.state     security.write
 * PUT  /api/v1/orgs/:orgId/security/findings/:findingId/assignee    security.findings.assign    security.write
 * PUT  /api/v1/orgs/:orgId/security/findings/:findingId/severity    security.findings.severity  security.write
 * POST /api/v1/orgs/:orgId/security/repairs                         security.repairs.start      security.write, with `cloud.start_outside` on
 * GET  /api/v1/orgs/:orgId/security/groups                          security.groups.list        security.read
 * GET  /api/v1/orgs/:orgId/security/numbers                         security.numbers.get        security.read
 * GET  /api/v1/orgs/:orgId/security/file                            security.file.get           security.read
 * POST /api/v1/orgs/:orgId/security/file                            security.file.take          security.write
 * GET  /api/v1/orgs/:orgId/security/settings                        security.settings.get       security.read
 * PUT  /api/v1/orgs/:orgId/security/settings                        security.settings.set       security.manage
 *
 * Every answer that names no area holds only what is about security: what the other searches find (`CODE_QUALITY_AREAS`, code-searches.ts) is asked for by its area.
 * Every answer holds only findings of repositories that the person may open. A finding of another one is answered as one that is not there.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, SpreadsheetQuery, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'
import { COWORK_THREAD_STATES } from './cowork-threads.ts'

export const CODE_FINDING_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export const CODE_FINDING_CONFIDENCES = ['sure', 'likely', 'unsure'] as const
export const CODE_FINDING_STATES = ['new', 'confirmed', 'in_repair', 'repaired', 'not_a_problem', 'accepted'] as const
/** What a person says; the others follow the repair and the sources. */
export const CODE_FINDING_SAID_STATES = ['new', 'confirmed', 'repaired', 'not_a_problem', 'accepted'] as const
export const CODE_FINDING_SOURCE_KINDS = ['own_scan', 'review', 'scanner', 'advisory', 'attack_test', 'agent', 'person'] as const
export type CodeFindingSeverity = (typeof CODE_FINDING_SEVERITIES)[number]
export type CodeFindingConfidence = (typeof CODE_FINDING_CONFIDENCES)[number]
export type CodeFindingState = (typeof CODE_FINDING_STATES)[number]
export type CodeFindingSaidState = (typeof CODE_FINDING_SAID_STATES)[number]
export type CodeFindingSourceKind = (typeof CODE_FINDING_SOURCE_KINDS)[number]

export const CODE_FINDING_LIMITS = {
  title: 300,
  text: 8_000,
  step: 1_000,
  steps: 20,
  reason: 2_000,
  path: 1_024,
  /** Lines of code that a finding keeps, and signs of each. */
  codeLines: 40,
  codeLineChars: 500,
  /** Findings that one take-in brings. */
  perTake: 10_000,
  /** Bytes of a file that is taken in. */
  fileBytes: 20 * 1024 * 1024,
  /** Findings that somebody says something about at once. */
  atOnce: 100,
  /** Of the list, in one answer. */
  perPage: 200,
  /** Findings that a file for outside holds. */
  perFile: 20_000,
  /** Findings that one agent repairs at once, and what the person who asks adds. */
  perRepair: 20,
  /** The same for one of `CODE_QUALITY_AREAS`: such a pull request stays small. */
  perSmallRepair: 5,
  repairNote: 4_000,
  /** Days that one can be accepted. */
  acceptedDays: 366,
} as const
const L = CODE_FINDING_LIMITS

/** Areas that are not about security (SCN-5): slow places, code that nobody uses, behaviour without a test, barriers. They have a view and numbers of their own. */
export const CODE_QUALITY_AREAS = ['speed', 'unused', 'tests', 'accessibility'] as const
export type CodeQualityArea = (typeof CODE_QUALITY_AREAS)[number]
/** What can be counted of a finding, or measured before and after its repair. */
export const CODE_AMOUNT_UNITS = ['questions', 'requests', 'rounds', 'rows', 'kilobytes', 'milliseconds', 'percent', 'barriers', 'lines'] as const
export type CodeAmountUnit = (typeof CODE_AMOUNT_UNITS)[number]
export const CodeAmount = z.strictObject({ value: z.number().min(0).max(1e12), unit: z.enum(CODE_AMOUNT_UNITS), /** What was counted: "one page of 50 orders". */ of: z.string().max(200).nullable() })
/** Which part of the code tests run through, as a coverage file says it. */
export const TestCoverage = z.strictObject({ percent: z.number().min(0).max(100), /** The file of the repository that says so. */ file: z.string().max(1_000), at: Timestamp.nullable() })

const Severity = z.enum(CODE_FINDING_SEVERITIES)
const State = z.enum(CODE_FINDING_STATES)
/** `security`, or what another search looks for. */
export const FindingArea = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)
const Area = FindingArea
const Kind = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/)
const Day = z.iso.date()
const Reason = z.string().trim().min(1).max(L.reason)
const PersonRef = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })

/** Who found it, as the list names them: the kind, the name of a scanner, and the pull request of a review. */
export const CodeFindingFoundBy = z.strictObject({ kind: z.enum(CODE_FINDING_SOURCE_KINDS), name: z.string().max(100), ref: z.string().max(100).nullable() })

const PullRequestRef = z.strictObject({ number: z.number().int().positive(), url: z.string().max(2048) })

export const CodeFindingDependency = z.strictObject({ ecosystem: z.string().max(60), name: z.string().max(300), version: z.string().max(200), fixedIn: z.string().max(200).nullable() })

const findingShape = {
  id: Id,
  repository: z.strictObject({ id: Id, fullName: z.string().max(512) }),
  area: Area,
  kind: Kind,
  cwe: z.array(z.number().int().positive()).max(10),
  severity: Severity,
  confidence: z.enum(CODE_FINDING_CONFIDENCES),
  title: z.string().max(L.title),
  path: z.string().max(L.path).nullable(),
  startLine: z.number().int().positive().nullable(),
  dependency: CodeFindingDependency.nullable(),
  amount: CodeAmount.nullable(),
  state: State,
  acceptedUntil: Day.nullable(),
  /** The pull request that repairs it, or that repaired it. */
  pullRequest: PullRequestRef.nullable(),
  assignee: PersonRef.nullable(),
  foundBy: z.array(CodeFindingFoundBy).max(50),
  openedAt: Timestamp,
  lastSeenAt: Timestamp,
  version: z.number().int().positive(),
}

export const CodeFindingRow = z.strictObject(findingShape)

const listFilter = {
  /** Part of the title, the file, the package or the repository, without case; or `CWE-89`. */
  query: z.string().trim().min(1).max(200).optional(),
  repositoryId: Id.optional(),
  /** Left out: everything about security. */
  area: Area.optional(),
  kind: Kind.optional(),
  /** What is alike: `groupKey` of a finding or a group. */
  group: z.string().min(1).max(400).optional(),
  severity: Severity.optional(),
  /** Left out: the open ones. `all`: every one. */
  state: z.enum([...CODE_FINDING_STATES, 'open', 'all']).default('open'),
  source: z.enum(CODE_FINDING_SOURCE_KINDS).optional(),
  /** `me`, or nobody. */
  assignee: z.enum(['me', 'nobody']).optional(),
}

export const CodeFindingsQuery = z.strictObject({ ...listFilter, limit: z.coerce.number().int().min(1).max(L.perPage).default(50), cursor: z.string().min(1).max(512).optional() })

export const CodeFindingsPage = z.strictObject({ items: z.array(CodeFindingRow).max(L.perPage), nextCursor: z.string().min(1).max(512).nullable(), total: z.number().int().nonnegative() })

export const CodeFindingPlace = z.strictObject({
  branch: z.string().max(255),
  isDefaultBranch: z.boolean(),
  source: CodeFindingFoundBy,
  rule: z.string().max(300).nullable(),
  url: z.string().max(2048).nullable(),
  path: z.string().max(L.path).nullable(),
  startLine: z.number().int().positive().nullable(),
  endLine: z.number().int().positive().nullable(),
  commit: z.string().max(64).nullable(),
  firstSeenAt: Timestamp,
  lastSeenAt: Timestamp,
  /** It was looked at there again, and it is not there any more; `why`: by a look, a merged pull request, the end of the branch, or a person. */
  goneAt: Timestamp.nullable(),
  goneWhy: z.enum(['scan', 'merged', 'branch', 'taken_out']).nullable(),
})

export const CodeFindingEvent = z.strictObject({
  id: Id,
  at: Timestamp,
  what: z.enum(['opened', 'seen_by', 'moved', 'state', 'severity', 'assignee', 'repair']),
  from: z.string().max(40).nullable(),
  to: z.string().max(40).nullable(),
  /** Why the state is another one, when no person said it. */
  because: z.enum(['seen', 'not_seen', 'merged', 'branch', 'accepted_over', 'repair_ended', 'repair_goes_on', 'said_there', 'taken_out']).nullable(),
  source: CodeFindingFoundBy.nullable(),
  branch: z.string().max(255).nullable(),
  commit: z.string().max(64).nullable(),
  fromPath: z.string().max(L.path).nullable(),
  toPath: z.string().max(L.path).nullable(),
  line: z.number().int().positive().nullable(),
  until: Day.nullable(),
  /** Who looks after it now. */
  assignee: PersonRef.nullable(),
  reason: z.string().max(L.reason).nullable(),
  by: PersonRef.nullable(),
})

/** A number of a repair, before it and after it. A program read it from what another program said, and never from the agent's words. */
export const CodeMeasurement = z.strictObject({
  /** Null: of a finding that is not in the list any more. */
  findingId: Id.nullable(),
  moment: z.enum(['before', 'after']),
  /** `command`: a test or a script printed it. `coverage`: from a coverage file. `page`: the checker for accessibility in the browser. `checks`: whether the build and the tests are green. */
  way: z.enum(['command', 'coverage', 'page', 'checks']),
  value: z.number().min(0).max(1e12).nullable(),
  unit: z.enum(CODE_AMOUNT_UNITS).nullable(),
  of: z.string().max(200).nullable(),
  /** The command, the file or the page. */
  by: z.string().max(400).nullable(),
  /** The command ended without an error; null: there was none. */
  passed: z.boolean().nullable(),
  /** Why there is no number. */
  missing: z.string().max(400).nullable(),
  at: Timestamp,
})

/** An agent repairs it, or did: a thread from outside like any other (docs/cloud/threads-from-outside.md). */
export const CodeFindingRepair = z.strictObject({
  id: Id,
  /** Null: the thread was deleted. */
  thread: z.strictObject({ id: Id, state: z.enum(COWORK_THREAD_STATES), /** Its page in the app; null until it is there. */ link: z.string().max(2048).nullable(), /** Why it failed, for whoever may open it. */ error: z.string().max(2_000).nullable() }).nullable(),
  pullRequest: PullRequestRef.nullable(),
  /** The thread is over, and its pull request is a draft or its checks fail: nobody can merge it as it is. */
  isUnfinished: z.boolean(),
  /** The branch into which the pull request goes. */
  branch: z.string().max(255),
  askedBy: PersonRef.nullable(),
  askedAt: Timestamp,
  /** `merged`: its pull request went into the branch, `closed`: somebody closed it, `no_change`: the thread ended without one. */
  ended: z.enum(['merged', 'closed', 'no_change']).nullable(),
  /** How many findings it repairs. */
  findings: z.number().int().positive(),
  /** For slow places, code that nobody uses, missing tests and barriers: what proves it, the oldest first. */
  measured: z.array(CodeMeasurement).max(40),
})

/** One entry of another scanner that is this finding (SCN-3). */
export const CodeFindingEntry = z.strictObject({
  source: z.string().max(100),
  /** How people there call it. */
  number: z.string().max(100).nullable(),
  url: z.string().max(2048).nullable(),
  /** How it stands there, as the scanner said last. */
  state: z.enum(['open', 'fixed', 'not_a_problem', 'accepted', 'gone']),
  /** What was said here is still to be written there. */
  isWaiting: z.boolean(),
  /** Why the scanner did not take it: a word of `FINDING_SOURCE_PROBLEMS`. */
  refused: z.string().max(60).nullable(),
  lastSeenAt: Timestamp,
})

/** Whether the program reaches the weak place: a hint, by which nothing is hidden. `by`: a scanner, or null for the code graph. */
export const CodeFindingReach = z.strictObject({ reach: z.enum(['reached', 'not_seen']), by: z.string().max(60).nullable(), from: z.array(z.string().max(400)).max(20), at: Timestamp })

export const CodeFinding = z.strictObject({
  ...findingShape,
  endLine: z.number().int().positive().nullable(),
  /** The page of the file at the Git host, at the commit where it was seen last. */
  fileUrl: z.string().max(4096).nullable(),
  description: z.string().max(L.text).nullable(),
  steps: z.array(z.string().max(L.step)).max(L.steps),
  proposal: z.string().max(L.text).nullable(),
  code: z.strictObject({ startLine: z.number().int().positive(), lines: z.array(z.string().max(L.codeLineChars + 1)).max(L.codeLines) }).nullable(),
  advisories: z.array(z.string().max(60)).max(20),
  stateReason: z.string().max(L.reason).nullable(),
  stateBy: PersonRef.nullable(),
  stateAt: Timestamp,
  firstSeenAt: Timestamp,
  places: z.array(CodeFindingPlace).max(200),
  /** The newest first. */
  events: z.array(CodeFindingEvent).max(200),
  groupKey: z.string().max(400),
  /** Others of the same kind or package, the open ones first. */
  similar: z.strictObject({ items: z.array(CodeFindingRow).max(5), total: z.number().int().nonnegative() }),
  /** The newest one; null: none was asked for. */
  repair: CodeFindingRepair.nullable(),
  entries: z.array(CodeFindingEntry).max(50),
  reach: CodeFindingReach.nullable(),
  mayAccept: z.boolean(),
})

export const SayCodeFindingStateBody = z
  .strictObject({
    /** Each with the version that the person saw. */
    findings: z.array(z.strictObject({ id: Id, version: z.number().int().positive() })).min(1).max(L.atOnce),
    state: z.enum(CODE_FINDING_SAID_STATES),
    /** Needed for `not_a_problem` and `accepted`. */
    reason: Reason.optional(),
    /** For `accepted`: its last day, in the time zone `timeZone`. */
    until: Day.optional(),
    timeZone: z.string().min(1).max(64).optional(),
  })
  .superRefine((body, ctx) => {
    if ((body.state === 'not_a_problem' || body.state === 'accepted') && !body.reason) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'must say why' })
    if (body.state === 'accepted' && !body.until) ctx.addIssue({ code: 'custom', path: ['until'], message: 'must say until which day' })
    if (body.state !== 'accepted' && body.until) ctx.addIssue({ code: 'custom', path: ['until'], message: 'goes with accepted only' })
  })

export const StartCodeFindingRepairBody = z.strictObject({
  /** Of one repository, each with the version that the person saw. */
  findings: z.array(z.strictObject({ id: Id, version: z.number().int().positive() })).min(1).max(L.perRepair),
  /** What the agent should know, in the words of the person. */
  note: z.string().trim().min(1).max(L.repairNote).optional(),
})
export const StartedCodeFindingRepair = z.strictObject({ items: z.array(CodeFindingRow).max(L.perRepair), repair: CodeFindingRepair })

export const CodeFindingRows = z.strictObject({ items: z.array(CodeFindingRow).max(L.atOnce) })

export const CodeFindingGroup = z.strictObject({
  key: z.string().max(512),
  /** The repository's name, the kind, or the package. */
  repository: z.strictObject({ id: Id, fullName: z.string().max(512) }).nullable(),
  area: Area.nullable(),
  kind: Kind.nullable(),
  dependency: z.strictObject({ ecosystem: z.string().max(60), name: z.string().max(300) }).nullable(),
  /** The rule of a source that says no kind. */
  rule: z.string().max(300).nullable(),
  worst: Severity,
  total: z.number().int().positive(),
  repositories: z.number().int().positive(),
})

const OpenCount = z.strictObject({ critical: z.number().int().nonnegative(), high: z.number().int().nonnegative(), medium: z.number().int().nonnegative(), low: z.number().int().nonnegative() })

export const CodeFindingNumbers = z.strictObject({
  open: OpenCount,
  /** Open a week ago. */
  weekAgo: OpenCount,
  /** Repositories with an open one. */
  repositories: z.number().int().nonnegative(),
  repaired30: z.number().int().nonnegative(),
  /** Hours within which half of these were repaired; null: none was. */
  hoursUntilRepaired: z.number().nonnegative().nullable(),
  notAProblem: z.number().int().nonnegative(),
  accepted: z.number().int().nonnegative(),
  /** Open ones by what the searches look for, all of them, whatever this answer is about. */
  areas: z.array(z.strictObject({ area: Area, open: z.number().int().nonnegative() })).max(50),
  /** Repositories in which something was found, for the filter. */
  found: z.array(z.strictObject({ id: Id, fullName: z.string().max(512), open: z.number().int().nonnegative() })).max(1000),
  /** Whether any source ever brought something, also nothing. */
  isAsked: z.boolean(),
  /** Why findings of some repositories are not here: the person linked no account of the Git host, or it gives no answer now. */
  notShown: z.enum(['not_linked', 'host_unavailable']).nullable(),
  mayWrite: z.boolean(),
  mayManage: z.boolean(),
  mayAccept: z.boolean(),
  /** May let an agent repair one: a member who may write, where threads may start from outside a workspace (`cloud.start_outside`). */
  mayRepair: z.boolean(),
})

export const CODE_FINDING_TELL_FROM = [...CODE_FINDING_SEVERITIES, 'nothing'] as const
const settingsShape = {
  /** Only owners and admins say that one is accepted. */
  acceptNeedsAdmin: z.boolean(),
  /** From which severity on owners and admins get a message for a new one. */
  tellFrom: z.enum(CODE_FINDING_TELL_FROM),
  /** Pull requests of "Repair in groups" that are open at one moment. */
  repairsAtOnce: z.number().int().min(1).max(20),
}
export const CodeFindingSettings = z.strictObject({ ...settingsShape, version: z.number().int().nonnegative(), changedAt: Timestamp.nullable() })
/** `repairsAtOnce` left out: it stays as it is. */
export const SetCodeFindingSettingsBody = z.strictObject({ ...settingsShape, repairsAtOnce: settingsShape.repairsAtOnce.optional(), version: z.number().int().nonnegative() })

export const CodeFindingFileQuery = z.strictObject({ ...listFilter, format: z.enum(['sarif', 'csv']), separator: SpreadsheetQuery.shape.separator, /** The clock of the times in the table. */ timeZone: TimeZone.optional() })
export const TakeCodeFindingFileQuery = z.strictObject({
  repositoryId: Id,
  /** Left out: the default branch. */
  branch: z.string().min(1).max(255).optional(),
  commit: z.string().regex(/^[0-9a-f]{7,64}$/).optional(),
  /** The file holds all that the scanner finds in the repository: what it found before and does not hold now is gone. */
  whole: z.enum(['true', 'false']).default('false'),
})
export const TakenCodeFindingFile = z.strictObject({
  sources: z.array(z.string().max(100)).max(50),
  found: z.number().int().nonnegative(),
  added: z.number().int().nonnegative(),
  back: z.number().int().nonnegative(),
  gone: z.number().int().nonnegative(),
  /** Somebody said before that they are no problem or accepted. */
  quiet: z.number().int().nonnegative(),
  /** Of other repositories in the same file. */
  leftOut: z.number().int().nonnegative(),
})

const OrgParams = z.strictObject({ orgId: Id })
const FindingParams = z.strictObject({ orgId: Id, findingId: Id })
const PATH = '/api/v1/orgs/:orgId/security'
const read = { auth: 'session_or_token', scopes: ['security:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['security:write'], scope: 'org' } as const

export const CODE_FINDING_ROUTES = {
  'security.findings.list': defineRoute({ id: 'security.findings.list', method: 'GET', path: `${PATH}/findings`, params: OrgParams, query: CodeFindingsQuery, response: CodeFindingsPage, ...read }),
  'security.findings.get': defineRoute({ id: 'security.findings.get', method: 'GET', path: `${PATH}/findings/:findingId`, params: FindingParams, response: CodeFinding, ...read }),
  'security.findings.state': defineRoute({ id: 'security.findings.state', method: 'POST', path: `${PATH}/findings/state`, params: OrgParams, body: SayCodeFindingStateBody, response: CodeFindingRows, ...write, idempotency: 'supported' }),
  'security.findings.assign': defineRoute({ id: 'security.findings.assign', method: 'PUT', path: `${PATH}/findings/:findingId/assignee`, params: FindingParams, body: z.strictObject({ userId: Id.nullable(), version: z.number().int().positive() }), response: CodeFinding, ...write, idempotency: 'supported' }),
  'security.findings.severity': defineRoute({ id: 'security.findings.severity', method: 'PUT', path: `${PATH}/findings/:findingId/severity`, params: FindingParams, body: z.strictObject({ severity: Severity, reason: Reason.optional(), version: z.number().int().positive() }), response: CodeFinding, ...write, idempotency: 'supported' }),
  'security.repairs.start': defineRoute({
    id: 'security.repairs.start', method: 'POST', path: `${PATH}/repairs`, params: OrgParams, body: StartCodeFindingRepairBody, response: StartedCodeFindingRepair, status: 202,
    auth: 'session', scope: 'org', idempotency: 'supported',
  }),
  'security.groups.list': defineRoute({ id: 'security.groups.list', method: 'GET', path: `${PATH}/groups`, params: OrgParams, query: z.strictObject({ ...listFilter, by: z.enum(['repository', 'alike']) }), response: z.strictObject({ items: z.array(CodeFindingGroup).max(1000) }), ...read }),
  'security.numbers.get': defineRoute({ id: 'security.numbers.get', method: 'GET', path: `${PATH}/numbers`, params: OrgParams, query: z.strictObject({ area: Area.optional() }), response: CodeFindingNumbers, ...read }),
  'security.file.get': defineRoute({ id: 'security.file.get', method: 'GET', path: `${PATH}/file`, params: OrgParams, query: CodeFindingFileQuery, response: { kind: 'stream', contentTypes: ['application/sarif+json', 'text/csv'] }, ...read }),
  'security.file.take': defineRoute({
    id: 'security.file.take', method: 'POST', path: `${PATH}/file`, params: OrgParams, query: TakeCodeFindingFileQuery, response: TakenCodeFindingFile, maxBodyBytes: L.fileBytes,
    rawBody: { contentTypes: ['application/sarif+json', 'application/json'], timeoutSeconds: 60 }, ...write,
  }),
  'security.settings.get': defineRoute({ id: 'security.settings.get', method: 'GET', path: `${PATH}/settings`, params: OrgParams, response: CodeFindingSettings, ...read }),
  'security.settings.set': defineRoute({ id: 'security.settings.set', method: 'PUT', path: `${PATH}/settings`, params: OrgParams, body: SetCodeFindingSettingsBody, response: CodeFindingSettings, auth: 'session', scope: 'org', idempotency: 'supported' }),
} as const

export type CodeFindingRow = z.infer<typeof CodeFindingRow>
export type CodeFinding = z.infer<typeof CodeFinding>
export type CodeAmount = z.infer<typeof CodeAmount>
export type CodeMeasurement = z.infer<typeof CodeMeasurement>
export type TestCoverage = z.infer<typeof TestCoverage>
export type CodeFindingEvent = z.infer<typeof CodeFindingEvent>
export type CodeFindingFoundBy = z.infer<typeof CodeFindingFoundBy>
export type CodeFindingRepair = z.infer<typeof CodeFindingRepair>
export type CodeFindingEntry = z.infer<typeof CodeFindingEntry>
export type CodeFindingReach = z.infer<typeof CodeFindingReach>
export type CodeFindingPlace = z.infer<typeof CodeFindingPlace>
export type CodeFindingGroup = z.infer<typeof CodeFindingGroup>
export type CodeFindingNumbers = z.infer<typeof CodeFindingNumbers>
export type CodeFindingSettings = z.infer<typeof CodeFindingSettings>
export type CodeFindingsQuery = z.input<typeof CodeFindingsQuery>
export type SayCodeFindingStateBody = z.input<typeof SayCodeFindingStateBody>
export type StartCodeFindingRepairBody = z.input<typeof StartCodeFindingRepairBody>
export type StartedCodeFindingRepair = z.infer<typeof StartedCodeFindingRepair>
export type TakenCodeFindingFile = z.infer<typeof TakenCodeFindingFile>
