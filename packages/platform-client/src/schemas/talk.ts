/**
 * EVR-4: a person talks with the agent (docs/cloud/talk-with-the-agent.md).
 *
 * GET    /api/v1/orgs/:orgId/talk                        talk.get      org.read          who speaks the answers, the minutes of a day, and what you used of them
 * PUT    /api/v1/orgs/:orgId/talk                        talk.put      org.update
 * POST   /api/v1/orgs/:orgId/talk/calls                  talk.begin    workspace.create  a talk begins; another one of the same person is over
 * POST   /api/v1/orgs/:orgId/talk/calls/:talkId/beat     talk.beat     workspace.create  it goes on, or ends
 * POST   /api/v1/orgs/:orgId/talk/calls/:talkId/turn     talk.turn     workspace.create  an answer to what was said, as it is written
 * POST   /api/v1/orgs/:orgId/talk/calls/:talkId/speech   talk.speech   workspace.create  a sentence of the answer as sound
 * POST   /api/v1/orgs/:orgId/talk/calls/:talkId/deeds    talk.do       workspace.create  what the person said a clear yes to
 *
 * What is said is turned into text by `ai.dictation.transcribe`. Nothing of a talk is kept here but how long it took: the text stays in the browser, as every
 * chat without a workspace does. An answer only proposes: something happens with `talk.do` alone, which says how the person agreed.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { AI_CONNECTIONS_PER_ORG, AiConnectionSlug, AiModelId, CoworkRulesKnown } from './ai-settings.ts'
import { ALL_WORK_LIMITS, AllWorkKind } from './all-work.ts'
import { BudgetEnd } from './budgets.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { OrgDictationPlace } from './dictation.ts'

export const TALK_LIMITS = {
  /** Minutes of a day for each person, while nobody chose. */
  minutesPerDay: 60,
  minutesMax: 1_440,
  /** What somebody said in one turn, and one sentence for the voice. */
  message: 8_000,
  sentence: 1_000,
  turns: 20,
  turn: 16_000,
  /** Things that one answer proposes. */
  deeds: 3,
  task: 8_000,
} as const

/** A shared connection whose provider has a voice. */
export const TalkVoice = z.strictObject({ connection: AiConnectionSlug, name: z.string().max(100), /** The model that speaks. */ model: z.string().max(200) })
export type TalkVoice = z.infer<typeof TalkVoice>

const Minutes = z.int().min(1).max(TALK_LIMITS.minutesMax).nullable()

export const OrgTalk = z.strictObject({
  /** Where answers get their voice: at any connection that has one, at one, or only in the browser (`OrgDictationPlace`). */
  place: OrgDictationPlace,
  /** The chosen connection is gone or has no voice: until somebody chooses again, only the browser speaks. */
  isGone: z.boolean(),
  voices: z.array(TalkVoice).max(AI_CONNECTIONS_PER_ORG),
  /** Null: no limit. */
  minutesPerDay: Minutes,
  /** Yours of today, in UTC. */
  usedSeconds: z.int().min(0),
  mayTalk: z.boolean(),
  mayChange: z.boolean(),
  version: z.int().min(0),
  updatedAt: Timestamp.nullable(),
})
export type OrgTalk = z.infer<typeof OrgTalk>

export const PutOrgTalkBody = z.strictObject({ expectedVersion: z.int().min(0).max(2_147_483_647), place: OrgDictationPlace, minutesPerDay: Minutes })
export type PutOrgTalkBody = z.input<typeof PutOrgTalkBody>

/** `limit`: the minutes of the day are used. `elsewhere`: the same person began another talk since. */
export const TALK_STATES = ['on', 'limit', 'elsewhere'] as const
export const TalkCall = z.strictObject({
  state: z.enum(TALK_STATES),
  /** Null: no limit. */
  secondsLeft: z.int().min(0).nullable(),
  minutesPerDay: Minutes,
})
export type TalkCall = z.infer<typeof TalkCall>

const WorkRef = { workspaceId: Id, kind: AllWorkKind, id: z.string().min(1).max(ALL_WORK_LIMITS.id) }
export const TalkAbout = z.strictObject(WorkRef)
export type TalkAbout = z.infer<typeof TalkAbout>

const Said = z.string().trim().min(1)

export const TalkTurnBody = z.strictObject({
  message: Said.max(TALK_LIMITS.message),
  /** What was said before, the oldest first. */
  turns: z.array(z.strictObject({ question: z.string().min(1).max(TALK_LIMITS.turn), answer: z.string().min(1).max(TALK_LIMITS.turn) })).max(TALK_LIMITS.turns),
  /** ISO 639-1: the language that the person speaks. */
  language: z.string().regex(/^[a-z]{2}$/),
  /** The chat or thread that the talk was begun from. */
  about: TalkAbout.optional(),
  modelId: AiModelId.optional(),
  rules: CoworkRulesKnown.optional(),
})
export type TalkTurnBody = z.input<typeof TalkTurnBody>

/** What a talk can do, after a yes. `answer`: to what an agent asks; `tell`: a message to one; `start`: a new thread. */
export const TalkDeed = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('answer'), ...WorkRef, askId: z.string().min(1).max(400), answer: z.union([z.strictObject({ text: Said.max(ALL_WORK_LIMITS.answer) }), z.strictObject({ isAllowed: z.boolean() })]) }),
  z.strictObject({ do: z.literal('tell'), ...WorkRef, text: Said.max(TALK_LIMITS.message) }),
  z.strictObject({ do: z.literal('start'), repositoryId: Id, task: Said.max(TALK_LIMITS.task) }),
])
export type TalkDeed = z.infer<typeof TalkDeed>

const Name = z.string().max(400).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** A thing that the answer proposes, as the person is asked about it. */
export const TalkProposal = z.strictObject({
  deed: TalkDeed,
  /** The title of the chat or thread, or the name of the repository. */
  title: Name,
  /** What the agent asks, when this is an answer to it. */
  asked: z.string().max(ALL_WORK_LIMITS.question).nullable(),
  /** A spoken yes is not enough: it cannot be undone, or nobody can tell. */
  needsTap: z.boolean(),
})
export type TalkProposal = z.infer<typeof TalkProposal>

export const TALK_STEPS = ['waiting', 'find', 'read', 'repositories'] as const
export type TalkStep = (typeof TALK_STEPS)[number]
/** A chat or thread that the answer is about, for a link beside it. */
export const TalkShown = z.object({ ...WorkRef, title: z.string(), /** Of a thread: its project, for its address. */ projectId: z.string().nullable() })
export type TalkShown = z.infer<typeof TalkShown>

/** The lines of an answer (NDJSON); an empty one only says that it goes on. The lines of the rules for messages (`CoworkRulesLine`) come as in `ai.cowork`. */
export const TalkLine = z.union([
  z.object({ model: z.string() }),
  z.object({ text: z.string() }),
  z.object({ step: z.enum(TALK_STEPS) }),
  z.object({ proposal: TalkProposal }),
  z.object({ show: TalkShown }),
  /** The person said goodbye. */
  z.object({ bye: z.literal(true) }),
  z.object({ done: z.literal(true), cut: z.boolean().optional() }),
  /**
   * Why there is no answer, in the words of `ai.cowork`, and: `access` (the person may not go on), `limit` and `elsewhere` (the talk is over), `steps` (it found no
   * end), `rules` (the rules of the organisation could not be checked).
   */
  z.object({ error: z.string(), end: BudgetEnd.optional() }),
])
export type TalkLine = z.infer<typeof TalkLine>

export const TalkSpeechBody = z.strictObject({ text: Said.max(TALK_LIMITS.sentence), language: z.string().regex(/^[a-z]{2}$/), connection: AiConnectionSlug.optional() })
export type TalkSpeechBody = z.input<typeof TalkSpeechBody>
/** The sound: 16-bit values with one channel, the lower byte first, so many a second. */
export const TALK_SPEECH_RATE = 24_000
export const TALK_SPEECH_TYPE = 'audio/pcm'
/** Why a sentence has no voice from a connection; the browser speaks it then. */
export const TALK_SPEECH_FAILURES = ['no_voice', 'not_allowed', 'budget', 'busy', 'limit', 'elsewhere', 'failed'] as const
export const TalkSpeechFailure = z.object({ code: z.enum(TALK_SPEECH_FAILURES), end: BudgetEnd.nullable() })
export type TalkSpeechFailure = z.infer<typeof TalkSpeechFailure>

export const TalkDoBody = z.strictObject({
  /** The same again is the same deed. */
  id: z.uuid(),
  deed: TalkDeed,
  /** A deed that needs a tap is refused with `voice`: 409, reason `needs_tap`. */
  yes: z.enum(['voice', 'tap']),
})
export type TalkDoBody = z.input<typeof TalkDoBody>

/** `over`: it does not wait for this any more. `gone`: there is no such chat now. `not_begun`: the thread waits for its turn and takes no message yet. */
export const TalkDone = z.strictObject({
  result: z.enum(['taken', 'over', 'gone', 'not_begun']),
  /** The thread that was started. */
  thread: z.strictObject({ id: Id, workspaceId: Id, title: z.string(), /** Its page in the app; null until it is there. */ link: z.string().nullable() }).nullable(),
})
export type TalkDone = z.infer<typeof TalkDone>

const ORG = z.strictObject({ orgId: Id })
const CALL = z.strictObject({ orgId: Id, talkId: z.uuid() })
const refuse = 'What a person says and hears must never enter the idempotency cache.'

export const TALK_ROUTES = {
  'talk.get': defineRoute({ id: 'talk.get', method: 'GET', path: '/api/v1/orgs/:orgId/talk', params: ORG, response: OrgTalk, auth: 'session', scope: 'org' }),
  'talk.put': defineRoute({ id: 'talk.put', method: 'PUT', path: '/api/v1/orgs/:orgId/talk', params: ORG, body: PutOrgTalkBody, response: OrgTalk, auth: 'session', scope: 'org', maxBodyBytes: 1024, idempotency: 'supported' }),
  'talk.begin': defineRoute({
    id: 'talk.begin', method: 'POST', repeatable: true, path: '/api/v1/orgs/:orgId/talk/calls', params: ORG, body: z.strictObject({ id: z.uuid() }), response: TalkCall, auth: 'session', scope: 'org', maxBodyBytes: 1024,
  }),
  'talk.beat': defineRoute({
    id: 'talk.beat', method: 'POST', path: '/api/v1/orgs/:orgId/talk/calls/:talkId/beat', params: CALL, body: z.strictObject({ isOver: z.boolean() }), response: TalkCall, auth: 'session', scope: 'org', maxBodyBytes: 1024,
  }),
  'talk.turn': defineRoute({
    id: 'talk.turn', method: 'POST', path: '/api/v1/orgs/:orgId/talk/calls/:talkId/turn', params: CALL, body: TalkTurnBody, response: { kind: 'stream', contentTypes: ['application/x-ndjson'] },
    auth: 'session', scope: 'org', maxBodyBytes: 512 * 1024, idempotency: { refuse },
  }),
  'talk.speech': defineRoute({
    id: 'talk.speech', method: 'POST', path: '/api/v1/orgs/:orgId/talk/calls/:talkId/speech', params: CALL, body: TalkSpeechBody, response: { kind: 'stream', contentTypes: [TALK_SPEECH_TYPE, 'application/json'] },
    auth: 'session', scope: 'org', maxBodyBytes: 8 * 1024, idempotency: { refuse },
  }),
  'talk.do': defineRoute({
    id: 'talk.do', method: 'POST', path: '/api/v1/orgs/:orgId/talk/calls/:talkId/deeds', params: CALL, body: TalkDoBody, response: TalkDone, auth: 'session', scope: 'org', maxBodyBytes: 64 * 1024,
    /** A workspace that sleeps wakes up first. */
    answerSeconds: 110,
  }),
} as const
