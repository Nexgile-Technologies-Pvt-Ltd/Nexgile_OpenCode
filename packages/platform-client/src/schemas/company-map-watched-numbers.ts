/**
 * Numbers of the company map that somebody watches (USE-6 #2470, docs/cloud/company-map-watched-numbers.md).
 *
 * A watch asks one number by the clock, in the name of whoever made it, and says when it is not as it should be: to people, to channels, and to tasks that wait for it
 * (`number_watched`, trigger-catalogue.ts). It is theirs alone: nobody else sees it, and whoever hears of it hears the value only when they may ask for it themselves.
 *
 * Under /api/v1/orgs/:orgId/company-map:
 *
 * GET    /watched-numbers                      companyMapWatched.list       data.ask   their own: all of them, or those of a number
 * GET    /watched-numbers/people               companyMapWatched.people     data.ask   who can be told, and who of them may ask for the number
 * POST   /watched-numbers/try                  companyMapWatched.try        data.ask   asks once and says what the watch would do. Nobody is told
 * POST   /watched-numbers                      companyMapWatched.add        data.ask
 * GET    /watched-numbers/:watchId             companyMapWatched.one        their own, with its last looks
 * PATCH  /watched-numbers/:watchId             companyMapWatched.change     their own
 * DELETE /watched-numbers/:watchId             companyMapWatched.remove     their own
 * POST   /watched-numbers/:watchId/looks       companyMapWatched.lookNow    their own
 *
 * For people only: a token has no watch. While `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { API_TOKEN_NUMBER_LIMITS, NumberId } from './api-token-numbers.ts'
import { Id, Timestamp } from './common.ts'
import { DataWhen } from './data-pages.ts'
import { TimeZone } from './workspaces.ts'

export const NUMBER_WATCH_LIMITS = {
  ofPerson: 50, people: 20, rooms: 5,
  /** The days that a value can be over, and for how many days nothing more is said after it was told. */
  days: 366, quietDays: 90,
  /** The digits of a limit, and the most rows that somebody can ask for. */
  limitChars: 30, leastRows: 1_000_000, percent: 10_000,
  /** The looks that the page shows, and for how long they are kept. */
  looks: 30, looksKeptDays: 180,
  page: 50, peopleFound: 10,
  /** Of one number that its page shows. */
  goals: 20,
} as const
const L = NUMBER_WATCH_LIMITS
const titleChars = API_TOKEN_NUMBER_LIMITS.titleChars
const Version = z.number().int().min(1).max(2_147_483_647)

const Decimal = z.string().trim().max(L.limitChars).regex(/^-?\d{1,18}(?:\.\d{1,6})?$/, 'must be a number such as 95 or -0.5')
const Time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 07:00')

/**
 * When it says something. `under`, `over`: the value is under or over the limit, and a value that is exactly the limit is neither. `changes`: it differs by more than so many percent from the
 * value of the look before. `no_value`: the sources answered, and nothing is there to count. A source that does not answer is never one of these.
 */
export const NUMBER_WATCH_IS = ['under', 'over', 'changes', 'no_value'] as const
export type NumberWatchIs = (typeof NUMBER_WATCH_IS)[number]
export const NumberWatchRule = z.discriminatedUnion('is', [
  z.strictObject({ is: z.literal('under'), limit: Decimal }),
  z.strictObject({ is: z.literal('over'), limit: Decimal }),
  z.strictObject({ is: z.literal('changes'), percent: z.number().positive().max(L.percent).multipleOf(0.1) }),
  z.strictObject({ is: z.literal('no_value') }),
])
export type NumberWatchRule = z.infer<typeof NumberWatchRule>

/** `{ each: 'hour' }`: each hour at the minutes of `time`. Otherwise on days of the week (1 is Monday), or on a day of each month. */
export const NumberWatchWhen = z.union([z.strictObject({ each: z.literal('hour') }), DataWhen])
export type NumberWatchWhen = z.infer<typeof NumberWatchWhen>

const Ids = (most: number) => z.array(Id).max(most).refine((all) => new Set(all.map((id) => id.toLowerCase())).size === all.length, { message: 'names one twice' })
const fields = {
  numberId: NumberId,
  /** The value is over the last so many days: until yesterday, or with today where it is asked each hour. Null: over everything that there is. */
  days: z.number().int().min(1).max(L.days).nullable(),
  rule: NumberWatchRule,
  /** Only where at least so many rows lie behind the value: the percentage of two orders says nothing. Null: always. */
  leastRows: z.number().int().min(1).max(L.leastRows).nullable(),
  /** Only when it is so at two looks in a row. */
  twice: z.boolean(),
  /** After it was told, nothing more is said for so many days. Is it still so then, it is told once more. */
  quietDays: z.number().int().min(1).max(L.quietDays),
  when: NumberWatchWhen, time: Time, timeZone: TimeZone,
  /** Who hears it: whoever made it, other people, channels. Tasks wait for it by a start of their own (`tasks.triggers.add`). */
  me: z.boolean(), people: Ids(L.people), rooms: Ids(L.rooms),
} as const
const TWICE = { message: 'is not possible for a change: it is held against the value before, which is another one each time', path: ['twice'] }
export const NumberWatchBody = z.strictObject({ id: Id, ...fields }).refine(({ twice, rule }) => !(twice && rule.is === 'changes'), TWICE)
export type NumberWatchBody = z.input<typeof NumberWatchBody>
/** `isPaused`: false goes on. `isRight: true`: the number means something else by now, and its limit was looked at and holds. */
export const NumberWatchPatch = z.strictObject({ ...fields, isPaused: z.boolean(), isRight: z.literal(true) }).omit({ numberId: true }).partial().extend({ expectedVersion: Version })
export type NumberWatchPatch = z.input<typeof NumberWatchPatch>
export const NumberWatchTryBody = z.strictObject({ numberId: fields.numberId, days: fields.days, rule: fields.rule, leastRows: fields.leastRows, isHourly: z.boolean(), timeZone: TimeZone, /** Somebody else than whoever asks would hear it. */ hasOthers: z.boolean() })
export type NumberWatchTryBody = z.input<typeof NumberWatchTryBody>

/**
 * What became of a look. `waiting`: a source did not answer, and it is asked again. `fine`: it is as it should be. `first`: it is not, and somebody wants to know it only after two looks in a
 * row. `quiet`: it is not, and that was told a short time ago. `told`. `few`: fewer rows than somebody asked for. `left_out`: no answer came in time. `failed`: there is no value, and why.
 */
export const NUMBER_LOOK_STATES = ['waiting', 'fine', 'first', 'quiet', 'told', 'few', 'left_out', 'failed'] as const
export type NumberLookState = (typeof NUMBER_LOOK_STATES)[number]
const Value = z.string().max(400).nullable()
export const NumberWatchLook = z.strictObject({
  id: Id, dueAt: Timestamp, state: z.enum(NUMBER_LOOK_STATES),
  from: z.iso.date().nullable(), to: z.iso.date().nullable(),
  /** As a text with all its digits. Null: no row counts, or nobody knows it yet. */
  value: Value,
  /** That of the look before, which has one. */
  before: Value,
  rows: z.number().int().min(0).nullable(),
  sources: z.array(z.string().max(200)).max(40),
  /** Why there is no value, for a person. */
  message: z.string().max(2_000).nullable(),
  endedAt: Timestamp.nullable(), nextTryAt: Timestamp.nullable(),
  /** The watch had another rule then, so it says nothing about the one of now. */
  isOld: z.boolean(),
})
export type NumberWatchLook = z.infer<typeof NumberWatchLook>

/**
 * Why it does not go on. `person`: somebody paused it. `no_right`: whoever made it may not ask any more. `not_there`: the number does not count, or not for them. `meaning`: the number means
 * something else since its limit was set, and somebody has to look at the limit. `own_rows`: a source shows each person their own rows, and others would hear it.
 */
export const NUMBER_WATCH_PAUSES = ['person', 'no_right', 'not_there', 'meaning', 'own_rows'] as const
export type NumberWatchPause = (typeof NUMBER_WATCH_PAUSES)[number]

const Hears = z.strictObject({ id: Id, name: z.string().max(300), /** They may ask for the number themselves. Otherwise they hear that it is not as it should be, without its name and its value. */ mayAsk: z.boolean() })
const RoomOf = z.strictObject({ id: Id, name: z.string().max(300).nullable(), program: z.string().max(300) })
/** A task that starts when it is told. */
const TaskOf = z.strictObject({ workspaceId: Id, workspace: z.string().max(300), taskId: z.string().max(100), name: z.string().max(300), triggerId: Id, isOn: z.boolean() })
export const NumberWatch = z.strictObject({
  id: Id,
  /** Without a title it does not count any more, or not for this person. */
  number: z.strictObject({
    id: NumberId, title: z.string().max(titleChars).nullable(), unit: z.string().max(200).nullable(),
    /** Why its value cannot be over some days. Null: it can. */
    noDays: z.string().max(1_000).nullable(),
    /** It is counted over the rows of one table, so a least number of them can be asked for. */
    hasRows: z.boolean(),
  }),
  days: fields.days, rule: NumberWatchRule, leastRows: fields.leastRows, twice: z.boolean(), quietDays: fields.quietDays, when: NumberWatchWhen, time: Time, timeZone: z.string().max(100),
  me: z.boolean(), people: z.array(Hears).max(L.people), rooms: z.array(RoomOf).max(L.rooms), tasks: z.array(TaskOf).max(100),
  paused: z.enum(NUMBER_WATCH_PAUSES).nullable(), nextAt: Timestamp.nullable(),
  /** When it was told last, and until when nothing more is said. */
  toldAt: Timestamp.nullable(), quietUntil: Timestamp.nullable(),
  last: NumberWatchLook.nullable(), version: Version, createdAt: Timestamp,
})
export type NumberWatch = z.infer<typeof NumberWatch>

/** `no`: there is no value now, and why. `holds`: with this value somebody would be told. Null for a change, when there is nothing to hold it against. */
export const NumberWatchTried = z.strictObject({
  value: Value, rows: z.number().int().min(0).nullable(), unit: z.string().max(200).nullable(), from: z.iso.date().nullable(), to: z.iso.date().nullable(), sources: z.array(z.string().max(200)).max(40),
  notes: z.array(z.string().max(2_000)).max(100), holds: z.boolean().nullable(), isFew: z.boolean(), askedAt: Timestamp,
  no: z.strictObject({ isAway: z.boolean(), message: z.string().max(2_000) }).nullable(),
})
export type NumberWatchTried = z.infer<typeof NumberWatchTried>

/** A goal of a workstream that this number is. Who sees it may be in its workspace and may ask for the number. */
export const NumberGoal = z.strictObject({
  id: Id, workspaceId: Id, workstream: z.string().max(300), /** In this app, behind `/o/<slug>`. */ path: z.string().max(2_000),
  way: z.enum(['under', 'over']), target: z.number(), until: z.iso.date().nullable(), unit: z.string().max(100), days: fields.days, isPaused: z.boolean(),
  /** Of the first measurement, and of the last one that had an answer. Null: there was none yet. */
  first: Value, value: Value, from: z.iso.date().nullable(), to: z.iso.date().nullable(), measuredAt: Timestamp.nullable(),
  /** Why the last measurement brought no value. */
  message: z.string().max(2_000).nullable(),
  /** In whose name it is asked. Null: they have left. */
  person: z.string().max(300).nullable(),
  /** The number means something else than when its values began to count, so they do not count until somebody looks at it on the page of the goal. */
  isOther: z.boolean(),
})
export type NumberGoal = z.infer<typeof NumberGoal>

const OfOrg = z.strictObject({ orgId: Id })
const OfWatch = OfOrg.extend({ watchId: Id })
const at = '/api/v1/orgs/:orgId/company-map/watched-numbers' as const
const people = { auth: 'session', scope: 'org' } as const
const One = z.strictObject({ watch: NumberWatch, looks: z.array(NumberWatchLook).max(L.looks) })

export const COMPANY_MAP_WATCHED_ROUTES = {
  'companyMapWatched.list': defineRoute({
    id: 'companyMapWatched.list', method: 'GET', path: at, params: OfOrg, query: z.strictObject({ numberId: NumberId.optional(), after: Id.optional() }),
    response: z.strictObject({ watches: z.array(NumberWatch).max(L.page), next: Id.nullable(), total: z.number().int().min(0) }), ...people,
  }),
  'companyMapWatched.people': defineRoute({
    id: 'companyMapWatched.people', method: 'GET', path: `${at}/people`, params: OfOrg, query: z.strictObject({ numberId: NumberId, search: z.string().trim().max(200).default('') }),
    response: z.strictObject({ people: z.array(Hears).max(L.peopleFound), isMore: z.boolean() }), ...people,
  }),
  'companyMapWatched.try': defineRoute({
    id: 'companyMapWatched.try', answerSeconds: 110, method: 'POST', path: `${at}/try`, params: OfOrg, body: NumberWatchTryBody, response: NumberWatchTried, ...people,
    idempotency: { refuse: 'It changes nothing, and its answer is about the sources of now.' },
  }),
  'companyMapWatched.goals': defineRoute({
    id: 'companyMapWatched.goals', method: 'GET', path: '/api/v1/orgs/:orgId/company-map/numbers/:numberId/goals', params: OfOrg.extend({ numberId: NumberId }),
    response: z.strictObject({ goals: z.array(NumberGoal).max(L.goals) }), ...people,
  }),
  'companyMapWatched.add': defineRoute({ id: 'companyMapWatched.add', method: 'POST', path: at, params: OfOrg, body: NumberWatchBody, response: One, status: 201, idempotency: 'supported', ...people }),
  'companyMapWatched.one': defineRoute({ id: 'companyMapWatched.one', method: 'GET', path: `${at}/:watchId`, params: OfWatch, response: One, ...people }),
  'companyMapWatched.change': defineRoute({ id: 'companyMapWatched.change', method: 'PATCH', path: `${at}/:watchId`, params: OfWatch, body: NumberWatchPatch, response: One, ...people }),
  'companyMapWatched.remove': defineRoute({ id: 'companyMapWatched.remove', method: 'DELETE', path: `${at}/:watchId`, params: OfWatch, response: z.strictObject({ ok: z.literal(true) }), ...people }),
  'companyMapWatched.lookNow': defineRoute({ id: 'companyMapWatched.lookNow', method: 'POST', path: `${at}/:watchId/looks`, params: OfWatch, response: One, status: 202, idempotency: 'supported', ...people }),
} as const
