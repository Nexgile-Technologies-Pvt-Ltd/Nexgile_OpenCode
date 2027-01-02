/**
 * How often the Runtime that Nexgile runs for a customer was there, what it takes beside its limits, and who of Nexgile may look inside (RDY-8, docs/agents/hosted-runtime.md#uptime). It belongs to
 * `studio-hosted.ts`, and stands behind the same switch.
 *
 * Under /api/v1/orgs/:orgId/studio/hosted:
 *
 * GET    /state                 studio.hosted.state          studio.project.view     now, the months, the last 90 days, planned work, the use beside the limits, and who may look inside
 * GET    /state/breaks          studio.hosted.breaks         studio.project.view     each time that it was not there, the newest first
 * GET    /state/months/:month   studio.hosted.measurements   studio.project.view     the raw measurements of a month, for `scripts/hosted-uptime.py`
 * PUT    /state/told            studio.hosted.setTold        studio.runtime.manage   the customer's own address that hears of a break
 * POST   /state/told/try        studio.hosted.tryTold        studio.runtime.manage   a message to it, now
 * GET    /help                  studio.hosted.doors          studio.project.view     everybody who might ever look inside
 * POST   /help                  studio.hosted.askHelp        studio.hosted.order     an Owner lets somebody of Nexgile look inside. It is open when an administrator of the Runtime says yes there
 * POST   /help/end              studio.hosted.endHelp        studio.hosted.order     closes it now
 *
 * For the people of Nexgile whom the settings name (`STUDIO_HOSTED_OPERATORS`, `STUDIO_HOSTED_SUPPORT`). For everybody else there is nothing at these addresses:
 *
 * GET    /api/v1/me/hosted                                      me.hosted.list        the hosted Runtimes of all organisations: name, state, version and numbers, never what is in one
 * GET    /api/v1/me/hosted/:hostedId                            me.hosted.get         its breaks and planned work
 * PUT    /api/v1/me/hosted/:hostedId/breaks/:breakId            me.hosted.explain     what a break was, and what was done
 * POST   /api/v1/me/hosted-windows                              me.hosted.announce    planned work, at least 72 hours before
 * POST   /api/v1/me/hosted/:hostedId/windows/:windowId/withdraw me.hosted.withdraw    it does not take place
 * GET    /api/v1/me/hosted-doors                                me.hosted.doors       the Runtimes in which this person may look now
 * GET    /api/v1/me/hosted-doors/:doorId/look                   me.hosted.look        one look inside. Each stands in the record of the customer
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Email, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { STUDIO_HOSTED_PROBLEMS, STUDIO_HOSTED_SIZES, STUDIO_HOSTED_STATES, type StudioHostedSize } from './studio-hosted.ts'
import { StudioHostedLookFor } from './studio-hosted-copies.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_HOSTED_WATCH = {
  /** Shown on the page of the state. */
  days: 90,
  /** Full months that are kept, and the one of now. */
  months: 14,
  /** Breaks, doors or Runtimes in one answer. */
  list: 50,
  places: 8,
  /** Hours for which somebody of Nexgile may look inside. */
  hours: 8,
  /** Doors that are asked for or open at once. */
  doors: 10,
  reason: 500,
  areas: 50,
  cause: 1_000,
  done: 2_000,
  note: 500,
  /** Planned work is said so many hours before. */
  ahead: 72,
  /** An answer from inside a Runtime has at most so many letters. */
  look: 2_000_000,
} as const
const W = STUDIO_HOSTED_WATCH

/**
 * What each size may take: runs that work at the same time, bytes of its database and files together, people within 30 days, and requests of programs in a minute. The machine holds the same numbers
 * (`SIZES` of apps/agent-runtime/src/hosted/machine.ts), and a test compares them.
 */
export const STUDIO_HOSTED_MOST: Readonly<Record<StudioHostedSize, { runs: number; bytes: number; people: number; calls: number }>> = {
  small: { runs: 25, bytes: 20_000_000_000, people: 50, calls: 600 },
  medium: { runs: 100, bytes: 35_000_000_000, people: 200, calls: 2_400 },
}
export const STUDIO_HOSTED_USES = ['runs', 'storage', 'people', 'calls'] as const
export type StudioHostedUse = (typeof STUDIO_HOSTED_USES)[number]

const Count = z.number().int().min(0)
/** In hundredths of a percent: 9997 is 99.97 %. */
const Hundredths = z.number().int().min(0).max(10_000)
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const StudioHostedMonth = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, 'is a month such as 2026-12')
const text = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((all) => !/(?!\n)\p{Cc}/u.test(all), 'must not contain control characters')
const line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine(isOneLine, ONE_LINE_MESSAGE)

/** What it is at this moment. `unknown`: nobody measured it in the last minutes. `off`: nobody measures here, or it does not work yet. */
export const STUDIO_HOSTED_NOWS = ['up', 'down', 'planned', 'asked', 'stopped', 'unknown', 'off'] as const
export type StudioHostedNow = (typeof STUDIO_HOSTED_NOWS)[number]
/** `platform`: the address of the Runtime was away, because the platform was. The others are the problems of the same name. */
export const STUDIO_HOSTED_CAUSES = [...STUDIO_HOSTED_PROBLEMS, 'platform'] as const
export type StudioHostedCause = (typeof STUDIO_HOSTED_CAUSES)[number]

const minutes = { up: Count, down: Count, partly: Count, planned: Count, asked: Count, stopped: Count }
export const StudioHostedBreak = z.strictObject({
  id: Id,
  from: Timestamp,
  /** Null: it goes on. */
  until: Timestamp.nullable(),
  /** How many minutes of it count. 0: a report that came late said that it was there after all. */
  minutes: Count,
  /** What did not answer first: the page, the health, or the small run. */
  what: z.enum(['page', 'health', 'check']),
  /** The names of the places that saw it. */
  places: z.array(z.string().max(100)).max(W.places),
  /** What the service itself knew. */
  cause: z.enum(STUDIO_HOSTED_CAUSES).nullable(),
  /** What a person of Nexgile wrote about it, and when. */
  why: z.string().max(W.cause).nullable(),
  done: z.string().max(W.done).nullable(),
  writtenAt: Timestamp.nullable(),
})
export type StudioHostedBreak = z.infer<typeof StudioHostedBreak>
export const StudioHostedWindow = z.strictObject({ id: Id, from: Timestamp, until: Timestamp, note: z.string().max(W.note) })
export type StudioHostedWindow = z.infer<typeof StudioHostedWindow>

const Used = <const T extends z.ZodType>(now: T) => z.strictObject({ now, most: Count })
export const StudioHostedUsed = z.strictObject({
  at: Timestamp,
  /** `peak`: the most at the same time within the last hour. `waiting`: those that begin when a place is free. */
  runs: Used(Count).extend({ peak: Count, waiting: Count }),
  /** Bytes. Null: they were not counted yet. */
  storage: Used(Count.nullable()),
  /** Who worked with it within 30 days. */
  people: Used(Count),
  /** In the fullest minute of the last hour. `refused`: how many had to come again. */
  calls: Used(Count).extend({ refused: Count }),
})
export type StudioHostedUsed = z.infer<typeof StudioHostedUsed>

/** `asked`: it waits for an administrator of the Runtime. */
export const STUDIO_HOSTED_DOOR_STATES = ['asked', 'open', 'ended'] as const
export type StudioHostedDoorState = (typeof STUDIO_HOSTED_DOOR_STATES)[number]
/**
 * Why nobody looks inside any more: an Owner here, or an administrator in the Runtime closed it; one of them said no (`refused`); its time was over; the Owner who asked for it is no Owner any more (`left`); nobody
 * answered within a day; the person is not of our support any more (`person`); or the Runtime ended.
 */
export const STUDIO_HOSTED_DOOR_ENDS = ['owner', 'administrator', 'refused', 'time', 'left', 'unanswered', 'person', 'runtime'] as const
export type StudioHostedDoorEnd = (typeof STUDIO_HOSTED_DOOR_ENDS)[number]
export const StudioHostedDoor = z.strictObject({
  id: Id,
  /** Somebody of Nexgile. */
  person: z.strictObject({ name: z.string().max(200), email: z.string().max(320) }),
  reason: z.string().max(W.reason),
  /** False: numbers and logs, without a text of a case. */
  withTexts: z.boolean(),
  /** The areas of the Runtime whose texts they may read. */
  areas: z.array(z.string().max(63)).max(W.areas),
  hours: z.number().int().min(1).max(W.hours),
  state: z.enum(STUDIO_HOSTED_DOOR_STATES),
  askedBy: StudioPerson.nullable(),
  askedAt: Timestamp,
  openedAt: Timestamp.nullable(),
  until: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  endedWhy: z.enum(STUDIO_HOSTED_DOOR_ENDS).nullable(),
  looks: Count,
  lookedAt: Timestamp.nullable(),
})
export type StudioHostedDoor = z.infer<typeof StudioHostedDoor>

export const StudioHostedWatch = z.strictObject({
  hostedId: Id,
  now: z.enum(STUDIO_HOSTED_NOWS),
  /** Since when it is not there. */
  since: Timestamp.nullable(),
  /** The last minute that is counted. Null: none yet. */
  measuredAt: Timestamp.nullable(),
  places: z.array(z.string().max(100)).max(W.places),
  /** Null: nothing is promised here. */
  promise: Hundredths.nullable(),
  /** The newest first. `uptime`: null when no minute counts. `isWhole`: false for the one of now, and for the first and the last one of a Runtime. */
  months: z.array(z.strictObject({ month: StudioHostedMonth, uptime: Hundredths.nullable(), ...minutes, breaks: Count, isWhole: z.boolean() })).max(W.months),
  /** The oldest first, without a gap. A day before it worked has no numbers. */
  days: z.array(z.strictObject({ day: Day, uptime: Hundredths.nullable(), ...minutes })).max(W.days),
  /** The newest one, for the card on the page of the Runtime. */
  lastBreak: StudioHostedBreak.nullable(),
  /** Work that is announced or under way. */
  planned: z.array(StudioHostedWindow).max(100),
  used: StudioHostedUsed.nullable(),
  /** What the limits of each size are. */
  sizes: z.array(z.strictObject({ size: z.enum(STUDIO_HOSTED_SIZES), runs: Count, storage: Count, people: Count, calls: Count })).max(STUDIO_HOSTED_SIZES.length),
  /** The own address that hears of a break. Null: this person may not see it. */
  told: z.strictObject({
    email: z.string().max(320).nullable(), url: z.string().max(2_000).nullable(), changedAt: Timestamp.nullable(),
    /** The last call to the https address. `problem`: null when it was taken. */
    last: z.strictObject({ at: Timestamp, problem: z.string().max(200).nullable(), isWaiting: z.boolean() }).nullable(),
  }).nullable(),
  /** Who may look inside, or waits for a yes. */
  doors: z.array(StudioHostedDoor).max(W.doors),
  /** Its areas, as far as Studio knows them: to choose from when somebody may read texts. */
  areas: z.array(z.strictObject({ id: z.string().max(63), name: z.string().max(200) })).max(200),
  /** Whether there are people of ours who could look at all. */
  hasSupport: z.boolean(),
})
export type StudioHostedWatch = z.infer<typeof StudioHostedWatch>

export const StudioHostedBreaks = z.strictObject({ breaks: z.array(StudioHostedBreak).max(W.list), next: z.string().max(200).nullable(), total: Count })
export type StudioHostedBreaks = z.infer<typeof StudioHostedBreaks>
export const StudioHostedDoors = z.strictObject({ doors: z.array(StudioHostedDoor).max(W.list), next: z.string().max(200).nullable() })
export type StudioHostedDoors = z.infer<typeof StudioHostedDoors>

const HttpsAddress = z.string().trim().max(2_000).refine((address) => {
  const url = URL.parse(address)
  return url !== null && !url.username && !url.password && !url.hash && (url.protocol === 'https:' || (url.protocol === 'http:' && /^(?:localhost|127\.0\.0\.1)$/.test(url.hostname)))
}, 'is an https address, without a name and a password in it')
/** `was`: `told.changedAt` that the person saw. */
export const StudioHostedSetTold = z.strictObject({ was: Timestamp.nullable(), email: Email.nullable(), url: HttpsAddress.nullable() })
export type StudioHostedSetTold = z.infer<typeof StudioHostedSetTold>
/** `secret`: with which the calls are signed. It is shown this once, when the address is new. */
export const StudioHostedTold = z.strictObject({ watch: StudioHostedWatch, secret: z.string().max(100).nullable() })
export type StudioHostedTold = z.infer<typeof StudioHostedTold>

export const StudioHostedAskHelp = z
  .strictObject({ person: Email, reason: text(W.reason).min(3), hours: z.number().int().min(1).max(W.hours), withTexts: z.boolean(), areas: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is the id of an area')).max(W.areas).default([]) })
  .refine(({ withTexts, areas }) => withTexts === areas.length > 0, { path: ['areas'], message: 'names each area whose texts may be read, and none when no text may be' })
export type StudioHostedAskHelp = z.infer<typeof StudioHostedAskHelp>

// ── for the people of Nexgile ────────────────────────────────────────────────

export const HostedForOperators = z.strictObject({
  id: Id,
  organization: z.string().max(200),
  region: z.string().max(100),
  state: z.enum(STUDIO_HOSTED_STATES),
  since: Timestamp,
  size: z.enum(STUDIO_HOSTED_SIZES),
  version: z.string().max(60).nullable(),
  problem: z.enum(STUDIO_HOSTED_PROBLEMS).nullable(),
  readyAt: Timestamp.nullable(),
  now: z.enum(STUDIO_HOSTED_NOWS),
  /** Of this month. */
  uptime: Hundredths.nullable(),
  down: Count,
  /** Breaks about which nobody wrote anything yet. */
  toWrite: Count,
})
export type HostedForOperators = z.infer<typeof HostedForOperators>
export const AllHostedForOperators = z.strictObject({
  runtimes: z.array(HostedForOperators).max(W.list), next: z.string().max(200).nullable(), promise: Hundredths.nullable(),
  regions: z.array(z.strictObject({ code: z.string().max(16), name: z.string().max(100) })).max(50),
  /** The places that measure, each with the last minute of which it said something. */
  places: z.array(z.strictObject({ name: z.string().max(100), lastAt: Timestamp.nullable() })).max(W.places),
})
export type AllHostedForOperators = z.infer<typeof AllHostedForOperators>
export const OneHostedForOperators = z.strictObject({ runtime: HostedForOperators, breaks: z.array(StudioHostedBreak).max(W.list), next: z.string().max(200).nullable(), windows: z.array(StudioHostedWindow).max(100) })
export type OneHostedForOperators = z.infer<typeof OneHostedForOperators>

const Explained = z.strictObject({ was: Timestamp.nullable(), why: text(W.cause), done: text(W.done) })
const Announced = z
  .strictObject({ region: z.string().max(16).nullable(), hostedId: Id.nullable(), from: Timestamp, until: Timestamp, note: line(W.note) })
  .refine(({ region, hostedId }) => (region === null) !== (hostedId === null), { path: ['region'], message: 'names a region or one Runtime, and not both' })
  .refine(({ from, until }) => Date.parse(until) > Date.parse(from) && Date.parse(until) - Date.parse(from) <= 24 * 3_600_000, { path: ['until'], message: 'is after the beginning, and within a day of it' })

/** `numbers`: use, state and versions. `log`: the last lines. `runs`, `run`, `conversations`, `conversation`: with texts alone. */
export const STUDIO_HOSTED_LOOKS = ['numbers', 'log', 'runs', 'run', 'conversations', 'conversation'] as const
export type StudioHostedLookAt = (typeof STUDIO_HOSTED_LOOKS)[number]
export const HostedDoorForSupport = z.strictObject({ id: Id, organization: z.string().max(200), region: z.string().max(100), reason: z.string().max(W.reason), withTexts: z.boolean(), areas: z.array(z.string().max(63)).max(W.areas), state: z.enum(['asked', 'open']), until: Timestamp.nullable() })
export type HostedDoorForSupport = z.infer<typeof HostedDoorForSupport>
export const HostedDoorsForSupport = z.strictObject({ doors: z.array(HostedDoorForSupport).max(200) })
export type HostedDoorsForSupport = z.infer<typeof HostedDoorsForSupport>
/** `text`: what the Runtime said, as JSON or lines. */
export const HostedLookInside = z.strictObject({ at: Timestamp, what: z.enum(STUDIO_HOSTED_LOOKS), text: z.string().max(W.look), next: z.string().max(200).nullable() })
export type HostedLookInside = z.infer<typeof HostedLookInside>

const OrgParams = z.strictObject({ orgId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/hosted'
const people = studioPeople('runtimes')
const on = <const M extends 'GET' | 'POST' | 'PUT', const P extends string>(method: M, path: P) => ({ method, path: `${PATH}${path}` as `${typeof PATH}${P}`, params: OrgParams })
const after = z.string().max(200).optional()

export const STUDIO_HOSTED_WATCH_ROUTES = {
  'studio.hosted.state': defineRoute({ id: 'studio.hosted.state', ...on('GET', '/state'), response: StudioHostedWatch, ...studioRead }),
  /** `find`: a part of what was written about it, of its cause in words, or of its day, such as 2026-12-12. */
  'studio.hosted.breaks': defineRoute({ id: 'studio.hosted.breaks', ...on('GET', '/state/breaks'), query: StudioHostedLookFor, response: StudioHostedBreaks, ...studioRead }),
  'studio.hosted.measurements': defineRoute({
    id: 'studio.hosted.measurements', method: 'GET', path: `${PATH}/state/months/:month`, params: OrgParams.extend({ month: StudioHostedMonth }), response: { kind: 'stream', contentTypes: ['text/csv'] }, ...studioRead,
  }),
  'studio.hosted.setTold': defineRoute({ id: 'studio.hosted.setTold', ...on('PUT', '/state/told'), repeatable: true, body: StudioHostedSetTold, response: StudioHostedTold, ...people }),
  'studio.hosted.tryTold': defineRoute({ id: 'studio.hosted.tryTold', ...on('POST', '/state/told/try'), body: z.strictObject({}), response: StudioHostedWatch, ...people }),
  'studio.hosted.doors': defineRoute({ id: 'studio.hosted.doors', ...on('GET', '/help'), query: z.strictObject({ after }), response: StudioHostedDoors, ...studioRead }),
  'studio.hosted.askHelp': defineRoute({ id: 'studio.hosted.askHelp', ...on('POST', '/help'), body: StudioHostedAskHelp, response: StudioHostedWatch, status: 201, idempotency: 'supported', ...people }),
  'studio.hosted.endHelp': defineRoute({ id: 'studio.hosted.endHelp', ...on('POST', '/help/end'), repeatable: true, body: z.strictObject({ doorId: Id }), response: StudioHostedWatch, ...people }),
} as const

const mine = { auth: 'session', scope: 'user' } as const
const HostedParams = z.strictObject({ hostedId: Id })
export const HOSTED_OPERATOR_ROUTES = {
  'me.hosted.list': defineRoute({ id: 'me.hosted.list', method: 'GET', path: '/api/v1/me/hosted', ...mine, query: z.strictObject({ find: z.string().trim().max(100).default(''), after }), response: AllHostedForOperators }),
  'me.hosted.get': defineRoute({ id: 'me.hosted.get', method: 'GET', path: '/api/v1/me/hosted/:hostedId', ...mine, params: HostedParams, query: z.strictObject({ after }), response: OneHostedForOperators }),
  /** `was`: `writtenAt` that the page showed. */
  'me.hosted.explain': defineRoute({ id: 'me.hosted.explain', method: 'PUT', path: '/api/v1/me/hosted/:hostedId/breaks/:breakId', ...mine, params: HostedParams.extend({ breakId: Id }), body: Explained, response: OneHostedForOperators, idempotency: 'supported' }),
  'me.hosted.announce': defineRoute({ id: 'me.hosted.announce', method: 'POST', path: '/api/v1/me/hosted-windows', ...mine, body: Announced, response: z.strictObject({ announced: Count }), status: 201, idempotency: 'supported' }),
  'me.hosted.withdraw': defineRoute({ id: 'me.hosted.withdraw', method: 'POST', path: '/api/v1/me/hosted/:hostedId/windows/:windowId/withdraw', ...mine, params: HostedParams.extend({ windowId: Id }), body: z.strictObject({}), response: OneHostedForOperators }),
  'me.hosted.doors': defineRoute({ id: 'me.hosted.doors', method: 'GET', path: '/api/v1/me/hosted-doors', ...mine, response: HostedDoorsForSupport }),
  'me.hosted.look': defineRoute({
    id: 'me.hosted.look', method: 'GET', path: '/api/v1/me/hosted-doors/:doorId/look', ...mine, params: z.strictObject({ doorId: Id }),
    query: z.strictObject({ what: z.enum(STUDIO_HOSTED_LOOKS), area: z.string().max(63).optional(), id: z.string().max(100).optional(), after }), response: HostedLookInside,
  }),
} as const
