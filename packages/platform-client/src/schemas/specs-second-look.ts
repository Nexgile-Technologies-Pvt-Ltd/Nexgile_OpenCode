/**
 * RUL-6: a second look at the code of a feature (docs/specs/second-look.md; service:
 * `apps/platform-api/src/specs/second-look`). An agent that does not see the document writes the feature's rules once more,
 * and the two are compared. Below `/orgs/:orgId/documents/:documentId/second-look`:
 *
 * GET    /        specs.secondLook.get      specs.document.read, with a role on the project: the newest one
 * POST   /        specs.secondLook.start    specs.document.suggest (202): the agent reads the code again
 * POST   /take    specs.secondLook.take     specs.document.suggest: rules of it as suggestions, or as open points
 *
 * Nothing in the document changes by it. A rule that people confirmed takes no suggestion from a second look: where the
 * two contradict each other, it is an open point about the rule (RUL-4). The result is kept with its agent job, 90 days.
 * Nothing is answered to a person who may not have the agent read the repository (BRN-4). Refusals of `start`: 409
 * `conflict` with `details.reason` `no_repository`, `repository_not_read` or `about_release` (the feature is about the code of a
 * release, RPO-10; a look reads the code of today), and 409 `job_running`; of `take`: `looked_again`
 * (another one is there since), `approved` (the document takes no suggestions). While the kill switch `specs.second_look` is
 * off, `start` and `take` answer 403 `feature_disabled`, and what was found can be read.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { ModelWordChoice } from './model-words.ts'
import { FEATURE_RULE_LIMITS } from './specs-feature-rules.ts'
import { OPEN_POINT_STATES } from './specs-open-point-kinds.ts'
import { REQUIREMENT_SOURCE_LIMITS } from './specs-sources.ts'

export const SECOND_LOOK_LIMITS = {
  /** Rules that one answer lists, of both sides. */
  listed: 1_000,
  /** Rules one call takes over. */
  take: 50,
  /** Repositories of the feature that are named as not read. */
  otherRepositories: 20,
} as const

export const SECOND_LOOK_STATES = ['none', 'reading', 'done', 'failed'] as const
export const SECOND_LOOK_REFUSALS = ['no_repository', 'repository_not_read', 'about_release', 'looked_again', 'approved'] as const
export type SecondLookRefusal = (typeof SECOND_LOOK_REFUSALS)[number]

/**
 * Why two rules that are one do not say the same (`rule-comparison.ts` of spec-model): another `number`; a "not" on one side;
 * nearly the same sentence with another `term` in it; the same lines of code in quite other `words`.
 */
export const SECOND_LOOK_DIFFERENCES = ['number', 'negation', 'term', 'words'] as const
export type SecondLookDifference = (typeof SECOND_LOOK_DIFFERENCES)[number]

const Count = z.number().int().min(0)
const RuleText = z.string().max(FEATURE_RULE_LIMITS.ruleChars)
const Repository = z.string().max(REQUIREMENT_SOURCE_LIMITS.codeRepositoryChars)
const SuggestionState = z.enum(['pending', 'accepted', 'rejected', 'outdated', 'withdrawn'])

/** Lines the second look read a rule from, compared with the file where the Git host answered. */
export const SecondLookLines = z.strictObject({ path: z.string().max(4_096), lineFrom: z.number().int().min(1), lineTo: z.number().int().min(1), url: z.string().max(8_192).nullable() })
export type SecondLookLines = z.infer<typeof SecondLookLines>

/** A rule of the document, one of the second look, or both beside each other. */
export const SecondLookPair = z.strictObject({
  /** Its place in the result, for `take`. */
  n: Count,
  /** The rule of the document as it was compared; null: only the second look has it. */
  first: z
    .strictObject({
      ruleId: Id,
      ref: z.string().max(80).nullable(),
      text: RuleText,
      /** A person has confirmed its words. */
      confirmed: z.boolean(),
      /** `changed`: it has other words now; `gone`: it is not in the text any more. */
      now: z.enum(['same', 'changed', 'gone']),
    })
    .nullable(),
  /** What the second look wrote; null: it does not have the rule. */
  second: z
    .strictObject({
      section: z.enum(['requirements', 'behaviour']),
      text: RuleText,
      code: z.array(SecondLookLines).max(5),
      /** What it was concluded from, for a rule that stands in no line. */
      concluded: z.string().max(1_000).nullable(),
    })
    .nullable(),
  /** What says that the two are one rule: the same lines of code, or their words. */
  by: z.enum(['code', 'words']).nullable(),
  /** Why the two do not say the same; null: they do. */
  difference: z.enum(SECOND_LOOK_DIFFERENCES).nullable(),
  /** Of a rule that only the document has: its code is in a repository that this look did not read. */
  elsewhere: z.boolean(),
  /** What was made of it. */
  suggestion: z.strictObject({ id: Id, status: SuggestionState }).nullable(),
  point: z.strictObject({ number: z.number().int().min(1), state: z.enum(OPEN_POINT_STATES) }).nullable(),
  /** What the person can make of it now. */
  may: z.array(z.enum(['suggestion', 'point'])).max(2),
})
export type SecondLookPair = z.infer<typeof SecondLookPair>

export const SecondLookResult = z.strictObject({
  jobId: Id,
  at: Timestamp,
  repository: Repository,
  commit: z.string().max(64),
  /** Repositories with code of the feature that this look did not read. */
  otherRepositories: z.array(Repository).max(SECOND_LOOK_LIMITS.otherRepositories),
  pairs: z.array(SecondLookPair).max(SECOND_LOOK_LIMITS.listed),
  /** Rules that did not fit into the result. */
  left: Count,
  /** TIM-3: the model that read the code; absent while `specs.full_depth` is off. */
  model: z.string().optional(),
})
export type SecondLookResult = z.infer<typeof SecondLookResult>

export const SecondLook = z.strictObject({
  /** Of the newest one. `none`: nobody looked, or the result was cleared (90 days). */
  state: z.enum(SECOND_LOOK_STATES),
  jobId: Id.nullable(),
  startedAt: Timestamp.nullable(),
  startedBy: z.string().max(200).nullable(),
  /** For `failed`: a job's `errorCode` (`AGENT_JOB_ERRORS`). */
  errorCode: z.string().max(40).nullable(),
  costUsd: z.number().min(0),
  /** The newest result, also while another look reads or after one failed. */
  result: SecondLookResult.nullable(),
  /** The document is approved: it takes no suggestions until somebody opens it for changes. */
  approved: z.boolean(),
  enabled: z.boolean(),
  /** Whether the person may start one, and stop the one at work. */
  mayStart: z.boolean(),
  mayStop: z.boolean(),
})
export type SecondLook = z.infer<typeof SecondLook>

/** TIM-3: how hard the work is; Recommended when absent. It means nothing while the words for the models are switched off. */
export const StartSecondLookBody = z.strictObject({ model: ModelWordChoice.optional() })
export type StartSecondLookBody = z.infer<typeof StartSecondLookBody>

export const TakeSecondLookBody = z.strictObject({
  jobId: Id,
  /** `suggestion`: the words of the second look, for the document; `point`: which of the two is right, as an open point about the rule. */
  as: z.enum(['suggestion', 'point']),
  /** By their places in the result (`n`). */
  rules: z.array(z.number().int().min(0).max(SECOND_LOOK_LIMITS.listed)).min(1).max(SECOND_LOOK_LIMITS.take),
})
export type TakeSecondLookBody = z.infer<typeof TakeSecondLookBody>

/** `taken`: what was made now; `left`: rules that changed meanwhile, or of which there is one already. */
export const TakenSecondLook = z.strictObject({ taken: Count, left: Count, look: SecondLook })
export type TakenSecondLook = z.infer<typeof TakenSecondLook>

const PATH = '/api/v1/orgs/:orgId/documents/:documentId/second-look'
const Params = z.strictObject({ orgId: Id, documentId: Id })
const session = { params: Params, auth: 'session', scope: 'org' } as const

export const SPECS_SECOND_LOOK_ROUTES = {
  'specs.secondLook.get': defineRoute({ id: 'specs.secondLook.get', method: 'GET', path: PATH, response: SecondLook, ...session }),
  'specs.secondLook.start': defineRoute({ id: 'specs.secondLook.start', method: 'POST', path: PATH, body: StartSecondLookBody.optional(), response: SecondLook, status: 202, idempotency: 'supported', ...session }),
  'specs.secondLook.take': defineRoute({ id: 'specs.secondLook.take', method: 'POST', path: `${PATH}/take`, body: TakeSecondLookBody, response: TakenSecondLook, idempotency: 'supported', ...session }),
} as const
