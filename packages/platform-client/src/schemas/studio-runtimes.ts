/**
 * The Runtimes in the customers' networks that are connected with Studio (STU-12, docs/agents/connect-studio.md). A Runtime runs the
 * agents beside the customer's systems. It only calls out, and tells Studio how it is and how much it did: ids and counts, never an
 * input, an output or a name. Nothing here can approve, stop, activate or read anything in a Runtime.
 *
 * Under /api/v1/orgs/:orgId/studio/runtimes:
 *
 * GET    /                         studio.runtimes.list       studio.project.view
 * POST   /                         studio.runtimes.create     studio.runtime.manage   a row and its one-time code
 * GET    /:runtimeId               studio.runtimes.get        studio.project.view
 * PATCH  /:runtimeId               studio.runtimes.rename     studio.runtime.manage
 * DELETE /:runtimeId               studio.runtimes.delete     studio.runtime.manage   its numbers and orders go too
 * POST   /:runtimeId/code          studio.runtimes.newCode    studio.runtime.manage   another code: the Runtime that uses it takes the place of the one before
 * POST   /:runtimeId/take-back     studio.runtimes.takeBack   studio.runtime.manage   its key does not work any more, at once
 * GET    /:runtimeId/numbers       studio.runtimes.numbers    studio.project.view
 *
 * What a Runtime itself calls is `schemas/studio-link.ts`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioPerson, StudioUnitForNew, StudioUnitOfThing } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_RUNTIME_LIMITS = {
  /** Runtimes of an organisation. */
  runtimes: 200,
  name: 100,
  /** A Runtime asks at least every half minute. After so long without a word the page says that nothing is heard of it. */
  silentMinutes: 5,
  /** Days of the numbers that one request answers with, and for which they are kept. */
  numberDays: 400,
  /** Days for which it is kept what proved the rules of a standard on each day: two years, and a little to look back at them. */
  proofDays: 800,
  /** Packages in areas that one answer with numbers names. */
  packages: 500,
  /** Ways that are named before one is deleted. */
  namedWays: 5,
} as const
const L = STUDIO_RUNTIME_LIMITS

/** The test Runtime of ours, in which an organisation without one of its own tries its drafts (STU-10). One program works for all of them. */
export const STUDIO_TEST_RUNTIME_LIMITS = {
  /** Tries of an organisation that did not end. */
  open: 4,
  /** Tries of an organisation in 24 hours. */
  perDay: 40,
  /** After so long a try is stopped. */
  minutes: 60,
} as const

const Count = z.number().int().min(0)
/** An id that the customer's settings or a package gave. */
const Ref = z.string().max(100)
const UsDollars = z.string().max(30).regex(/^\d+(?:\.\d+)?$/)

export const StudioRuntimeName = z
  .string()
  .trim()
  .min(1)
  .max(L.name)
  .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
  .refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

/**
 * - `waiting`: nobody used its code yet;
 * - `connected`: it asked within the last minutes;
 * - `silent`: it did not. It goes on working in its network, and tells the numbers when it is back;
 * - `taken_back`: its key was taken back, and nothing that it says is heard.
 */
export const STUDIO_RUNTIME_STATES = ['waiting', 'connected', 'silent', 'taken_back'] as const
export type StudioRuntimeState = (typeof STUDIO_RUNTIME_STATES)[number]

export const StudioRuntimeArea = z.strictObject({
  id: Ref,
  /** The Runtime's settings mark it as an area for tests: drafts run there and nowhere else. */
  isTest: z.boolean(),
  /** Runs that did not end yet. */
  open: Count,
  active: z.array(z.strictObject({ package: Ref, version: z.string().max(300), digest: z.string().regex(/^[0-9a-f]{64}$/) })).max(1_000),
  /** The models that a draft can be tried with there. Empty for an area with real work, and for an older Runtime. */
  models: z.array(z.strictObject({ role: Ref, model: z.string().max(2_048) })).max(100),
  /** Whether a try there can have files. False for an area with real work, and for an older Runtime. */
  files: z.boolean(),
  /** Whether somebody can talk there with an agent of a draft. False for an area with real work, and for an older Runtime. */
  chat: z.boolean(),
  /** Whether a try there can run code, in a sealed box: `off` when no administrator of the area has turned it on. `not_here` also for an area with real work, and for an older Runtime. */
  code: z.enum(['on', 'off', 'not_here']),
  /** Whether a try there can have pinned answers. False for an area with real work, and for an older Runtime. */
  pins: z.boolean(),
  /** Whether a text can be tried there with the content rules (SAF-2). False for an area with real work, for an older Runtime, and when its settings take neither a try nor tests. */
  texts: z.boolean(),
})
export type StudioRuntimeArea = z.infer<typeof StudioRuntimeArea>

/** What a Runtime takes from Studio, as its own settings say: the list of releases, a try of a draft, the tests of a draft, what is in a test database, which fields the company has in its systems, and what the units of the organisation say. */
export const STUDIO_RUNTIME_TAKES = ['releases', 'try', 'tests', 'tables', 'fields', 'rules'] as const

export const StudioRuntime = z.strictObject({
  id: Id,
  name: z.string(),
  state: z.enum(STUDIO_RUNTIME_STATES),
  createdAt: Timestamp,
  createdBy: StudioPerson.nullable(),
  /** Until when a code that was made and not used works; null: there is none. */
  codeExpiresAt: Timestamp.nullable(),
  pairedAt: Timestamp.nullable(),
  takenBackAt: Timestamp.nullable(),
  /** The rest is what the Runtime said the last time, and null or empty before it said anything. */
  lastSeenAt: Timestamp.nullable(),
  version: z.string().max(60).nullable(),
  /** Set when the clock of its server is wrong by more than a minute: by how much it is behind ours; below zero, ahead. */
  clockBehindMs: z.number().int().nullable(),
  takes: z.array(z.enum(STUDIO_RUNTIME_TAKES)).max(STUDIO_RUNTIME_TAKES.length),
  health: z
    .strictObject({
      ready: z.boolean(),
      /** The parts of the program that cannot work now. */
      parts: z.array(Ref).max(50),
      /** What operators have to repair there, by its kind. The Runtime's own page says more. */
      troubles: z.array(z.strictObject({ code: Ref, count: Count })).max(100),
    })
    .nullable(),
  areas: z.array(StudioRuntimeArea).max(200),
  /** It is the one of the trial (`StudioTrial`), which ends with it: it keeps its name and its key, and nobody removes it here. */
  isTrial: z.literal(true).optional(),
  /** One for real work that Nexgile runs (RDY-6). */
  isHosted: z.literal(true).optional(),
  unit: StudioUnitOfThing.optional(),
})
export type StudioRuntime = z.infer<typeof StudioRuntime>

/** The test Runtime of ours, with made-up business systems: every organisation may try its drafts there (`STUDIO_TEST_RUNTIME_LIMITS`). What it does for others is in no answer. */
export const StudioTestRuntime = z.strictObject({
  ...StudioRuntime.pick({ id: true, name: true, state: true, takes: true }).shape,
  areas: z.array(StudioRuntimeArea.pick({ id: true, isTest: true, models: true, files: true, chat: true, code: true, pins: true })).max(200),
})
export type StudioTestRuntime = z.infer<typeof StudioTestRuntime>

export const StudioRuntimeList = z.strictObject({
  runtimes: z.array(StudioRuntime).max(L.runtimes),
  limit: Count,
  /** Null: there is none now, or it is one of the organisation's own. */
  ours: StudioTestRuntime.nullable(),
})
export type StudioRuntimeList = z.infer<typeof StudioRuntimeList>

/** The code is told once and works once: with the command `studio pair` of the Runtime. */
export const StudioPairingCode = z.strictObject({ code: z.string().max(19), expiresAt: Timestamp })
export type StudioPairingCode = z.infer<typeof StudioPairingCode>
export const StudioRuntimeMade = z.strictObject({ runtime: StudioRuntime, pairing: StudioPairingCode })
export type StudioRuntimeMade = z.infer<typeof StudioRuntimeMade>

/** Counts of a line that the settings of a Runtime can keep from Studio (OBS-5). `runs` stands for all but the failed ones. */
export const STUDIO_KEPT_BACK = ['runs', 'failed', 'cost'] as const
export type StudioKeptBack = (typeof STUDIO_KEPT_BACK)[number]
const Counts = {
  started: Count, done: Count, failed: Count, canceled: Count, overdue: Count, costUsd: UsDollars,
  /** Left out: nothing is kept back. Such a count is 0 here, which says nothing. */ keptBack: z.array(z.enum(STUDIO_KEPT_BACK)).max(STUDIO_KEPT_BACK.length).optional(),
}
export const StudioRuntimeNumbers = z.strictObject({
  /** The first and the last day that were asked for. A day has the hours of its area's time zone. */
  from: z.iso.date(),
  to: z.iso.date(),
  /** Every day that has numbers, the newest first. */
  days: z.array(z.strictObject({ day: z.iso.date(), ...Counts })).max(L.numberDays + 1),
  /** The packages with the most runs in these days, by area. */
  packages: z.array(z.strictObject({ area: Ref, package: Ref, ...Counts })).max(L.packages),
  /** There are more packages than fit. */
  more: z.boolean(),
})
export type StudioRuntimeNumbers = z.infer<typeof StudioRuntimeNumbers>

/** What is deleted with a Runtime beside what it told of itself, in all projects, also in those that the person does not see. */
export const StudioRuntimeDeleteLook = z.strictObject({
  /** What it noticed of agents, with what people wrote to it. */
  findings: z.number().int().min(0),
  /** Tries of people with a draft, test rounds and attempts at a better version that ran in it, each with its answers. */
  tries: z.number().int().min(0),
  rounds: z.number().int().min(0),
  improvements: z.number().int().min(0),
  /** Ways of releases with a step that names its areas. They stay, and such a step brings nothing there any more. */
  ways: z.strictObject({ total: z.number().int().min(0), names: z.array(z.string()).max(L.namedWays) }),
})
export type StudioRuntimeDeleteLook = z.infer<typeof StudioRuntimeDeleteLook>

const OrgParams = z.strictObject({ orgId: Id })
const RuntimeParams = z.strictObject({ orgId: Id, runtimeId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/runtimes'
/** The answer has a code that is told once, and an answer that is kept to be given again would keep it. */
const onlyOnce = { refuse: 'the answer holds a one-time code, which is stored as its hash only' } as const

export const STUDIO_RUNTIME_ROUTES = {
  'studio.runtimes.list': defineRoute({ id: 'studio.runtimes.list', method: 'GET', path: PATH, params: OrgParams, response: StudioRuntimeList, ...studioRead }),
  'studio.runtimes.create': defineRoute({
    id: 'studio.runtimes.create', method: 'POST', path: PATH, params: OrgParams, body: z.strictObject({ name: StudioRuntimeName, unitId: StudioUnitForNew }), response: StudioRuntimeMade, status: 201, idempotency: onlyOnce, ...studioPeople('runtimes'),
  }),
  'studio.runtimes.get': defineRoute({ id: 'studio.runtimes.get', method: 'GET', path: `${PATH}/:runtimeId`, params: RuntimeParams, response: StudioRuntime, ...studioRead }),
  'studio.runtimes.rename': defineRoute({
    id: 'studio.runtimes.rename', method: 'PATCH', repeatable: true, path: `${PATH}/:runtimeId`, params: RuntimeParams,
    /** What the person saw of what they change. When somebody else has changed it since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    body: z.strictObject({ name: StudioRuntimeName, was: z.strictObject({ name: z.string().max(L.name) }).optional() }), response: StudioRuntime, ...studioPeople('runtimes'),
  }),
  'studio.runtimes.lookAtDelete': defineRoute({ id: 'studio.runtimes.lookAtDelete', method: 'GET', path: `${PATH}/:runtimeId/delete`, params: RuntimeParams, response: StudioRuntimeDeleteLook, ...studioPeople('runtimes') }),
  'studio.runtimes.delete': defineRoute({ id: 'studio.runtimes.delete', method: 'DELETE', repeatable: true, path: `${PATH}/:runtimeId`, params: RuntimeParams, response: z.undefined(), status: 204, ...studioPeople('runtimes') }),
  'studio.runtimes.newCode': defineRoute({ id: 'studio.runtimes.newCode', method: 'POST', path: `${PATH}/:runtimeId/code`, params: RuntimeParams, response: StudioPairingCode, status: 201, idempotency: onlyOnce, ...studioPeople('runtimes') }),
  'studio.runtimes.takeBack': defineRoute({ id: 'studio.runtimes.takeBack', method: 'POST', repeatable: true, path: `${PATH}/:runtimeId/take-back`, params: RuntimeParams, response: StudioRuntime, ...studioPeople('runtimes') }),
  'studio.runtimes.numbers': defineRoute({
    id: 'studio.runtimes.numbers', method: 'GET', path: `${PATH}/:runtimeId/numbers`, params: RuntimeParams, query: z.strictObject({ days: z.coerce.number().int().min(1).max(L.numberDays).default(30) }), response: StudioRuntimeNumbers, ...studioRead,
  }),
} as const
