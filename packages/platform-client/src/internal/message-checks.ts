/**
 * CTL-13 (#2393): what a runner cannot say of a text itself, under PLT-15's rules for runner routes (docs/cloud/message-rules.md):
 *
 * POST /internal/v1/runner/message-rules/service    runner.messageService    asks the checking service of the organisation, which only the platform knows and signs for
 * POST /internal/v1/runner/message-rules/subjects   runner.messageSubjects   asks a model of the organisation which of its subjects a text is about
 *
 * The text comes with signs for everything that a program found in it. It goes on to whoever is asked, and into no table, no log and no error. The organisation
 * and the workspace come from the credential; a person counts only as a member. Whoever gave no answer is an answer too: the runner knows what holds then.
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { Id } from '../schemas/common.ts'
import { MESSAGE_PLACES, MESSAGE_RULE_LIMITS } from '../schemas/message-rules.ts'

/** The part of the routes after `/internal/v1/runner/`. */
export const MESSAGE_CHECKS_ROUTE = 'message-rules'

export const RUNNER_MESSAGE_CHECK_LIMITS = {
  /** Characters of one text. A longer one is not sent: it counts as one that nobody could look at. */
  serviceChars: 1_000_000,
  subjectChars: 320_000,
  /** JSON writes some signs with six bytes. */
  bodyBytes: 6 * 1024 * 1024 + 64 * 1024,
  serviceSeconds: MESSAGE_RULE_LIMITS.serviceSeconds.most + 10,
  subjectSeconds: 110,
} as const
const L = RUNNER_MESSAGE_CHECK_LIMITS

const about = { place: z.enum(MESSAGE_PLACES), userId: Id.optional() }

export const RunnerMessageServiceRequest = z.strictObject({ ruleId: Id, text: z.string().min(1).max(L.serviceChars), ...about })
export type RunnerMessageServiceRequest = z.infer<typeof RunnerMessageServiceRequest>
export const RunnerMessageServiceAnswer = z.discriminatedUnion('said', [
  z.object({ said: z.literal('yes') }),
  z.object({ said: z.literal('no') }),
  z.object({ said: z.literal('changed'), text: z.string().max(L.serviceChars) }),
  z.object({ said: z.literal('away'), problem: z.string().max(300) }),
])
export type RunnerMessageServiceAnswer = z.infer<typeof RunnerMessageServiceAnswer>

export const RunnerMessageSubjectsRequest = z.strictObject({ ruleIds: z.array(Id).min(1).max(MESSAGE_RULE_LIMITS.rules), text: z.string().min(1).max(L.subjectChars), ...about })
export type RunnerMessageSubjectsRequest = z.infer<typeof RunnerMessageSubjectsRequest>
/** Null: there is no model that the platform can ask, or it did not answer. */
export const RunnerMessageSubjectsAnswer = z.object({ about: z.array(Id).max(MESSAGE_RULE_LIMITS.rules).nullable() })
export type RunnerMessageSubjectsAnswer = z.infer<typeof RunnerMessageSubjectsAnswer>
