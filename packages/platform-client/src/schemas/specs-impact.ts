/**
 * What a spec touches (IMP-1): the impact report of a spec, worked out from the code graph of the project's repositories
 * and from what Nexgile has on the same code, and kept as it was.
 *
 * GET  /api/v1/orgs/:orgId/specs/:specId/impact   specs.impact.get    specs.document.read
 * GET  /api/v1/orgs/:orgId/specs/:specId/impact/apis   specs.impact.apis   specs.document.read
 * POST /api/v1/orgs/:orgId/specs/:specId/impact   specs.impact.look   specs.document.edit   (202)
 * PUT  /api/v1/orgs/:orgId/specs/:specId/impact/marks   specs.impact.mark   specs.document.edit
 * POST /api/v1/orgs/:orgId/specs/:specId/impact/holds   specs.impact.hold   specs.workItem.write   (201)
 *
 * A person asks for a report (`look`), a job works it out, and `get` answers the newest one with the job that is under way.
 * A report starts from the rules the spec changes and the code they rest on, the features it links, the files its design
 * names, and `names` a person adds; the graph of each repository is asked once for all of them. The agent's machine is
 * woken only with `wake`: without it, what a sleeping machine or a missing graph could not answer is named in `missing`,
 * and the parts from Nexgile are there all the same. The same code and the same documents give the same report.
 *
 * An entry says how it was found (`how`), over how many `steps`, and from which of the starts (`from`, their places in
 * `starts`). A group lists at most 200 entries; `total` counts all. Things of a project the caller may not see, and code
 * of a repository they may not read, are only counted (`hidden`). `old` says why a report is to be made again.
 *
 * A person marks an entry as looked at, or as not affected with the reason (`mark`). Everybody has a mark of their own, so
 * nobody's is lost. It counts while the entry is the same (`isChanged` says when it is not), also in the next report; an
 * entry is open while no mark counts, and `open` is their number among those the caller may see. An approval keeps the
 * newest report with the marks of that moment: `get` with `approval` reads it.
 *
 * `hold` (IMP-2) makes work items that hold how rules without a test behave today, one for each module, before the spec's
 * own tasks: the items of the spec that change these rules wait for them. A rule that such an item holds already is not
 * held twice. `rulesWithoutTest` counts the rules that are known to have none; whether a rule has one is not known
 * (`tested` null) while the code was not looked at.
 *
 * `apis` (IMP-4) is not of the report: it is what the spec's API contracts change now for those who call them, with the plan
 * of each. It has the kill switch `specs.api_callers`.
 *
 * `oddities` (IMP-7) are the points of what looks wrong whose code is in a file that is touched, or whose rule the spec
 * changes: what is kept on purpose, what is to be fixed, and what nobody decided yet.
 *
 * 403 `feature_disabled` while the kill switch `specs.impact` is off, for `hold` also `specs.hold_behavior`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CODE_USE_KINDS, CODE_USES_LIMITS, CODE_USES_NO_GRAPH } from './specs-code-uses.ts'
import { ApiPlanAnswer } from './specs-api-callers.ts'
import { SpecPhaseSchema } from './specs-approvals.ts'
import { CONTRACT_LIMITS, ContractChangeSchema, ContractComparisonResult } from './specs-contracts.ts'
import { WORK_ITEM_KEY_PATTERN, WORK_ITEM_STATUSES } from './specs-work-items.ts'
import { SpecDocumentKindSchema } from './specs.ts'

export const IMPACT_LIMITS = {
  /** Names a person adds. */
  names: 50,
  /** Starts of a report; what is over is named in `missing`. */
  starts: 200,
  /** Entries listed of a group. */
  entries: 200,
  /** Things of one name that are listed. */
  things: 20,
  /** A report is old after this many commits on a repository's default branch. */
  commits: 50,
  textChars: 500,
  /** Why an entry is not affected. */
  reasonChars: 500,
  /** Marks of one entry that are listed. */
  marks: 20,
  /** Files of tests that are named of a rule that is held. */
  holdTests: 20,
  /** Breaking changes that are named of one contract. */
  apiChanges: 5,
  requestsPerMinute: 10,
} as const

/** What looks wrong on purpose (IMP-7) on top, then code, then what Nexgile has on it. */
export const IMPACT_GROUPS = ['oddities', 'routes', 'jobs', 'code', 'tests', 'rules', 'features', 'designs', 'specs', 'work_items', 'test_cases', 'projects'] as const
export type ImpactGroupName = (typeof IMPACT_GROUPS)[number]
/** The groups that come from the code graph. */
export const IMPACT_CODE_GROUPS = ['routes', 'jobs', 'code', 'tests'] as const

/**
 * How an entry was found. Code: how it uses the thing. `changes`: the spec changes the rule. `evidence`: the lines a rule
 * rests on are in code that is touched; `same_file`: they are elsewhere in such a file. `linked`: the spec links the
 * feature. `links`: the document links or names a file that is touched. `same_feature`: the spec works on a feature of
 * this list, or the item is of such a spec. `checks`: the test case checks a criterion that changes a rule of this list.
 * `same_repository`: the project is connected to it.
 */
export const IMPACT_WAYS = [...CODE_USE_KINDS, 'changes', 'evidence', 'same_file', 'linked', 'links', 'same_feature', 'checks', 'same_repository'] as const
export type ImpactWay = (typeof IMPACT_WAYS)[number]

export const IMPACT_RISKS = ['unknown', 'low', 'medium', 'high', 'critical'] as const

/** Why the code of a repository could not be looked at, or not all of it. */
export const IMPACT_MISSING = [
  ...['no_repository', 'asleep', 'starting', 'not_fetched', 'building', 'too_many_repositories', 'repository_removed', 'start_failed', 'old_version', 'no_answer'] as const,
  ...CODE_USES_NO_GRAPH,
  /** The repository's code is newer than its graph. */
  'newer',
  /** More starts than one report takes, starts the time was over for, and more code than a graph's answer holds. */
  ...['too_many_starts', 'late', 'more'] as const,
] as const
export type ImpactMissingReason = (typeof IMPACT_MISSING)[number]

const count = z.number().int().nonnegative()
const text = z.string().max(IMPACT_LIMITS.textChars)
const file = z.string().max(CODE_USES_LIMITS.fileChars)
const url = z.string().max(2048).nullable()
// eslint-disable-next-line no-control-regex
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]*$/)

/** A name a person adds: a table, a column (`employees.salary`), a routine. `match`: which of several things of the name. */
export const ImpactName = z.strictObject({ name: line(CODE_USES_LIMITS.symbolChars), match: line(CODE_USES_LIMITS.matchChars).optional() })
export type ImpactName = z.output<typeof ImpactName>

export const LookAtImpactBody = z.strictObject({
  /** All names, in their order; left out: those of the last report. */
  names: z.array(ImpactName).max(IMPACT_LIMITS.names).optional(),
  /** Wakes the agent's machine when it sleeps, and waits for its code graph. */
  wake: z.boolean().optional(),
})
export type LookAtImpactBody = z.output<typeof LookAtImpactBody>

/** A thing in the code that a start stands for. */
export const ImpactThing = z.strictObject({ match: z.string().max(CODE_USES_LIMITS.matchChars), name: text, what: z.string().max(40), file: file.nullable(), line: count.nullable(), url, in: text.nullable() })
export type ImpactThing = z.output<typeof ImpactThing>

export const ImpactStart = z.strictObject({
  /** Why the report starts here: a name a person added, code that a rule of `rule` rests on, or a file the design names. */
  origin: z.enum(['name', 'rule', 'file']),
  /** The name as it was added, or the file. */
  name: file,
  /** The repository (`owner/name`); null while no repository has the name. */
  repository: z.string().max(512).nullable(),
  /** The rule whose evidence it is: its id or its words, and whether the spec changes it or only links its feature. */
  rule: z.strictObject({ ref: z.string().max(80).nullable(), text, feature: text, changed: z.boolean() }).nullable(),
  lines: z.strictObject({ from: count, to: count }).nullable(),
  /** `choose`: several things have the name. `not_found`: the code has none, such as a file that is still to be written. `not_asked`: see `missing`. */
  state: z.enum(['found', 'choose', 'not_found', 'not_asked']),
  things: z.array(ImpactThing).max(IMPACT_LIMITS.things),
  /** For a column: how many pieces of code use the table without naming it. */
  column: z.strictObject({ name: text, without: count }).nullable(),
  /** Pieces of code that use it: themselves, and through others. */
  direct: count,
  total: count,
  /** The code graph's level of risk for a change to it. */
  risk: z.enum(IMPACT_RISKS),
})
export type ImpactStart = z.output<typeof ImpactStart>

export const IMPACT_MARKS = ['looked_at', 'not_affected'] as const

/** What somebody said of an entry. */
export const ImpactMark = z.strictObject({
  mark: z.enum(IMPACT_MARKS),
  /** Of `not_affected`. */
  reason: z.string().max(IMPACT_LIMITS.reasonChars).nullable(),
  /** Null when the person deleted their account. */
  byName: z.string().max(200).nullable(),
  at: Timestamp,
  isMine: z.boolean(),
  /** The entry was another one then: the mark counts no more. */
  isChanged: z.boolean(),
})
export type ImpactMark = z.output<typeof ImpactMark>

/** What an entry opens. */
export const ImpactTarget = z.strictObject({
  kind: z.enum(['document', 'spec', 'work_item', 'test_case', 'project', 'open_point']),
  id: Id,
  /** The project's key. */
  project: z.string().max(10),
  documentKind: SpecDocumentKindSchema.nullable(),
  /** A document's name in its address, and the slug of the spec it, or the entry, belongs to. */
  name: z.string().max(200).nullable(),
  spec: z.string().max(64).nullable(),
  number: count.nullable(),
})
export type ImpactTarget = z.output<typeof ImpactTarget>

/** The work item that holds how a rule behaves today (IMP-2). */
export const ImpactHold = z.strictObject({
  item: z.string().regex(WORK_ITEM_KEY_PATTERN),
  status: z.enum(WORK_ITEM_STATUSES),
  /** The number of the test case that a person carries out; null for a rule that automated tests hold. */
  testCase: count.nullable(),
  /** The files of the tests that name the rule, as the check of the item's pull request read them. */
  tests: z.array(file).max(IMPACT_LIMITS.holdTests),
})
export type ImpactHold = z.output<typeof ImpactHold>

export const ImpactEntry = z.strictObject({
  /** The same thing has the same key in every report of the spec. */
  key: z.string().regex(/^[0-9a-f]{32}$/),
  name: text,
  /** Of code its kind (`procedure`, `route`), of a rule its id, of a document its kind, of a work item its status, of an oddity what was decided (`keep`, `fix`, `unknown`); else empty. */
  what: z.string().max(80),
  how: z.enum(IMPACT_WAYS),
  /** 0: the spec itself names it. 1: it uses, or rests on, what changes; 2: it uses such code; and so on. */
  steps: count,
  /** Of code: what it uses on the way, and what it is in. Of a rule: its feature. Of an oddity (`in`): who relies on it. */
  through: text.nullable(),
  in: text.nullable(),
  repository: z.string().max(512).nullable(),
  file: file.nullable(),
  line: count.nullable(),
  url,
  target: ImpactTarget.nullable(),
  /** Its project when it is another one. */
  project: z.strictObject({ key: z.string().max(10), name: z.string().max(200) }).nullable(),
  /**
   * Of a rule: whether a test holds it: a test case that checks a criterion that changes it or that holds it by hand, or
   * tests in the code that reach the code it rests on. Null when nobody knows (no code is named for it, or that was not
   * looked at), and for one who may not read tests.
   */
  tested: z.boolean().nullable(),
  /** Of a rule: how many pieces of test code reach the code it rests on; null when the code was not looked at. */
  testsInCode: count.nullable(),
  /** Of a rule: the newest item that holds how it behaves today, unless that was canceled. */
  hold: ImpactHold.nullable(),
  from: z.array(count).max(10),
  /** The caller's own first, then the newest. */
  marks: z.array(ImpactMark).max(IMPACT_LIMITS.marks),
})
export type ImpactEntry = z.output<typeof ImpactEntry>

export const ImpactGroup = z.strictObject({
  total: count,
  /** Of `total`, those the caller may not open. */
  hidden: count,
  entries: z.array(ImpactEntry).max(IMPACT_LIMITS.entries),
})
export type ImpactGroup = z.output<typeof ImpactGroup>

/**
 * The numbers of the sentence on top: files and their folders (`modules`), starts included, tests left out. Of `rules`,
 * those that are known to have no test, and those nobody knows it of; null for one who may not read tests.
 */
export const ImpactCounts = z.strictObject({ files: count, modules: count, routes: count, jobs: count, rules: count, rulesWithoutTest: count.nullable(), rulesTestUnknown: count.nullable(), specs: count })
export type ImpactCounts = z.output<typeof ImpactCounts>

/** Why a report is to be made again. */
export const IMPACT_OLD_REASONS = ['starts', 'design', 'files', 'commits'] as const

export const ImpactOld = z.strictObject({
  /** `starts`: the spec's rules, features or files are others now; `design`: the design changed; `files`: a commit changed a file of the report; `commits`: more than 50 since. */
  why: z.array(z.enum(IMPACT_OLD_REASONS)).min(1),
  /** Files of the report that changed, and commits since, over all repositories. */
  files: count,
  commits: count,
})
export type ImpactOld = z.output<typeof ImpactOld>

export const ImpactReport = z.strictObject({
  id: Id,
  askedAt: Timestamp,
  askedByName: z.string().max(200).nullable(),
  finishedAt: Timestamp,
  names: z.array(ImpactName).max(IMPACT_LIMITS.names),
  starts: z.array(ImpactStart).max(IMPACT_LIMITS.starts),
  /** The repositories that were looked at, and at which commit. */
  repositories: z.array(z.strictObject({ fullName: z.string().max(512), commit: z.string().max(64).nullable(), builtAt: Timestamp })),
  counts: ImpactCounts,
  groups: z.record(z.enum(IMPACT_GROUPS), ImpactGroup),
  missing: z.array(z.strictObject({ reason: z.enum(IMPACT_MISSING), repository: z.string().max(512).nullable() })),
  /** Listed entries that nobody marked as they are now. */
  open: count,
  old: ImpactOld.nullable(),
})
export type ImpactReport = z.output<typeof ImpactReport>

/** What a contract of the spec changes for those who call its API (IMP-4), read now: it is compared with what clients have. */
export const ImpactApi = z.strictObject({
  documentId: Id,
  name: z.string().max(200),
  /** `not_compared`: the comparison took too long. */
  state: z.enum([...ContractComparisonResult.shape.state.options, 'not_compared']),
  /** The release, the approval (neither name) or the repository's file that it is compared with; null when there is none. */
  base: z.strictObject({ release: z.string().max(200).nullable(), repository: z.string().max(512).nullable(), at: Timestamp.nullable() }).nullable(),
  breaking: count,
  /** Whether anybody had the code looked at, imported a log or added a caller: the numbers say nothing without. */
  isKnown: z.boolean(),
  /** When somebody last looked for callers in the code; null: nobody did. */
  lookedAt: Timestamp.nullable(),
  /** Calls in code that have to change, those whose code does not say, and callers outside, of all breaking changes together. */
  inside: count,
  maybe: count,
  outside: count,
  /** Breaking changes of a route that the code was not searched for: they came into the comparison after the search, or nobody searched. */
  unsearched: count,
  /** The first breaking changes, those that touch most callers on top. */
  changes: z
    .array(ContractChangeSchema.pick({ id: true, where: true, trail: true, message: true, messageKey: true, values: true }).extend({ route: z.string().max(1100).nullable(), /** The first of them, `routeCount` counts all. */ routes: z.array(z.string().max(1100)).max(20), routeCount: count, inside: count, maybe: count, outside: count }))
    .max(IMPACT_LIMITS.apiChanges),
  plan: ApiPlanAnswer,
})
export type ImpactApi = z.output<typeof ImpactApi>
export const ImpactApis = z.strictObject({ items: z.array(ImpactApi).max(CONTRACT_LIMITS.perSpec) })
export type ImpactApis = z.output<typeof ImpactApis>

export const SpecImpact = z.strictObject({
  specId: Id,
  /** The newest report; null before the first. */
  report: ImpactReport.nullable(),
  /** What is being worked out: `waiting` while the agent's machine starts or builds its graph. */
  looking: z.strictObject({ askedAt: Timestamp, askedByName: z.string().max(200).nullable(), state: z.enum(['queued', 'waiting']), wake: z.boolean() }).nullable(),
  /** The last try failed: nothing newer than `report` came of it. */
  failedAt: Timestamp.nullable(),
  /** With `approval`: the approval the report was kept with, and how many entries were open then for whoever gave it. */
  approval: z.strictObject({ id: Id, phase: SpecPhaseSchema, at: Timestamp, byName: z.string().max(200).nullable(), open: count }).nullable(),
})
export type SpecImpact = z.output<typeof SpecImpact>

export const MarkImpactBody = z
  .strictObject({
    /** The report the person looks at. */
    reportId: Id,
    keys: z.array(ImpactEntry.shape.key).min(1).max(IMPACT_LIMITS.entries),
    /** Null takes the person's own mark back. */
    mark: z.enum(IMPACT_MARKS).nullable(),
    reason: z.string().trim().min(1).max(IMPACT_LIMITS.reasonChars).optional(),
  })
  .refine((b) => (b.mark === 'not_affected') === (b.reason !== undefined), { path: ['reason'], message: 'is given with not_affected, and only with it' })
export type MarkImpactBody = z.output<typeof MarkImpactBody>

/** The entries that were marked, as they are now, and how many of the report are still open. */
export const ImpactMarked = z.strictObject({
  reportId: Id,
  entries: z.array(ImpactEntry.pick({ key: true, marks: true })).max(IMPACT_LIMITS.entries),
  open: count,
})
export type ImpactMarked = z.output<typeof ImpactMarked>

export const HoldImpactBody = z.strictObject({
  /** The report the person looks at. */
  reportId: Id,
  /** Rules of the report, of the spec's own project. */
  rules: z
    .array(z.strictObject({
      key: ImpactEntry.shape.key,
      /** No automated test is possible: a draft test case is made for a person, on the system as it is. */
      byHand: z.boolean().optional(),
    }))
    .min(1)
    .max(IMPACT_LIMITS.entries)
    .refine((rules) => new Set(rules.map((r) => r.key)).size === rules.length, { message: 'must not repeat a rule' }),
})
export type HoldImpactBody = z.output<typeof HoldImpactBody>

/** The items that hold the rules now, those that were there already among them, and the entries with their holds. */
export const ImpactHeld = z.strictObject({
  reportId: Id,
  items: z.array(z.strictObject({ key: ImpactHold.shape.item, title: z.string().max(300), rules: count, isNew: z.boolean() })).max(IMPACT_LIMITS.entries),
  entries: z.array(ImpactEntry.pick({ key: true, hold: true })).max(IMPACT_LIMITS.entries),
})
export type ImpactHeld = z.output<typeof ImpactHeld>

const SpecParams = z.strictObject({ orgId: Id, specId: Id })

export const SPECS_IMPACT_ROUTES = {
  'specs.impact.get': defineRoute({
    id: 'specs.impact.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/impact',
    params: SpecParams,
    query: z.strictObject({ approval: Id.optional() }),
    response: SpecImpact,
    auth: 'session',
    scope: 'org',
  }),
  'specs.impact.apis': defineRoute({
    id: 'specs.impact.apis',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/impact/apis',
    params: SpecParams,
    response: ImpactApis,
    auth: 'session',
    scope: 'org',
  }),
  'specs.impact.look': defineRoute({
    id: 'specs.impact.look',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/impact',
    params: SpecParams,
    body: LookAtImpactBody,
    response: SpecImpact,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  /** 409 `conflict` (`details.reason` `newer_report`) when somebody had it looked at again since; 404 for an entry the caller cannot see. */
  'specs.impact.mark': defineRoute({
    id: 'specs.impact.mark',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/specs/:specId/impact/marks',
    params: SpecParams,
    body: MarkImpactBody,
    response: ImpactMarked,
    auth: 'session',
    scope: 'org',
  }),
  /** 409 `conflict` (`details.reason` `newer_report`) as for `mark`, or `rule_gone` for a rule that left its document. 403 when a rule is held by hand and the caller may not write test cases. */
  'specs.impact.hold': defineRoute({
    id: 'specs.impact.hold',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/impact/holds',
    params: SpecParams,
    body: HoldImpactBody,
    response: ImpactHeld,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
} as const
