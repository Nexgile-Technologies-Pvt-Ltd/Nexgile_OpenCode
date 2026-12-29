/**
 * "Why?" beside a rule of a feature document (DBR-3.2): why the lines of code it rests on are as they are, from the commit
 * that changed them, its pull request and the tickets these name.
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why          specs.ruleWhy.get    specs.document.read, with a role on the project
 * POST   /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why          specs.ruleWhy.ask    specs.document.suggest (Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why/source   specs.ruleWhy.keep   specs.document.edit (201)
 *
 * What the document itself names for the rule, such as the meeting that decided it, is there before anybody asks (`named`, #1955): the
 * history of the code knows nothing of a decision that nobody has built yet.
 *
 * An answer is one of three: a `reason` with the words of the text that gives it; `no_reason`: when and in which commit the
 * lines came to what they are, and that nobody wrote why; `not_found`: their history could not be read. A reason is never
 * the agent's guess: its words stand in the text it names, or it is no reason. Who made a change is never said.
 *
 * Asking is an agent job. The same rule asked about again within a day is answered with what is stored, unless its words
 * or its evidence changed since, or something could not be read (`notRead`). Keeping a reason makes it a source of the
 * rule (`change`). Nothing is answered to a person who may not have the agent read the repository (BRN-4). While the kill
 * switch `specs.rule_why` is off, every route here answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { REQUIREMENT_SOURCE_KINDS, REQUIREMENT_SOURCE_LIMITS } from './specs-sources.ts'

export const RULE_WHY_OUTCOMES = ['reason', 'no_reason', 'not_found'] as const
/** Where a reason was written. */
export const RULE_WHY_TEXT_KINDS = ['commit', 'pull_request', 'pull_request_comment', 'ticket', 'code_comment'] as const
/** What could not be read, so that the answer may be missing something. */
export const RULE_WHY_NOT_READ = ['history', 'pull_requests', 'tickets'] as const

const L = REQUIREMENT_SOURCE_LIMITS
const Url = z.string().max(4_096).nullable()

export const RuleWhyAnswer = z.strictObject({
  outcome: z.enum(RULE_WHY_OUTCOMES),
  /** For `reason`: why, in one or two sentences, and where it says so. */
  reason: z.string().max(1_000).nullable(),
  source: z
    .strictObject({
      kind: z.enum(RULE_WHY_TEXT_KINDS),
      /** `commit 4f2a91c03d1e`, `#45`, `BIL-12`, `src/limits.ts:12`. */
      name: z.string().max(1_100),
      title: z.string().max(L.labelChars).nullable(),
      url: Url,
      /** Its own words. */
      quote: z.string().max(L.quoteChars),
    })
    .nullable(),
  /** The commit the answer is about; null for `not_found`. */
  change: z
    .strictObject({
      commit: z.string().max(64),
      date: Timestamp,
      url: Url,
      /** `added`: the lines came in with it. */
      how: z.enum(['changed', 'added']),
      repository: z.string().max(L.codeRepositoryChars),
      file: z.string().max(4_096),
      lineFrom: z.number().int().min(1),
      lineTo: z.number().int().min(1),
      pullRequest: z.strictObject({ name: z.string().max(20), title: z.string().max(L.labelChars), url: Url }).nullable(),
    })
    .nullable(),
  /** The tickets that the texts name: with title and address where one was found, else as they were written. */
  tickets: z.array(z.strictObject({ key: z.string().max(60), title: z.string().max(500).nullable(), url: Url })).max(20),
  /** How many commits changed the lines. */
  changes: z.number().int().min(0),
  notRead: z.array(z.enum(RULE_WHY_NOT_READ)),
})

/** What the document names for a rule besides its code, such as the meeting that decided it. */
export const RuleWhyNamed = z.strictObject({
  kind: z.enum(REQUIREMENT_SOURCE_KINDS),
  name: z.string().max(L.labelChars).nullable(),
  /** Its own words. */
  quote: z.string().max(L.quoteChars),
  at: Timestamp,
  fileId: Id.nullable(),
})
export type RuleWhyNamed = z.infer<typeof RuleWhyNamed>
export const RULE_WHY_NAMED_MAX = 3

export const RULE_WHY_STATES = ['none', 'asking', 'answered', 'failed'] as const

export const RuleWhy = z.strictObject({
  ruleId: Id,
  /** `none`: nobody asked, or the answer was cleared (90 days). */
  state: z.enum(RULE_WHY_STATES),
  askedAt: Timestamp.nullable(),
  /** The agent job that answers, or answered. */
  jobId: Id.nullable(),
  /** For `failed`: a job's `errorCode` (`AGENT_JOB_ERRORS`). */
  errorCode: z.string().max(40).nullable(),
  answer: RuleWhyAnswer.nullable(),
  /** The rule has other words, or other lines of code, than when this was answered. */
  outdated: z.boolean(),
  /** Whether asking (again) starts a job: not while one is at work, nor within a day of a whole answer. */
  canAsk: z.boolean(),
  /** Whether the person may keep this reason as a source of the rule. */
  canKeep: z.boolean(),
  /** The rule has it as a source already. */
  kept: z.boolean(),
  /** The newest of what the document names for the rule besides its code, as far as the reader may open it: nobody has to be asked for these. Absent: nothing. */
  named: z.array(RuleWhyNamed).min(1).max(RULE_WHY_NAMED_MAX).optional(),
})

export type RuleWhyAnswer = z.infer<typeof RuleWhyAnswer>
export type RuleWhy = z.infer<typeof RuleWhy>

const Params = z.strictObject({ orgId: Id, documentId: Id, ruleId: Id })

export const SPECS_RULE_WHY_ROUTES = {
  'specs.ruleWhy.get': defineRoute({
    id: 'specs.ruleWhy.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why',
    params: Params,
    response: RuleWhy,
    auth: 'session',
    scope: 'org',
  }),
  'specs.ruleWhy.ask': defineRoute({
    id: 'specs.ruleWhy.ask',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why',
    params: Params,
    response: RuleWhy,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.ruleWhy.keep': defineRoute({
    id: 'specs.ruleWhy.keep',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why/source',
    params: Params,
    body: z.strictObject({ jobId: Id }),
    response: RuleWhy,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
