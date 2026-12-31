/**
 * Several models answer one hard question and judge each other (NXT-2, docs/specs/ask-the-agent.md#ask-several).
 *
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/several-answers/offer   specs.severalAnswers.offer   specs.project.view
 * GET  /api/v1/orgs/:orgId/spec-several-answers/:severalId                  specs.severalAnswers.get     the chat's own person
 * POST /api/v1/orgs/:orgId/spec-several-answers/:severalId/again            specs.severalAnswers.again   the chat's own person
 *
 * It is asked in a chat (`specs.agentChats.send` with `several`), and its answer is an answer of that chat: stopped with `specs.agentChats.cancel`,
 * followed by the chat's stream (`several` of the message), deleted with the chat, and seen by its person only. Everybody else gets 404.
 *
 * - **offer** says which models can be asked, which ones are asked when nobody chooses, and what it would cost. It is a POST because the question
 *   goes into the price and has no place in an address; it changes nothing.
 * - **get** answers all of it: each answer, how each was judged, what is left, and what each part cost. The names of the models are there for the
 *   person who asked; no model is told them.
 * - **again** asks the same question of the same models once more, in the same chat.
 *
 * All three are for a session only. Switch `specs.several_answers`: while off, 403 `feature_disabled` for `offer`, `again` and a `several` that is
 * sent; what was answered before can still be read.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AGENT_CHAT_LIMITS, AgentChatCitation, AgentChatMessageContext, AgentChatModelChoice, AgentChatReference, SentAgentChatMessage } from './specs-agent-chat.ts'
import { SEVERAL_ANSWERS_MODELS, SEVERAL_ANSWERS_REASONS, SeveralAnswersLine } from './specs-several-line.ts'

export const SEVERAL_ANSWERS_LIMITS = {
  /** Models that `offer` lists. */
  models: 60,
  answerChars: 40_000,
  headlineChars: 200,
  sentenceChars: 2_000,
  recommendationChars: 12_000,
  /** Lines of one part of the result. */
  lines: 10,
  sources: 100,
} as const
const L = SEVERAL_ANSWERS_LIMITS

const Usd = z.number().min(0)

/** What an answer is called: never by the name of its model. */
export const SEVERAL_ANSWER_KEYS = ['A', 'B', 'C', 'D'] as const
export const SeveralAnswerKey = z.enum(SEVERAL_ANSWER_KEYS)
export type SeveralAnswerKey = z.infer<typeof SeveralAnswerKey>

// ── before it is asked ──────────────────────────────────────────────────────

/** Why nobody can ask several: fewer than two models; Nexgile's own model, of which there is one; a guest, who chooses no model; no AI connection. */
export const SEVERAL_ANSWERS_HINDRANCES = ['one_model', 'nexgile_model', 'guest', 'no_ai_connection'] as const
export type SeveralAnswersHindrance = (typeof SEVERAL_ANSWERS_HINDRANCES)[number]

export const SeveralAnswersModel = z.strictObject({
  ...AgentChatModelChoice.shape,
  connectionName: z.string().max(200),
  /** It is one of those that are asked now: the chosen ones, or those that are asked when nobody chooses. */
  isAsked: z.boolean(),
  /** What its answer and its judgement cost about; null: no price is known. */
  costUsd: Usd.nullable(),
})
export type SeveralAnswersModel = z.infer<typeof SeveralAnswersModel>

export const SeveralAnswersOffer = z.strictObject({
  hindrance: z.enum(SEVERAL_ANSWERS_HINDRANCES).nullable(),
  /** The strongest first. A model that two connections have stands here once. */
  models: z.array(SeveralAnswersModel).max(L.models),
  /** About what it costs in all, and what one answer would; null: of one of them no price is known. */
  costUsd: Usd.nullable(),
  oneUsd: Usd.nullable(),
  /** It is stopped when it reaches this. */
  mostUsd: Usd,
})
export type SeveralAnswersOffer = z.infer<typeof SeveralAnswersOffer>

export const SeveralAnswersOfferBody = z.strictObject({
  /** The question as far as it is written, and what it is about: what has to be read for it goes into the price. */
  text: z.string().max(AGENT_CHAT_LIMITS.messageChars * 2).optional(),
  context: AgentChatMessageContext.nullable().optional(),
  references: z.array(AgentChatReference).max(AGENT_CHAT_LIMITS.referencesPerMessage).optional(),
  /** Absent: those that are asked when nobody chooses. */
  models: z.array(AgentChatModelChoice).max(SEVERAL_ANSWERS_MODELS.most).optional(),
})
export type SeveralAnswersOfferBody = z.infer<typeof SeveralAnswersOfferBody>

// ── what came of it ─────────────────────────────────────────────────────────

const Sentence = z.string().max(L.sentenceChars)
const Sentences = z.array(Sentence).max(L.lines)

export const SEVERAL_ANSWER_STATES = ['waiting', 'done', 'failed'] as const
export const SeveralAnswer = z.strictObject({
  key: SeveralAnswerKey,
  state: z.enum(SEVERAL_ANSWER_STATES),
  /** Why there is no answer. */
  reason: z.enum(SEVERAL_ANSWERS_REASONS).nullable(),
  /** The answer in a few words, and what sets it apart from the others. */
  headline: z.string().max(L.headlineChars),
  line: z.string().max(L.headlineChars),
  /** Markdown; its links are in `citations`. */
  text: z.string().max(L.answerChars),
  costUsd: Usd.nullable(),
  /** What this model's judgement cost. */
  judgementUsd: Usd.nullable(),
  /** 1 is the best; two may share one. Null: nobody judged it. */
  place: z.number().int().min(1).max(SEVERAL_ANSWERS_MODELS.most).nullable(),
  /** What each model that judged gave it; null: its own answer (`isOwn`), or it gave no order. */
  places: z.array(z.strictObject({ judge: SeveralAnswerKey, place: z.number().int().min(1).max(SEVERAL_ANSWERS_MODELS.most).nullable(), isOwn: z.boolean() })).max(SEVERAL_ANSWERS_MODELS.most),
  sum: z.number().int().min(0),
  /** For the person who asked. */
  model: z.string().max(200),
  connectionName: z.string().max(200),
})
export type SeveralAnswer = z.infer<typeof SeveralAnswer>

export const SeveralJudgement = z.strictObject({
  judge: SeveralAnswerKey,
  /** It put the answers in no order that can be used. */
  failed: z.boolean(),
  why: Sentence,
  wrong: z.array(z.strictObject({ answer: SeveralAnswerKey, what: Sentence })).max(L.lines),
  nobody: Sentences,
})
export type SeveralJudgement = z.infer<typeof SeveralJudgement>

export const SeveralAnswersResult = z.strictObject({
  recommendation: z.string().max(L.recommendationChars),
  /** What all of them say, what none could say, and what can go wrong with the recommendation. */
  agree: Sentences,
  nobody: Sentences,
  risks: Sentences,
  differ: z.array(z.strictObject({ about: z.string().max(400), says: z.array(z.strictObject({ key: SeveralAnswerKey, what: Sentence })).max(SEVERAL_ANSWERS_MODELS.most), why: Sentence })).max(L.lines),
  costUsd: Usd,
})
export type SeveralAnswersResult = z.infer<typeof SeveralAnswersResult>

export const SeveralAnswers = z.strictObject({
  line: SeveralAnswersLine,
  projectId: Id,
  chatId: Id,
  messageId: Id,
  question: z.string().max(AGENT_CHAT_LIMITS.textChars),
  askedAt: Timestamp,
  /** The document that the question is about. */
  document: z.strictObject({ id: Id, title: z.string().max(400), kind: z.string().max(40) }).nullable(),
  answers: z.array(SeveralAnswer).max(SEVERAL_ANSWERS_MODELS.most),
  judgements: z.array(SeveralJudgement).max(SEVERAL_ANSWERS_MODELS.most),
  /** Null while it works, when fewer than two answered, and when nobody could write it: then the answer in the first place stands for it. */
  result: SeveralAnswersResult.nullable(),
  /** The links of every text in it. */
  citations: z.array(AgentChatCitation).max(L.sources * 2),
  /** What all of them read, by name, and how much more there was. */
  sources: z.array(z.string().max(400)).max(L.sources),
  sourcesLeftOut: z.number().int().min(0),
  mostUsd: Usd,
  /** The switch is on, and nothing is at work in this chat. */
  mayAskAgain: z.boolean(),
})
export type SeveralAnswers = z.infer<typeof SeveralAnswers>

const OfOne = z.strictObject({ orgId: Id, severalId: Id })

export const SPECS_SEVERAL_ANSWERS_ROUTES = {
  'specs.severalAnswers.offer': defineRoute({
    id: 'specs.severalAnswers.offer', method: 'POST', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/several-answers/offer', params: z.strictObject({ orgId: Id, projectId: Id }), body: SeveralAnswersOfferBody,
    response: SeveralAnswersOffer, auth: 'session', scope: 'org', maxBodyBytes: 524_288,
  }),
  'specs.severalAnswers.get': defineRoute({
    id: 'specs.severalAnswers.get', method: 'GET', path: '/api/v1/orgs/:orgId/spec-several-answers/:severalId', params: OfOne,
    response: SeveralAnswers, auth: 'session', scope: 'org',
  }),
  'specs.severalAnswers.again': defineRoute({
    id: 'specs.severalAnswers.again', method: 'POST', path: '/api/v1/orgs/:orgId/spec-several-answers/:severalId/again', params: OfOne, body: z.strictObject({}),
    response: SentAgentChatMessage, status: 202, auth: 'session', scope: 'org', idempotency: 'supported',
  }),
} as const
