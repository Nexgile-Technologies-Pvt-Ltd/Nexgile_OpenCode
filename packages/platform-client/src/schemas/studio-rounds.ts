/**
 * Rounds of simulated users in Studio (QUA-4, docs/agents/simulated-users.md): each of them talks with an agent of a draft about each wish, in an
 * area for tests of a connected Runtime, until the round is done or its money is used up. Each conversation can be read as soon as it is over.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/rounds, all of it behind the switch `studio.gaps.qua`:
 *
 * GET    /                              studio.rounds.list    studio.project.view   the newest ones, where one can run, and what a conversation cost last
 * POST   /                              studio.rounds.start   studio.package.edit
 * GET    /:roundId                      studio.rounds.get     studio.project.view   one, with a line for each conversation that is over
 * POST   /:roundId/stop                 studio.rounds.stop    studio.package.edit
 * GET    /:roundId/talks/:place         studio.rounds.talk    studio.project.view   one conversation, as the Runtime told it
 * PUT    /:roundId/talks/:place/verdict studio.rounds.judge   studio.package.edit   what a person says of it, in place of the judge
 *
 * A conversation is a `TalkReport` of `@nexgile/agent-spec/simulate`, which the Runtime writes and the page reads. This package does not know the
 * format of agents, so it comes through as it is. Everything of a round is deleted 30 days after it was started.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

/** The first six are `ROUND_LIMITS` of `@nexgile/agent-spec/simulate`. */
export const STUDIO_ROUND_LIMITS = {
  users: 20,
  wishes: 20,
  conversations: 200,
  /** Messages of a simulated user in one conversation. */
  turns: 30,
  atOnce: 10,
  /** US dollars. */
  usd: 500,
  /** Rounds in one part of the list. */
  list: 50,
  /** Bytes of the conversations of one round. What comes after that is kept without its messages. */
  storedBytes: 64 * 1024 * 1024,
  /** Characters with which a person says why a conversation is good or not. */
  note: 500,
  /** Days after which everything of a round is deleted. */
  days: 30,
} as const
const L = STUDIO_ROUND_LIMITS

const Count = z.number().int().min(0)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
/** The id of an area, a wish, a workflow or an agent, as the settings of a Runtime or a package have it. */
const Name = z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9-]*$/, 'is a name: small letters, digits and "-"')
const once = (list: readonly string[]): boolean => new Set(list).size === list.length

/** A file of `personas/`, or `ready:` and the id of one that comes with the program. */
export const StudioRoundUserName = z.string().max(110).regex(/^(?:ready:)?[a-z0-9][a-z0-9-]*$/, 'is the name of a file in personas/, or "ready:" and the id of a ready one')

export const StudioRoundNew = z
  .strictObject({
    version: Version,
    runtimeId: Id,
    area: Name,
    users: z.array(StudioRoundUserName).min(1).max(L.users).refine(once, 'has one of them twice'),
    wishes: z.array(Name).min(1).max(L.wishes).refine(once, 'has one of them twice'),
    turns: z.number().int().min(1).max(L.turns),
    /** The most that all of it may cost, in US dollars. */
    usd: z.string().regex(/^\d{1,3}(?:\.\d{1,2})?$/, 'is an amount in US dollars, such as "1.50"').refine((usd) => Number(usd) > 0 && Number(usd) <= L.usd, `is more than 0 and at most ${L.usd}`),
    atOnce: z.number().int().min(1).max(L.atOnce).default(5),
    /** The number for chance: the same one begins the same conversations in the same way. */
    seed: z.number().int().min(0).max(2_147_483_647).default(1),
  })
  .refine(({ users, wishes }) => users.length * wishes.length <= L.conversations, { message: `is too long: a round has at most ${L.conversations} conversations`, path: ['wishes'] })
export type StudioRoundNew = z.infer<typeof StudioRoundNew>

/**
 * `waiting`: no Runtime has taken it yet. `failed`: it came to no end, and `message` says why. `done`: `ended` says whether every conversation took
 * place (`all`), or the money was used up (`money`). What is over by then can be read in every state.
 */
export const STUDIO_ROUND_STATES = ['waiting', 'running', 'done', 'failed', 'stopped'] as const
export type StudioRoundState = (typeof STUDIO_ROUND_STATES)[number]

export const StudioRound = z.strictObject({
  id: Id,
  version: Version,
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  /** The conversation at the place p is that of the user p / wishes about the wish p % wishes. */
  users: z.array(z.strictObject({ name: z.string(), title: z.string(), attacks: z.boolean() })),
  wishes: z.array(z.strictObject({ id: z.string(), title: z.string(), refused: z.boolean() })),
  turns: Count,
  atOnce: Count,
  seed: Count,
  usd: Usd,
  /** What the Runtime said before the first message. Null: not yet, or it does not know the price of a model. */
  expectedUsd: Usd.nullable(),
  costUsd: Usd,
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
  state: z.enum(STUDIO_ROUND_STATES),
  ended: z.enum(['all', 'money']).nullable(),
  message: z.string().nullable(),
  /** The conversations that are over, and how they went. What a person said of one counts, and not the judge. */
  counts: z.strictObject({
    over: Count, good: Count, notGood: Count, unknown: Count,
    /** Those of `notGood` whose user did not get what they were to get. */
    missed: Count,
  }),
})
export type StudioRound = z.infer<typeof StudioRound>

export const STUDIO_TALK_RESULTS = ['good', 'not_good', 'unknown'] as const
export type StudioTalkResult = (typeof STUDIO_TALK_RESULTS)[number]

export const StudioRoundLine = z.strictObject({
  place: Count,
  /** What the program says. */
  result: z.enum(STUDIO_TALK_RESULTS),
  /** How it ended: `TALK_ENDS` of `@nexgile/agent-spec/simulate`. */
  ended: z.string(),
  turns: Count,
  reached: z.boolean().nullable(),
  costUsd: Usd,
  verdict: z.enum(['good', 'not_good']).nullable(),
})
export type StudioRoundLine = z.infer<typeof StudioRoundLine>

export const StudioRoundLook = z.strictObject({
  round: StudioRound,
  talks: z.array(StudioRoundLine),
  /** What the conversations that are not good have in common, in one or two sentences of a model. */
  common: z.string().nullable(),
  /** The models that worked, by their roles. */
  models: z.record(z.string(), z.string()),
  /** The newest version of the project. */
  newestVersion: Version,
})
export type StudioRoundLook = z.infer<typeof StudioRoundLook>

export const StudioRoundPlace = z.strictObject({
  runtimeId: Id,
  name: z.string(),
  area: z.string(),
  isThere: z.boolean(),
  /** Its program does not know this order yet. */
  isTooOld: z.boolean(),
  /** The roles of the models of the area. Null: the program does not say. */
  roles: z.array(z.string()).nullable(),
})
export type StudioRoundPlace = z.infer<typeof StudioRoundPlace>

export const StudioRoundList = z.strictObject({
  rounds: z.array(StudioRound),
  more: z.boolean(),
  places: z.array(StudioRoundPlace),
  /** What one conversation of the last round cost on average. Null: there is none yet. */
  eachUsd: Usd.nullable(),
})
export type StudioRoundList = z.infer<typeof StudioRoundList>

const Note = z.string().trim().min(1).max(L.note).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
/** When the verdict that the person sees was given; null: they see none. When somebody else has said something since, the answer is 409 `changed`. */
const seen = Timestamp.nullable()
/** `verdict` null takes back what somebody said. */
export const StudioRoundVerdict = z.union([z.strictObject({ verdict: z.enum(['good', 'not_good']), note: Note, seen }), z.strictObject({ verdict: z.null(), seen })])
export type StudioRoundVerdict = z.infer<typeof StudioRoundVerdict>

export const StudioRoundTalk = z.strictObject({
  /** Read with `TalkReportSchema`. */
  talk: z.record(z.string(), z.unknown()),
  /** The round had more text than is kept, so the messages are not here. */
  isCut: z.boolean(),
  verdict: z.strictObject({ verdict: z.enum(['good', 'not_good']), note: z.string(), by: StudioPerson.nullable(), at: Timestamp }).nullable(),
})
export type StudioRoundTalk = z.infer<typeof StudioRoundTalk>

const ROUNDS = '/api/v1/orgs/:orgId/studio/projects/:projectId/rounds'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofRound = z.strictObject({ orgId: Id, projectId: Id, roundId: Id })
const ofTalk = z.strictObject({ orgId: Id, projectId: Id, roundId: Id, place: z.coerce.number().int().min(0).max(L.conversations - 1) })

export const STUDIO_ROUND_ROUTES = {
  'studio.rounds.list': defineRoute({ ...studioRead, id: 'studio.rounds.list', method: 'GET', path: ROUNDS, params: ofProject, query: z.strictObject({ before: Id.optional() }), response: StudioRoundList }),
  'studio.rounds.start': defineRoute({ ...studioWrite, id: 'studio.rounds.start', ...STUDIO_PACKAGE_WORK, method: 'POST', path: ROUNDS, params: ofProject, body: StudioRoundNew, response: StudioRound, status: 201, idempotency: 'supported' }),
  'studio.rounds.get': defineRoute({ ...studioRead, id: 'studio.rounds.get', method: 'GET', path: `${ROUNDS}/:roundId`, params: ofRound, response: StudioRoundLook }),
  'studio.rounds.stop': defineRoute({ ...studioWrite, id: 'studio.rounds.stop', method: 'POST', repeatable: true, path: `${ROUNDS}/:roundId/stop`, params: ofRound, response: StudioRound }),
  'studio.rounds.talk': defineRoute({ ...studioRead, id: 'studio.rounds.talk', method: 'GET', path: `${ROUNDS}/:roundId/talks/:place`, params: ofTalk, response: StudioRoundTalk }),
  'studio.rounds.judge': defineRoute({ ...studioPeople('marks'), id: 'studio.rounds.judge', method: 'PUT', repeatable: true, path: `${ROUNDS}/:roundId/talks/:place/verdict`, params: ofTalk, body: StudioRoundVerdict, response: StudioRoundTalk }),
} as const
