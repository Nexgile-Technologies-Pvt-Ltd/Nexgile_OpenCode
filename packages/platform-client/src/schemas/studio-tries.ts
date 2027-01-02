/**
 * Tries of a draft (STU-10, docs/agents/try-a-draft.md): somebody runs a version of a project in an area for tests of a connected Runtime,
 * and watches each step while it runs. Up to four models can work on the same input side by side.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/tries:
 *
 * GET    /                    studio.tries.list   studio.project.view   the newest ones, or older ones with `before`, without what is in them
 * POST   /                    studio.tries.start  studio.package.edit   one for each model
 * GET    /:tryId              studio.tries.look   studio.project.view   the steps that are new since the last look
 * GET    /:tryId/input        studio.tries.input  studio.project.view   what the person typed in
 * POST   /:tryId/say          studio.tries.say    studio.package.edit   an answer to a question of the try, or "go on now"
 * POST   /:tryId/stop         studio.tries.stop   studio.package.edit
 *
 * A try can also be a message to an agent (CHT-6): then each message is one try for each model that answers it, and those of one conversation
 * belong together.
 *
 * GET    /chats               studio.tries.chats  studio.project.view   the conversations, the one with the newest message first
 * GET    /chats/:chatId       studio.tries.chat   studio.project.view   one of them: every message with its answers
 *
 * What a try tells (its steps, its end) and what a person says to it is `@nexgile/agent-spec/studio-link` (`TryStep`, `TryResult`, `TrySaid`),
 * which the Runtime writes and the page reads. This package does not know the format of agents, so these come through as they are.
 *
 * Everything of a try is deleted 30 days after it was started.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { StudioTryFile, StudioTryFiles } from './studio-try-files.ts'
import { STUDIO_TRY_PIN_LIMITS } from './studio-try-pins.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

const MiB = 1024 * 1024

export const STUDIO_TRY_LIMITS = {
  /** Models that work on the same input at the same time. */
  models: 4,
  /** Models that answer the same message side by side. */
  chatModels: 4,
  /** Messages of a person in one conversation. */
  chatTurns: 50,
  /** Characters of a message, and its files. */
  chatText: 100_000,
  chatFiles: 10,
  /** What a person may change by hand in the sheets beside one conversation between two messages. */
  sheetChanges: 50,
  /** Roles of the person who is played. */
  chatRoles: 20,
  /** Characters of what they are called, and of their address. */
  personName: 200,
  personEmail: 254,
  /** Conversations in one part of the list, and characters of the first message that it shows. */
  chats: 30,
  chatTitle: 200,
  /** Tries in one part of the list. */
  list: 50,
  /** Bytes of a request that starts one. The input can have 8 MiB. */
  requestBytes: 9 * MiB,
  /** Bytes of an answer to a try. */
  sayBytes: MiB,
  /** Steps that are kept of one try. The agent goes on, and the page says that there are more. */
  steps: 2_000,
  /** Bytes of the steps of one try. What comes after that is kept without its input and output. */
  storedBytes: 64 * MiB,
  /** Bytes of the steps in one answer. The page asks again for the rest. */
  lookBytes: 4 * MiB,
  /** Days after which everything of a try is deleted. */
  days: 30,
} as const
const L = STUDIO_TRY_LIMITS

const Count = z.number().int().min(0)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
/** The id of an area, a workflow, an agent, a step or the role of a model, as the settings of a Runtime or a package have it. */
const Name = z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9-]*$/)
/** Read with the schemas of `@nexgile/agent-spec/studio-link`. */
const Told = z.record(z.string(), z.unknown())

/** What is tried: a workflow, one agent alone, or one step with code alone. Then `id` is the workflow that it stands in. */
export const StudioTryStart = z.union([z.strictObject({ kind: z.enum(['workflow', 'agent']), id: Name }), z.strictObject({ kind: z.literal('step'), id: Name, step: Name })])
export type StudioTryStart = z.infer<typeof StudioTryStart>

/**
 * - `waiting`: no Runtime took it yet;
 * - `running`;
 * - `done`, `failed`, `overdue`, `canceled`: how the run ended;
 * - `stopped`: somebody stopped it here;
 * - `not_run`: no run came of it, or it was lost. `failure` says why.
 */
export const STUDIO_TRY_STATES = ['waiting', 'running', 'done', 'failed', 'overdue', 'canceled', 'stopped', 'not_run'] as const
export type StudioTryState = (typeof STUDIO_TRY_STATES)[number]

export const StudioTry = z.strictObject({
  id: Id,
  /** The tries that were started together: the same input with several models. The id of the first of them. */
  group: Id,
  version: Version,
  start: StudioTryStart,
  /** The role of the model that every agent gets; null: each agent has the one of the package. */
  model: z.string().nullable(),
  /** `console`: the address of its Console, where the files are that a step has written. Null: its settings do not let Studio know it. */
  runtime: z.strictObject({ id: Id, name: z.string(), console: z.string().nullable() }),
  area: z.string(),
  /** The try before it, whose steps up to this one were taken over. `tryId` is null when that one was deleted. */
  from: z.strictObject({ tryId: Id.nullable(), step: z.string() }).nullable(),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  /** When the Runtime took it. */
  takenAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  state: z.enum(STUDIO_TRY_STATES),
  /** What its models cost so far, in US dollars. */
  costUsd: z.string().nullable(),
  /** How many pinned answers it began with. */
  pins: Count,
  /** It answers a message of this conversation, the first one is 1. Left out: it is no conversation. */
  chat: z.strictObject({ id: Id, turn: z.number().int().min(1) }).optional(),
})
export type StudioTry = z.infer<typeof StudioTry>

export const StudioTryList = z.strictObject({
  /** The newest first. Those that were started together are in the same part of the list. */
  tries: z.array(StudioTry).max(L.list),
  /** There are older ones. */
  more: z.boolean(),
})
export type StudioTryList = z.infer<typeof StudioTryList>

export const StudioTryListQuery = z.strictObject({
  /** Only tries before this one: the last one of the part before. It may be deleted by now. */
  before: Id.optional(),
})

const ChatText = z.string().max(L.chatText)
/** A file of a message, as in `StudioTryFile`, but at no place of a value. */
export const StudioTryMessageFile = z.strictObject({ name: StudioTryFile.shape.name, text: StudioTryFile.shape.text, file: StudioTryFile.shape.file })
  .refine(({ text, file }) => text === undefined || file === undefined, 'is made up or was handed in, not both')
export type StudioTryMessageFile = z.infer<typeof StudioTryMessageFile>

/** A message to the agent of the try. */
export const StudioTryMessage = z.strictObject({
  text: ChatText,
  files: z.array(StudioTryMessageFile).max(L.chatFiles).optional(),
  /**
   * Begins a conversation: the roles of the made-up person who writes. One of them stands in `open_to` of the agent. `name` and `email`: what they are
   * called and their address, for an agent that hears it or does something with it. Without them, the Runtime makes them up.
   */
  as: z.strictObject({
    roles: z.array(Name).min(1).max(L.chatRoles),
    name: z.string().trim().min(1).max(L.personName).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
    email: z.string().trim().max(L.personEmail).regex(/^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/, 'has to be an address such as mia.member@example.test').optional(),
  }).optional(),
  /** Goes on with one: the `group` of its last message. 409 `chat_went_on` when somebody wrote in it since. */
  after: Id.optional(),
  /**
   * What the person has done with the sheets of this conversation, for each model that has some: `sheets` of `TryChat` in `@nexgile/agent-spec/studio-link`. The model has to
   * be one of `models`.
   */
  sheets: z.array(z.strictObject({ model: Name.nullable(), open: Told.optional(), changes: z.array(Told).max(L.sheetChanges).optional() })).max(L.chatModels)
    .refine((sheets) => new Set(sheets.map(({ model }) => model)).size === sheets.length, 'has a model twice').optional(),
}).refine(({ as, after }) => (as === undefined) !== (after === undefined), 'needs either "as", to begin a conversation, or "after", to go on with one')
  .refine(({ text, files }) => text.trim() !== '' || (files?.length ?? 0) > 0, 'needs a text or a file')
export type StudioTryMessage = z.infer<typeof StudioTryMessage>

export const StudioNewTry = z.strictObject({
  runtimeId: Id,
  area: Name,
  version: Version,
  start: StudioTryStart,
  /** For each model one try. A role of a model of the area, or null for the models of the package. */
  models: z.array(Name.nullable()).min(1).max(L.models).refine((models) => new Set(models).size === models.length, 'must be different'),
  /** What goes in. Not with `from`, which has the input of the try before it. */
  input: z.unknown().optional(),
  /** The files of the input. Not with `from` either. The area has to take files. */
  files: StudioTryFiles.optional(),
  /** Begins at a step of an earlier try. `input`: what this step gets in place of its own, and `files` those in it. */
  from: z.strictObject({ tryId: Id, step: Name, input: z.record(z.string(), z.unknown()).optional(), files: StudioTryFiles.optional() }).optional(),
  /** The pinned answers that it takes (`studio.tryPins.list`). The Runtime has to be new enough. */
  pins: z.array(Id).max(2 * STUDIO_TRY_PIN_LIMITS.each).refine((pins) => new Set(pins).size === pins.length, 'must be different').optional(),
  /** A message to the agent `start`, in place of `input`, `files`, `from` and `pins`. At most four models answer it side by side. */
  chat: StudioTryMessage.optional(),
})
export type StudioNewTry = z.infer<typeof StudioNewTry>

export const StudioTryLook = z.strictObject({
  try: StudioTry,
  /** It and those that were started together with it, in the order of their models. */
  together: z.array(Id).min(1).max(L.models),
  /** What is new since `after`, in the order of `place`. `step` is a `TryStep`: the whole of it, also when only a part is new. */
  steps: z.array(z.strictObject({ place: Count, step: Told })),
  /** The number to ask with the next time. */
  at: Count,
  /** There is more already: ask again at once. */
  more: z.boolean(),
  /** It has more than is kept: steps after the first 2,000 are missing, or some are here without their input and output. */
  isCut: z.boolean(),
  /** Everything that people said to it. `what` is a `TrySaid`; the files of an answer are as in `StudioTryFile`. */
  said: z.array(z.strictObject({ number: z.number().int().min(1), what: Told, by: StudioPerson.nullable(), at: Timestamp, heardAt: Timestamp.nullable(), problem: z.string().nullable() })),
  /** How it ended: a `TryResult`. Null while it runs, and when no run came of it. */
  result: Told.nullable(),
  /** Why no run came of it: a word for the reason, and the sentence of the Runtime. */
  failure: z.strictObject({ reason: z.string(), message: z.string().nullable() }).nullable(),
  /** The newest version of the project. It can be a newer one than was tried. */
  newestVersion: Version,
})
export type StudioTryLook = z.infer<typeof StudioTryLook>

const LookOfChat = StudioTryLook.pick({ steps: true, at: true, more: true, isCut: true, said: true, result: true, failure: true })

/** A conversation of the list. */
export const StudioTryChatLine = z.strictObject({
  id: Id,
  /** The `group` of its newest message. `before` takes it. */
  last: Id,
  /** The first message, shortened. Empty when it was a file alone. */
  title: z.string(),
  /** The agent. */
  agent: Name,
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  models: z.array(z.string().nullable()).min(1),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  /** When the newest message was sent. */
  lastAt: Timestamp,
  messages: z.number().int().min(1),
  /** An answer is being written. */
  isOpen: z.boolean(),
  costUsd: z.string().nullable(),
})
export type StudioTryChatLine = z.infer<typeof StudioTryChatLine>

export const StudioTryChats = z.strictObject({
  /** The one with the newest message first. */
  chats: z.array(StudioTryChatLine).max(L.chats),
  more: z.boolean(),
})
export type StudioTryChats = z.infer<typeof StudioTryChats>

export const StudioTryChat = z.strictObject({
  id: Id,
  agent: Name,
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  /** Those that answered at least one message, in the order in which they were asked first. */
  models: z.array(z.string().nullable()).min(1),
  as: z.strictObject({ roles: z.array(z.string()), name: z.string().optional(), email: z.string().optional() }),
  /** The oldest first. The first ones can be missing: each is deleted after 30 days. */
  turns: z.array(z.strictObject({
    /** The id for `after`. */
    group: Id,
    turn: z.number().int().min(1),
    text: z.string(),
    files: z.array(StudioTryMessageFile),
    /** One for each model that was asked. `look`: how far it is, without what the model was told. Null: it is too much for this answer, and `studio.tries.look` has it. */
    tries: z.array(z.strictObject({ try: StudioTry, look: LookOfChat.nullable() })).min(1).max(L.chatModels),
  })).min(1),
  /** The newest version of the project. It can be a newer one than was asked. */
  newestVersion: Version,
})
export type StudioTryChat = z.infer<typeof StudioTryChat>

const OrgParams = z.strictObject({ orgId: Id, projectId: Id })
const ChatParams = z.strictObject({ orgId: Id, projectId: Id, chatId: Id })
const TryParams = z.strictObject({ orgId: Id, projectId: Id, tryId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/projects/:projectId/tries'

export const STUDIO_TRIES_ROUTES = {
  'studio.tries.list': defineRoute({ id: 'studio.tries.list', method: 'GET', path: PATH, params: OrgParams, query: StudioTryListQuery, response: StudioTryList, ...studioRead }),
  'studio.tries.start': defineRoute({ id: 'studio.tries.start', method: 'POST', path: PATH, params: OrgParams, body: StudioNewTry, response: z.strictObject({ tries: z.array(StudioTry).min(1).max(L.models) }), status: 201, maxBodyBytes: L.requestBytes, idempotency: 'supported', ...studioWrite }),
  'studio.tries.chats': defineRoute({
    id: 'studio.tries.chats', method: 'GET', path: `${PATH}/chats`, params: OrgParams, response: StudioTryChats, ...studioRead,
    query: z.strictObject({
      /** Only those whose first message holds these words. */
      q: z.string().max(L.chatTitle).optional(),
      /** Those behind this one: the `last` of the last conversation in the part before. */
      before: Id.optional(),
    }),
  }),
  'studio.tries.chat': defineRoute({ id: 'studio.tries.chat', method: 'GET', path: `${PATH}/chats/:chatId`, params: ChatParams, response: StudioTryChat, ...studioRead }),
  'studio.tries.look': defineRoute({
    id: 'studio.tries.look', method: 'GET', path: `${PATH}/:tryId`, params: TryParams, query: z.strictObject({ after: z.coerce.number().int().min(0).max(2_147_483_647).default(0) }), response: StudioTryLook, ...studioRead,
  }),
  'studio.tries.input': defineRoute({ id: 'studio.tries.input', method: 'GET', path: `${PATH}/:tryId/input`, params: TryParams, response: z.strictObject({ input: z.unknown(), files: StudioTryFiles }), ...studioRead }),
  'studio.tries.say': defineRoute({
    id: 'studio.tries.say', method: 'POST', path: `${PATH}/:tryId/say`, params: TryParams, body: z.strictObject({ what: Told }), response: z.strictObject({ number: z.number().int().min(1) }), status: 201, maxBodyBytes: L.sayBytes, idempotency: 'supported', ...studioWrite,
  }),
  'studio.tries.stop': defineRoute({ id: 'studio.tries.stop', method: 'POST', repeatable: true, path: `${PATH}/:tryId/stop`, params: TryParams, response: StudioTry, ...studioWrite }),
} as const
