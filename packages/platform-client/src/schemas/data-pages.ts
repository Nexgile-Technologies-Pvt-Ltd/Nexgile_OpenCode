/**
 * Answers to questions about data that people keep, and questions that are asked by the clock (WIS-5; docs/cloud/data-questions.md). An answer is a card: one number,
 * or a few rows, counted in two ways (`@nexgile/shared/databases/answer`). A page keeps its two questions and asks them again with the rights of whoever opens it.
 *
 * POST   /api/v1/orgs/:orgId/data-answers                                     data.askAgain        data.ask, and a question of their own or of a workspace that they are in
 * GET    /api/v1/orgs/:orgId/data-pages                                       data.pages           data.ask
 * POST   /api/v1/orgs/:orgId/data-pages                                       data.keepPage        as data.askAgain
 * GET    /api/v1/orgs/:orgId/data-places                                      data.places          data.ask
 * GET    /api/v1/orgs/:orgId/data-pages/:pageId                               data.page            data.ask
 * PATCH  /api/v1/orgs/:orgId/data-pages/:pageId                               data.updatePage      data.ask, and their own page or data.manage
 * DELETE /api/v1/orgs/:orgId/data-pages/:pageId                               data.deletePage      the same
 * POST   /api/v1/orgs/:orgId/data-pages/:pageId/answers                       data.openPage        data.ask; `keep` as data.updatePage
 * PUT    /api/v1/orgs/:orgId/data-pages/:pageId/changes-read                  data.readChanges     data.ask, with the company map
 * POST   /api/v1/orgs/:orgId/data-pages/:pageId/number                        data.useNumber       as data.updatePage, with the company map
 * POST   /api/v1/orgs/:orgId/data-pages/:pageId/schedules                     data.addSchedule     data.ask
 * PATCH  /api/v1/orgs/:orgId/data-pages/:pageId/schedules/:scheduleId         data.updateSchedule  their own
 * DELETE /api/v1/orgs/:orgId/data-pages/:pageId/schedules/:scheduleId         data.deleteSchedule  their own
 * POST   /api/v1/orgs/:orgId/data-pages/:pageId/schedules/:scheduleId/runs    data.sendNow         their own
 *
 * A page over the company map (USE-3) keeps a question in the names of the map. It is there for who may ask each of its sources, and while `cloud.company_map` is on.
 *
 * A page is there only for who may ask its database: for all others it answers 404, with no number, no name and no word of its question. While `cloud.data_agent` is
 * off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { NumberId, NumberSplitBy } from './api-token-numbers.ts'
import { Id, isOneLine, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { CompanyMapKey, CompanyMapVersionMark } from './company-map.ts'
import { COMPANY_MAP_BECAME } from './company-map-versions.ts'
import { AnswerFrom, AnswerInstead, AnswerMissing, AnswerNotCounted } from './data-answer-rests.ts'
import { DATA_LIMITS } from './data-connections.ts'
import { TimeZone } from './workspaces.ts'

export const DATA_PAGE_LIMITS = {
  /** Of an organisation. */
  pages: 5_000,
  /** Of one person for one page. */
  schedules: 5,
  /** Of one person in an organisation. */
  schedulesOfPerson: 100,
  /** What a page says about its last times. */
  runs: 10,
  runsKeptDays: 180,
  /** Channels to choose from. */
  rooms: 200,
  points: 500,
  /** Of what changed in the company map, so many are named. */
  changes: 3,
  /** Numbers of the company map that a page is offered. */
  numbers: 5,
} as const

// ── the card ────────────────────────────────────────────────────────────────

const Text = z.string().max(2_000)
const Column = z.string().min(1).max(1_000).nullable()
const Version = z.number().int().min(1).max(2_147_483_647)
const Person = z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() })
const Connection = z.strictObject({ id: Id, name: z.string().max(DATA_LIMITS.nameChars) })

/** What is said about the rows: which column has the number, and in what it is counted. */
export const DataAnswerLook = z.strictObject({
  question: z.string().min(1).max(300), unit: z.string().max(40).nullable(), period: z.string().max(120).nullable(), dataUntil: z.string().max(120).nullable(), why: z.string().max(1_000).nullable(),
  valueColumn: Column, labelColumn: Column, seriesColumn: Column, row: z.enum(['first', 'last', 'all']), checkColumn: Column, checkedHow: z.string().max(300).nullable(), because: z.string().max(1_000).nullable(),
})
export type DataAnswerLook = z.infer<typeof DataAnswerLook>

const NumberText = z.string().max(1_000)
/** The labels, or the names of the series, are the numbers of these: 1 is Monday, or January. A page writes the names, in the language of whoever reads. */
const LineCycle = z.enum(['weekday', 'month_of_year', 'quarter_of_year'])
export const DataAnswerCard = z.strictObject({
  version: z.literal(1), kind: z.enum(['number', 'rows', 'nothing']), question: Text, connection: z.string().max(200), value: NumberText.nullable(), unit: Text.nullable(), period: Text.nullable(), dataUntil: Text.nullable(), askedAt: Timestamp.nullable(),
  change: z.strictObject({ percent: z.number().nullable(), value: NumberText, label: Text }).nullable(),
  points: z.strictObject({ of: LineCycle.optional(), seriesOf: LineCycle.optional(), labels: z.array(Text).max(DATA_PAGE_LIMITS.points), series: z.array(z.strictObject({ name: Text, values: z.array(NumberText.nullable()).max(DATA_PAGE_LIMITS.points) })).max(8), isCut: z.boolean() }).nullable(),
  why: Text.nullable(), statement: z.string().max(DATA_LIMITS.statementChars).nullable(), tables: z.array(z.string().max(600)).max(200), bytes: z.number().min(0).nullable(), usd: z.number().min(0).nullable(),
  check: z.strictObject({ state: z.enum(['same', 'differs', 'none']), statement: z.string().max(DATA_LIMITS.statementChars).nullable(), value: NumberText.nullable(), how: Text.nullable(), because: Text.nullable(), /** The second way asked these, and the first one did not. */ sources: z.array(z.string().max(300)).max(20).optional() }),
  notes: z.array(z.strictObject({ id: Id.optional(), about: Text, note: Text, by: z.string().max(200).nullable(), entry: z.string().max(200).optional() })).max(20), asked: Id.nullable(), checked: Id.nullable(), look: DataAnswerLook.nullable(),
  /** There can be rows that this person may not see, and nothing here counts them (ACR-5). */
  ownRows: z.literal(true).optional(),
  /** ONE-5: systems that do not say the same about it: both values, which one counts, and who can decide where nobody has. */
  differs: z.array(Text).max(20).optional(),
  /** ACR-6: each source with its time and its rows, which rows found no partner in another one, and where nobody could count that. */
  from: z.array(AnswerFrom).max(20).optional(),
  missing: z.array(AnswerMissing).max(20).optional(),
  notCounted: z.array(AnswerNotCounted).max(20).optional(),
  /** What else an answer over several sources says beside its rows, such as the rates with which amounts were changed. English, as the program says it. */
  says: z.array(Text).max(20).optional(),
  /** ACR-3: it was asked with the names of the company map, over the sources that `connection` names. `id`: the whole question, whose plan can be opened. */
  across: z.strictObject({ id: Id }).optional(),
  /** There is a company map, and this statement is not out of it. */
  outsideMap: z.literal(true).optional(),
  /** What of the company map it rests on (USE-1). `isNew`: approved after the last answer of the chat that rested on it. */
  counted: z.array(z.strictObject({ kind: z.string().max(40), id: z.string().max(200), title: z.string().max(300), approvedAt: z.string().max(40).optional(), sources: z.number().int().min(0).optional(), isNew: z.literal(true).optional() })).max(40).optional(),
  /** When the version of the map was approved with which it was asked. */
  mapAt: z.string().max(40).optional(),
  /** The approved number of the map that stands there as it is. */
  checkedNumber: z.string().max(200).optional(),
  /** Approved numbers that the question names and that were not taken. */
  notTaken: z.strictObject({ numbers: z.array(z.strictObject({ id: z.string().max(200), title: z.string().max(300) })).max(20), why: Text.nullable() }).optional(),
  /** USE-3: the sources do not have all rows of these times any more: their numbers are from `at`, as the map counted then. */
  older: z.strictObject({ labels: z.array(Text).min(1).max(DATA_PAGE_LIMITS.points), at: z.string().max(40) }).optional(),
})
export type DataAnswerCard = z.infer<typeof DataAnswerCard>

/**
 * Why there is no number. `away`: the database did not answer, and it can be tried again. `limit`: the question or the day is over a limit. `closed`: something in it may
 * not be seen any more. `changed`: a table or a column is not there any more, or has another name (CMP-8); `message` says which. `stopped`: what it rests on, such as a number of the company map, gives no answer now, and `message` says why. `no_rows`, `no_value`: it was asked and has no number. `other`: `message` says it.
 */
export const DATA_NO_ANSWERS = ['away', 'limit', 'closed', 'changed', 'stopped', 'no_rows', 'no_value', 'other'] as const
export const DataNoAnswer = z.strictObject({ why: z.enum(DATA_NO_ANSWERS), message: Text, /** Which one of several sources is away. */ source: z.string().max(200).optional(), instead: AnswerInstead.optional() })
export type DataNoAnswer = z.infer<typeof DataNoAnswer>

// ── pages ───────────────────────────────────────────────────────────────────

/** `again`: asks again when somebody opens it. `kept`: shows the numbers of then, with their date. */
export const DATA_PAGE_OPENS = ['again', 'kept'] as const
export type DataPageOpens = (typeof DATA_PAGE_OPENS)[number]

const Entry = z.strictObject({
  id: Id, title: z.string().max(DATA_LIMITS.titleChars),
  /** Null: it is a page over the company map, and `sources` has what it asks. */
  connection: Connection.nullable(), sources: z.array(Connection).max(50).optional(), opensWith: z.enum(DATA_PAGE_OPENS), keptAt: Timestamp, createdBy: Person, createdAt: Timestamp, updatedAt: Timestamp, version: Version,
  /** The person's own orders by the clock that go on. */
  schedules: z.number().int().min(0),
  may: z.strictObject({ change: z.boolean() }),
})
export const DataPageEntry = Entry
export type DataPageEntry = z.infer<typeof DataPageEntry>

/** Each week on some days (1 is Monday), or on a day of each month. */
export const DataWhen = z.union([
  z.strictObject({ days: z.array(z.number().int().min(1).max(7)).min(1).max(7) }),
  z.strictObject({ monthDay: z.number().int().min(1).max(28) }),
])
export type DataWhen = z.infer<typeof DataWhen>
const Time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 08:00')

export const DATA_WHEN_AWAY = ['later', 'left_out'] as const
export const DATA_RUN_STATES = ['waiting', 'sent', 'left_out', 'failed'] as const
export const DATA_PAUSES = ['person', 'no_right', 'no_place'] as const

const RoomOf = z.strictObject({ id: Id, name: z.string().max(300).nullable(), program: z.string().max(300) })
/** `me`: in the app and by email. `chat`: the person's own chat with the bot. Null in a channel or a program: it is gone. */
export const DataGoesTo = z.union([z.strictObject({ to: z.literal('me') }), z.strictObject({ to: z.literal('chat'), program: z.strictObject({ id: Id, name: z.string().max(300) }).nullable() }), z.strictObject({ to: z.literal('channel'), room: RoomOf.nullable() })])
export type DataGoesTo = z.infer<typeof DataGoesTo>

/** USE-3: something of the company map that a page goes by, and that means something else since the page was made. */
export const DataPageChange = CompanyMapKey.extend({
  title: z.string().max(400), became: z.enum(COMPANY_MAP_BECAME),
  /** The version that changed it last, and what whoever approved it wrote beside it. */
  version: CompanyMapVersionMark, note: z.string().max(2_000).nullable(),
  /** This person has said that they read it. */
  isRead: z.boolean(),
})
export type DataPageChange = z.infer<typeof DataPageChange>

/** USE-3: a number of the company map that a page of one database could stand on instead. */
export const DataPageNumber = z.strictObject({ id: NumberId, title: z.string().max(300) })
export type DataPageNumber = z.infer<typeof DataPageNumber>

/** CMP-7: with which version of the company map it was worked out. Not there: with words of its own. */
const mapVersion = CompanyMapVersionMark.optional()
export const DataScheduleRun = z.strictObject({ id: Id, dueAt: Timestamp, state: z.enum(DATA_RUN_STATES), reason: z.string().max(40).nullable(), message: Text.nullable(), endedAt: Timestamp.nullable(), nextTryAt: Timestamp.nullable(), /** The source that did not answer, when it came later because of it. */ awaySource: z.string().max(200).optional(), mapVersion })
export type DataScheduleRun = z.infer<typeof DataScheduleRun>
export const DataSchedule = z.strictObject({
  id: Id, when: DataWhen, time: Time, timeZone: z.string().max(100), goesTo: DataGoesTo, whenAway: z.enum(DATA_WHEN_AWAY),
  /** `person`: paused by hand. `no_right`: the person may not ask this database any more. `no_place`: it cannot be sent to where it should go. */
  paused: z.enum(DATA_PAUSES).nullable(), nextAt: Timestamp.nullable(), version: Version, createdAt: Timestamp, runs: z.array(DataScheduleRun).max(DATA_PAGE_LIMITS.runs),
})
export type DataSchedule = z.infer<typeof DataSchedule>

export const DataPage = Entry.extend({
  statement: z.string().max(DATA_LIMITS.statementChars), checkStatement: z.string().max(DATA_LIMITS.statementChars).nullable(), look: DataAnswerLook,
  /** The numbers of `keptAt`. Null: what may be seen in this database has changed since, so nobody gets them. */
  kept: DataAnswerCard.nullable(),
  workspaceId: Id.nullable(), sessionId: z.string().max(200).nullable(),
  mySchedules: z.array(DataSchedule).max(DATA_PAGE_LIMITS.schedules),
  /** For whoever may change the page: how many orders of other people go with it. */
  othersSchedules: z.number().int().min(0),
  mapVersion,
  /** CMP-8: what these numbers rest on gives no answer now, such as a number of the company map whose column is gone. */
  stopped: DataNoAnswer.optional(),
  /** Of a page over the map: what it goes by means something else since the page was made. Its numbers are worked out as the map says it now, the older ones too. */
  changes: z.array(DataPageChange).max(DATA_PAGE_LIMITS.changes).optional(),
  /** So many more changed. */
  moreChanges: z.number().int().min(1).optional(),
  /** For whoever may change a page that asks one database in its SQL: the company map has these numbers for what it is about. */
  mapNumbers: z.array(DataPageNumber).min(1).max(DATA_PAGE_LIMITS.numbers).optional(),
})
export type DataPage = z.infer<typeof DataPage>

// ── bodies ──────────────────────────────────────────────────────────────────

const Words = z.string().trim().refine(isOneLine, { message: 'must be one line' }).refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
const Title = Words.pipe(z.string().min(1).max(DATA_LIMITS.titleChars))
/** An answer that is there: its questions by their ids in the record, and what was said about their rows. No number is in it: it is counted again. */
const Said = z.strictObject({ asked: Id, checked: Id.nullable(), look: DataAnswerLook, notes: z.array(Id).max(20).default([]) })
export const DataAnswerBody = Said
export type DataAnswerBody = z.input<typeof DataAnswerBody>
export const DataPageBody = Said.extend({
  /** Made by whoever keeps it: the same one sent twice is one page. */
  id: Id, title: Title, opensWith: z.enum(DATA_PAGE_OPENS).default('again'), workspaceId: Id.nullable().default(null), sessionId: z.string().min(1).max(200).nullable().default(null),
})
export type DataPageBody = z.input<typeof DataPageBody>
export const DataPagePatch = z.strictObject({ expectedVersion: Version, title: Title.optional(), opensWith: z.enum(DATA_PAGE_OPENS).optional() })
export type DataPagePatch = z.input<typeof DataPagePatch>

/** The days of a page, which are others each time it is asked. */
export const DATA_PAGE_PERIODS = ['this month', 'last month', 'this quarter', 'last quarter', 'this year', 'last year', 'last 30 days', 'last 12 months'] as const
export type DataPagePeriod = (typeof DATA_PAGE_PERIODS)[number]
/** From now on the page asks the company map for `number`, for these days (null: everything that is there), with a line for each of `by` (null: one number). Without `keep` it is only tried, and nothing changes. */
export const DataPageNumberBody = z.strictObject({ expectedVersion: Version, number: NumberId, during: z.enum(DATA_PAGE_PERIODS).nullable(), by: NumberSplitBy.nullable(), keep: z.boolean().default(false) })
export type DataPageNumberBody = z.input<typeof DataPageNumberBody>

const GoesToBody = z.union([z.strictObject({ to: z.literal('me') }), z.strictObject({ to: z.literal('chat'), programId: Id }), z.strictObject({ to: z.literal('channel'), roomId: Id })])
const ScheduleBody = z.strictObject({ when: DataWhen, time: Time, timeZone: TimeZone, goesTo: GoesToBody, whenAway: z.enum(DATA_WHEN_AWAY) })
/** `id`: made by whoever schedules it, so that the same one sent twice is there once. */
export const DataScheduleBody = ScheduleBody.extend({ id: Id })
export type DataScheduleBody = z.input<typeof DataScheduleBody>
export const DataSchedulePatch = ScheduleBody.partial().extend({ expectedVersion: Version, isPaused: z.boolean().optional() })
export type DataSchedulePatch = z.input<typeof DataSchedulePatch>

const Org = z.strictObject({ orgId: Id })
const OfPage = Org.extend({ pageId: Id })
const OfSchedule = OfPage.extend({ scheduleId: Id })
const Answer = z.strictObject({ page: DataPage })
const at = '/api/v1/orgs/:orgId/data-pages' as const
const people = { auth: 'session', scope: 'org' } as const

export const DATA_PAGE_ROUTES = {
  'data.askAgain': defineRoute({
    id: 'data.askAgain', method: 'POST', path: '/api/v1/orgs/:orgId/data-answers', params: Org, body: DataAnswerBody, response: z.strictObject({ card: DataAnswerCard.nullable(), no: DataNoAnswer.nullable() }), answerSeconds: 110, ...people,
  }),
  'data.pages': defineRoute({ id: 'data.pages', method: 'GET', path: at, params: Org, query: PageQuery.extend({ query: z.string().trim().min(1).max(200).optional(), connectionId: Id.optional(), /** `database`: none that asks the company map (USE-3). */ of: z.literal('database').optional() }), response: Page(DataPageEntry), ...people }),
  'data.keepPage': defineRoute({ id: 'data.keepPage', method: 'POST', path: at, params: Org, body: DataPageBody, response: z.strictObject({ page: DataPage.nullable(), no: DataNoAnswer.nullable() }), answerSeconds: 110, ...people }),
  'data.page': defineRoute({ id: 'data.page', method: 'GET', path: `${at}/:pageId`, params: OfPage, response: Answer, ...people }),
  'data.updatePage': defineRoute({ id: 'data.updatePage', method: 'PATCH', path: `${at}/:pageId`, params: OfPage, body: DataPagePatch, response: Answer, ...people }),
  'data.deletePage': defineRoute({ id: 'data.deletePage', method: 'DELETE', path: `${at}/:pageId`, params: OfPage, response: z.strictObject({ ok: z.literal(true) }), ...people, idempotency: 'supported' }),
  /** Asks again, with the rights of whoever opens it. `keep`: its numbers take the place of the kept ones. */
  'data.openPage': defineRoute({
    id: 'data.openPage', method: 'POST', path: `${at}/:pageId/answers`, params: OfPage, body: z.strictObject({ keep: z.boolean().default(false) }), response: z.strictObject({ page: DataPage, card: DataAnswerCard.nullable(), no: DataNoAnswer.nullable() }), answerSeconds: 110, ...people,
  }),
  /** Instead of its own SQL, the page asks for a number of the company map. Its address, its title and its schedules stay. */
  'data.useNumber': defineRoute({
    id: 'data.useNumber', method: 'POST', path: `${at}/:pageId/number`, params: OfPage, body: DataPageNumberBody, response: z.strictObject({ page: DataPage, card: DataAnswerCard.nullable(), no: DataNoAnswer.nullable() }), answerSeconds: 110, ...people,
  }),
  /** This person has read what changed in the company map, up to this version. It is not said to them again. */
  'data.readChanges': defineRoute({ id: 'data.readChanges', method: 'PUT', path: `${at}/:pageId/changes-read`, params: OfPage, body: z.strictObject({ upTo: Timestamp }), response: Answer, ...people }),
  /** Where this person can have an answer sent to, beside the app and email. */
  'data.places': defineRoute({
    id: 'data.places', method: 'GET', path: '/api/v1/orgs/:orgId/data-places', params: Org,
    response: z.strictObject({
      email: z.boolean(), chats: z.array(z.strictObject({ id: Id, name: z.string().max(300) })).max(50), rooms: z.array(RoomOf.extend({ isPrivate: z.boolean() })).max(DATA_PAGE_LIMITS.rooms),
      /** There is a chat program, and this person has no account of it linked. */
      canLink: z.boolean(),
    }), ...people,
  }),
  'data.addSchedule': defineRoute({ id: 'data.addSchedule', method: 'POST', path: `${at}/:pageId/schedules`, params: OfPage, body: DataScheduleBody, response: Answer, status: 201, idempotency: 'supported', ...people }),
  'data.updateSchedule': defineRoute({ id: 'data.updateSchedule', method: 'PATCH', path: `${at}/:pageId/schedules/:scheduleId`, params: OfSchedule, body: DataSchedulePatch, response: Answer, ...people }),
  'data.deleteSchedule': defineRoute({ id: 'data.deleteSchedule', method: 'DELETE', path: `${at}/:pageId/schedules/:scheduleId`, params: OfSchedule, response: Answer, ...people }),
  /** Asks now and sends it to where it goes. The answer comes at once, and the page says when it was sent. */
  'data.sendNow': defineRoute({ id: 'data.sendNow', method: 'POST', path: `${at}/:pageId/schedules/:scheduleId/runs`, params: OfSchedule, response: Answer, status: 202, idempotency: 'supported', ...people }),
} as const
