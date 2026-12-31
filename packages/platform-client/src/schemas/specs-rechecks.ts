/**
 * RUL-7: what changed in the code since the rules of the feature documents were read (docs/specs/feature-rechecks.md;
 * service: `apps/platform-api/src/specs/feature-rechecks`). Below
 * `/orgs/:orgId/spec-projects/:projectId/feature-rechecks`:
 *
 * GET    /                                              specs.rechecks.latest      specs.document.read: the newest one
 * POST   /                                              specs.rechecks.create      specs.document.edit (201): looks what changed
 * POST   /:recheckId/start, /stop                       specs.rechecks.start …     specs.document.edit: the agent reads what changed
 * POST   /:recheckId/features/:documentId/take-lines    specs.rechecks.takeLines   specs.document.edit
 * POST   /:recheckId/features/:documentId/settle        specs.rechecks.settle      specs.document.edit: right as the code is now
 *
 * A look costs nothing: no agent takes part. Each feature is `unchanged`, `moved` (the code is elsewhere or written
 * differently, and says the same), `changed` (the agent has to read the difference), `gone` (none of its code is left;
 * the document stays), or `unknown` with a `reason`. What the agent finds becomes suggestions. A project has one at a time
 * that looks or reads (409 `conflict`, `details.reason` `recheck_active`); one that is not in a state for what is asked
 * answers `recheck_state`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SPEC_FEATURE_LIMITS } from './limits-and-names.ts'
import { CODE_COVERAGE_ERRORS } from './specs-design-docs.ts'
import { FEATURE_RULE_LIMITS } from './specs-feature-rules.ts'

export const RECHECK_LIMITS = {
  /** Changed files of one feature that are compared; with more it has to be written anew. */
  filesPerFeature: 300,
  /** Changed files that one look compares; features after that wait for the next look. */
  filesPerLook: 2_000,
  /** Changed files of others that are looked at for lines that went there. */
  otherFiles: 100,
  /** What the agent says of the rules of one feature. */
  findings: 130,
  /** Rules the agent could not judge that are named. */
  unsaidNamed: 50,
  /** Features the agent reads at the same time. */
  atOnce: 3,
} as const

export const RECHECK_STATES = ['looking', 'ready', 'reading', 'stopped', 'done', 'failed'] as const
export type RecheckState = (typeof RECHECK_STATES)[number]
export const RECHECK_VERDICTS = ['unchanged', 'moved', 'changed', 'gone', 'unknown'] as const
export type RecheckVerdict = (typeof RECHECK_VERDICTS)[number]
export const RECHECK_REASONS = [
  ...CODE_COVERAGE_ERRORS,
  /** Nothing said before at which commit its rules were right: it is compared from now on. */
  'first_look',
  /** It has no code links and no evidence. */
  'no_code',
  /** The commit its rules were right at is not in the repository any more: it is compared from now on. */
  'commit_gone',
  /** The host does not name every file of the repository. */
  'files_unknown',
  'too_many_files',
  /** The look compared as many files as one may: the next one goes on. */
  'not_yet',
  'internal',
] as const
export type RecheckReason = (typeof RECHECK_REASONS)[number]
export const RECHECK_REFUSALS = ['recheck_active', 'recheck_state'] as const
export type RecheckRefusal = (typeof RECHECK_REFUSALS)[number]
/** What the audit entry `specs.feature_recheck.changed` says happened. */
export const RECHECK_CHANGES = ['created', 'looked', 'started', 'stopped', 'settled', 'done', 'failed'] as const
export type RecheckChange = (typeof RECHECK_CHANGES)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const RuleText = z.string().max(FEATURE_RULE_LIMITS.ruleChars)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const Range = z.strictObject({ lowUsd: Usd, highUsd: Usd })

export const RecheckFinding = z.strictObject({
  verdict: z.enum(['changed', 'gone', 'new']),
  ref: z.string().max(80).nullable(),
  /** The rule as it was; null for a new one. */
  before: RuleText.nullable(),
  /** What it says instead; null for one that is gone. */
  after: RuleText.nullable(),
  why: z.string().max(1_000),
  /** Null: there is none, because the document is approved, somebody changed the rule meanwhile, or the code was decided to be wrong (`decided`). */
  suggestion: z.strictObject({ id: Id, status: z.enum(['pending', 'accepted', 'rejected', 'outdated', 'withdrawn']) }).nullable(),
  /** The number of the difference in which a person decided that the rule is right and the code is not: its value was not suggested. */
  decided: z.number().int().min(1).optional(),
  /**
   * The people who had confirmed the rule and are asked which words are right. `said` is what they answered: missing while
   * the rule waits in their queue, `new` also when they say that a rule that is gone does not hold any more.
   */
  asked: z.array(Person.extend({ said: z.enum(['new', 'old', 'other', 'unknown']).optional() })).max(20),
})
export type RecheckFinding = z.infer<typeof RecheckFinding>

export const FeatureRecheckItem = z.strictObject({
  feature: z.strictObject({ id: Id, name: z.string().max(200), title: z.string().max(4_000) }),
  verdict: z.enum(RECHECK_VERDICTS),
  /** Of an `unknown` one; of a `changed` one why a repository of its code was left out: that one is compared again next time. */
  reason: z.enum(RECHECK_REASONS).nullable(),
  files: z.strictObject({ moved: Count, changed: Count, gone: Count }),
  /** The evidence of its rules: found in the code, and not (any more). */
  evidence: z.strictObject({ found: Count, lost: Count }),
  commits: z.array(z.strictObject({ repository: z.string().max(400), from: z.string().max(64).nullable(), to: z.string().max(64) })).max(200),
  /** Of a `changed` one: whether the agent has read it. */
  state: z.enum(['waiting', 'reading', 'done', 'failed']).nullable(),
  /** Why the agent could not read it, or `cut`: it read a part. */
  error: z.string().max(80).nullable(),
  jobId: Id.nullable(),
  findings: z.array(RecheckFinding).max(RECHECK_LIMITS.findings),
  /** Rules the agent found right although their code changed, and those of them whose evidence still names the old lines. */
  right: Count,
  rightWaiting: Count,
  /** Rules the change can have touched and the agent could not judge: how many, and the first of them, shortened. */
  unsaid: z.strictObject({ rules: Count, named: z.array(z.strictObject({ ref: z.string().max(80).nullable(), text: RuleText })).max(RECHECK_LIMITS.unsaidNamed) }),
  /** The next look compares from the commits of this one: nothing is left to look at here. */
  settled: z.boolean(),
  costUsd: Usd,
})
export type FeatureRecheckItem = z.infer<typeof FeatureRecheckItem>

export const FeatureRecheck = z.strictObject({
  id: Id,
  state: z.enum(RECHECK_STATES),
  /** Of `failed` and `stopped`: why (`RECHECK_REASONS`, or the refusal of an agent job); null when a person stopped it. */
  error: z.string().max(80).nullable(),
  createdBy: Person.nullable(),
  startedBy: Person.nullable(),
  createdAt: Timestamp,
  lookedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  items: z.array(FeatureRecheckItem).max(SPEC_FEATURE_LIMITS.perProject * 2),
  /** What the agent will cost for what is left, and what reading everything again would. Null: nothing is left to read. */
  estimate: z.strictObject({ ...Range.shape, features: Count, files: Count, whole: z.strictObject({ ...Range.shape, features: Count, files: Count }) }).nullable(),
  spentUsd: Usd,
  allowed: z.array(z.enum(['start', 'stop'])).max(2),
})
export type FeatureRecheck = z.infer<typeof FeatureRecheck>

/** `mayLook`: whether the person may look what changed, and have it read. */
export const LatestFeatureRecheck = z.strictObject({ recheck: FeatureRecheck.nullable(), enabled: z.boolean(), mayLook: z.boolean() })
export type LatestFeatureRecheck = z.infer<typeof LatestFeatureRecheck>

/** `taken`: evidence that names the lines of now; `left`: what somebody else decided, or what changed again since. */
export const TakenRecheckLines = z.strictObject({ taken: Count, left: Count })
export type TakenRecheckLines = z.infer<typeof TakenRecheckLines>

const RECHECKS = '/api/v1/orgs/:orgId/spec-projects/:projectId/feature-rechecks'
const RECHECK = `${RECHECKS}/:recheckId`
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const RecheckParams = z.strictObject({ orgId: Id, projectId: Id, recheckId: Id })
const ItemParams = z.strictObject({ orgId: Id, projectId: Id, recheckId: Id, documentId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_RECHECK_ROUTES = {
  'specs.rechecks.latest': defineRoute({ id: 'specs.rechecks.latest', method: 'GET', path: RECHECKS, params: ProjectParams, response: LatestFeatureRecheck, ...session }),
  'specs.rechecks.create': defineRoute({ id: 'specs.rechecks.create', method: 'POST', path: RECHECKS, params: ProjectParams, response: FeatureRecheck, status: 201, idempotency: 'supported', ...session }),
  'specs.rechecks.start': defineRoute({ id: 'specs.rechecks.start', method: 'POST', path: `${RECHECK}/start`, params: RecheckParams, response: FeatureRecheck, ...session }),
  'specs.rechecks.stop': defineRoute({ id: 'specs.rechecks.stop', method: 'POST', path: `${RECHECK}/stop`, params: RecheckParams, response: FeatureRecheck, ...session }),
  'specs.rechecks.settle': defineRoute({ id: 'specs.rechecks.settle', method: 'POST', path: `${RECHECK}/features/:documentId/settle`, params: ItemParams, response: FeatureRecheck, ...session }),
  'specs.rechecks.takeLines': defineRoute({ id: 'specs.rechecks.takeLines', method: 'POST', path: `${RECHECK}/features/:documentId/take-lines`, params: ItemParams, response: TakenRecheckLines, ...session }),
} as const
