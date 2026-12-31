/**
 * SOU-2: a difference is a flag at its sentence.
 *
 * GET  /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/proposals/:proposalId/flags   specs.flags.proposed  specs.read
 * POST /api/v1/orgs/:orgId/documents/:documentId/comment-threads/:threadId/decide                specs.flags.decide    specs.document.suggest
 *
 * An agent that writes a page gives with it what its sources do not agree on: at which criterion, what kind of difference it is
 * (`FINDING_KINDS`), the words of the other place, what it wrote for now and why, and the answers a person can choose from. The flags wait
 * with the proposal (`proposed` shows them, with the other place as the reader may open it). Once the page is there, each one is a comment
 * with that kind at its sentence, and so it is counted and shown as every finding is.
 *
 * `decide`: a person takes one of the answers. One that changes the text becomes a suggestion that settles the flag, as the answer of a walk
 * does (specs-review-walk.ts); one that keeps the text (`keep`) resolves it. `alsoOn` names the open flags on other pages that rest on
 * the same words of the same place: they are decided the same way, each in its own page, or left where they have no such answer.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { ANSWER_LIMITS, AnswerNumber, CommentPlace, FINDING_KINDS, FLAG_LIMITS, FlagAnswerView } from './specs-comments.ts'
import { TakenOffer } from './specs-offers.ts'

/** Characters of the reason that a person gives with a decision. */
export const FLAG_REASON_CHARS = 200

/**
 * A flag that waits with a proposed page. For whoever may not open the other place it is a kind and a question: what that place says, and the
 * answers, are left out.
 */
export const ProposedFlag = z.strictObject({
  /** Its place in the proposed text, as a source has it: the id of a criterion or a rule, or the address of a heading (`#overview`). */
  anchor: z.string().min(1).max(200),
  /** The words of that line. */
  line: z.string().max(FLAG_LIMITS.lineChars),
  kind: z.enum(FINDING_KINDS),
  question: z.string().min(1).max(ANSWER_LIMITS.questionChars),
  says: z.string().max(FLAG_LIMITS.saysChars).nullable(),
  wrote: z.string().max(FLAG_LIMITS.wroteChars).nullable(),
  answers: z.array(FlagAnswerView).max(ANSWER_LIMITS.answers),
  recommended: AnswerNumber.nullable(),
  other: CommentPlace.nullable(),
})
export type ProposedFlag = z.infer<typeof ProposedFlag>

/** The flags of a proposed page, in the order of its text. */
export const ProposedFlags = z.strictObject({ items: z.array(ProposedFlag).max(FLAG_LIMITS.perPage) })
export type ProposedFlags = z.infer<typeof ProposedFlags>

/** What became of the flags of a page that was made. */
export const RaisedFlags = z.strictObject({
  /** Those that stand at their sentence now. */
  made: z.number().int().min(0).max(FLAG_LIMITS.perPage),
  /** Not made: an open comment there says it already, or somebody closed the same flag before. */
  known: z.number().int().min(0).max(FLAG_LIMITS.perPage),
  /** Not made yet: they are tried again by themselves. */
  waiting: z.number().int().min(0).max(FLAG_LIMITS.perPage),
})
export type RaisedFlags = z.infer<typeof RaisedFlags>

export const DecideFlagBody = z.strictObject({
  /** The answer, by its place among the answers of the question that was made at `madeAt` (`question` of the thread). */
  madeAt: Timestamp,
  n: AnswerNumber,
  /** Accepted at once, where the person may. */
  accept: z.boolean().default(false),
  /** Why, in the words of the person: it stays with the decision. */
  reason: z.string().trim().min(1).max(FLAG_REASON_CHARS).optional(),
  /** The flags of `alsoOn` that are decided the same way. */
  also: z.array(Id).max(FLAG_LIMITS.alsoOn).optional(),
})
export type DecideFlagBody = z.input<typeof DecideFlagBody>

/** `kept`: the text stays, and the flag is resolved. Otherwise the change waits or was accepted, or `reason` says why not. */
export const DecidedFlag = TakenOffer.extend({ state: z.enum(['kept', 'accepted', 'waits', 'refused']), reason: TakenOffer.shape.reason.or(z.literal('no_such_answer')) })
export type DecidedFlag = z.infer<typeof DecidedFlag>

/** The flag itself first, then those of `also` in their order. */
export const DecidedFlags = z.strictObject({ items: z.array(DecidedFlag).min(1).max(FLAG_LIMITS.alsoOn + 1) })
export type DecidedFlags = z.infer<typeof DecidedFlags>

export const SPECS_FLAG_ROUTES = {
  'specs.flags.proposed': defineRoute({
    id: 'specs.flags.proposed',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/proposals/:proposalId/flags',
    params: z.strictObject({ orgId: Id, chatId: Id, messageId: Id, proposalId: z.string().regex(/^p[0-9]{1,2}$/) }),
    response: ProposedFlags,
    auth: 'session',
    scope: 'org',
  }),
  'specs.flags.decide': defineRoute({
    id: 'specs.flags.decide',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads/:threadId/decide',
    params: z.strictObject({ orgId: Id, documentId: Id, threadId: Id }),
    body: DecideFlagBody,
    response: DecidedFlags,
    auth: 'session',
    scope: 'org',
  }),
} as const
