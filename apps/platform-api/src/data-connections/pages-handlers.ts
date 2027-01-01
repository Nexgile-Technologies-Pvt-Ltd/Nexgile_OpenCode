/** WIS-5 (#2367): the routes of kept answers and of what is asked by the clock (schemas: `@nexgile/platform-client` schemas/data-pages.ts). */
import type { OrgTx } from '@nexgile/db'
import { DATA_PAGE_LIMITS, type CompanyMapVersionMark, type DataAnswerLook, type DataNoAnswer, type DataPage, type DataPageEntry, type DataSchedule, type ROUTES } from '@nexgile/platform-client'
import { AuthzRefusal } from '../authz/authorize.ts'
import { memberAllows } from '../authz/policy.ts'
import { openSources } from '../company-map/access.ts'
import { keptWith } from '../company-map/notes/meanings.ts'
import { marksAt, usedVersions } from '../company-map/versions/store.ts'
import { endUse } from '../company-map/versions/uses.ts'
import { viewerOf } from '../company-map/viewer.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { channelEnabled, preferencesFor } from '../notifications/preferences.ts'
import { askForAnswer, lookFor, notesNow } from './answers.ts'
import { rulesOf, whyNotForOthers } from './ask.ts'
import { askNow } from './clock.ts'
import type { DataEnv } from './env.ts'
import type { NoteKit } from './notes-handlers.ts'
import * as pages from './pages.ts'
import * as store from './store.ts'

type Routes = typeof ROUTES
export type PageRouteId = 'data.askAgain' | 'data.pages' | 'data.keepPage' | 'data.page' | 'data.updatePage' | 'data.deletePage' | 'data.openPage' | 'data.places' | 'data.addSchedule' | 'data.updateSchedule' | 'data.deleteSchedule' | 'data.sendNow'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** What was said about a number holds for the same question so long. After that a page that is kept asks as one that is opened again. */
const SAID_HOLDS_MS = 12 * 3600_000

const notThere = () => new ApiError('not_found')
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const full = (limit: string, max: number, message: string) => new ApiError('limit_reached', message, { details: { limit, max } })
const conflict = (currentVersion: number) => new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion } })
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)

/** The questions of an answer, from the record: whoever keeps it says which ones, and not what they ask. */
interface Questions {
  connection: store.ConnectionRow
  statement: string
  checkStatement: string | null
  at: Date
}

export function pageHandlers(env: DataEnv, { now, viewer, person, inOrg, connectionOf, noted, decodeCursor, encodeCursor }: NoteKit): { [Id in PageRouteId]: HandlerDef<Routes[Id]> } {
  const authz = { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  const read = { authz, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null } as const
  const change = { authz, rateLimit: { key: 'user', limit: 60, windowSeconds: 60 }, audit: { none: 'the handler writes the audit row in the transaction of the change' } } as const
  /** Each asks a warehouse of a customer twice. */
  const asks = { key: 'user', limit: 30, windowSeconds: 60 } as const

  /** Their own question, or one of a chat in a workspace that they are in; whoever looks after the databases sees all. */
  async function questionsOf(ctx: RequestContext, tx: OrgTx, { asked, checked }: { asked: string; checked: string | null }): Promise<Questions> {
    const who = viewer(ctx)
    const one = async (id: string): Promise<store.QuestionRow> => {
      const row = await store.questionById(tx, id)
      if (!row) throw notThere()
      const isTheirs = who.manages || row.person.id === who.userId || (row.workspace !== null && (await pages.seesWorkspace(tx, row.workspace.id, person(ctx))))
      if (!isTheirs) throw notThere()
      return row
    }
    const [first, second] = [await one(asked), checked === null ? null : await one(checked)]
    if (second && second.connectionId !== first.connectionId) throw invalid('body.checked', 'is a question to another database')
    return { connection: await connectionOf(ctx, tx, first.connectionId), statement: first.statement, checkStatement: second?.statement ?? null, at: first.at }
  }

  const pageRow = async (ctx: RequestContext, tx: OrgTx, id: string, o?: { lock: boolean }): Promise<pages.PageRow> => {
    const row = await pages.pageById(tx, id, viewer(ctx), o)
    if (!row) throw notThere()
    return row
  }
  const mayChange = (ctx: RequestContext, { createdBy }: Pick<pages.PageRow, 'createdBy'>): boolean => { const who = viewer(ctx); return who.isPerson && (who.manages || createdBy.id === who.userId) }
  const mustChange = (ctx: RequestContext, row: pages.PageRow): void => { if (!mayChange(ctx, row)) throw new AuthzRefusal('data.manage', 'role', 'forbidden') }
  const entryView = (ctx: RequestContext, row: pages.PageEntryRow): DataPageEntry => ({
    id: row.id, title: row.title, connection: row.connection, opensWith: row.opensWith, keptAt: row.keptAt.toISOString(), createdBy: row.createdBy.id === null ? { id: null, name: null } : row.createdBy, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    version: row.version, schedules: row.mine, may: { change: mayChange(ctx, row) },
  })

  /** What each of these moments was a version of, for this person. Nothing while the company map is switched off. */
  const mapVersions = async (ctx: RequestContext, tx: OrgTx, moments: readonly string[]) =>
    moments.length === 0 || !env.mapIsOn(tx.orgId) ? new Map<string, CompanyMapVersionMark>() : marksAt(tx, await openSources(tx, { userId: person(ctx), standing: ctx.org!.standing }), moments)

  async function schedulesView(ctx: RequestContext, tx: OrgTx, pageId: string): Promise<DataSchedule[]> {
    const rows = await pages.schedulesOf(tx, pageId, person(ctx))
    const [goesTo, runs] = [await pages.goesToOf(tx, rows), await pages.runsOf(tx, rows.map(({ id }) => id), DATA_PAGE_LIMITS.runs)]
    const versions = await mapVersions(ctx, tx, [...runs.values()].flat().flatMap(({ mapVersionAt }) => mapVersionAt?.toISOString() ?? []))
    const withMap = ({ mapVersionAt }: pages.RunRow) => { const mapVersion = mapVersionAt && versions.get(mapVersionAt.toISOString()); return mapVersion ? { mapVersion } : {} }
    return rows.map((row) => ({
      id: row.id, when: pages.whenOf(row), time: pages.timeOf(row.minute), timeZone: row.timeZone, goesTo: goesTo.get(row.id)!, whenAway: row.whenAway, paused: row.paused, nextAt: row.nextAt?.toISOString() ?? null, version: row.version, createdAt: row.createdAt.toISOString(),
      runs: (runs.get(row.id) ?? []).map((run) => ({ id: run.id, dueAt: run.dueAt.toISOString(), state: run.state, reason: run.reason, message: run.message, endedAt: run.endedAt?.toISOString() ?? null, nextTryAt: run.nextTryAt?.toISOString() ?? null, ...withMap(run) })),
    }))
  }

  /** With its kept numbers, as long as what may be seen in the database is what it was then. */
  async function pageView(ctx: RequestContext, tx: OrgTx, id: string): Promise<DataPage> {
    const row = await pageRow(ctx, tx, id)
    const userId = person(ctx)
    const connection = await connectionOf(ctx, tx, row.connection.id)
    const rules = await rulesOf(tx, connection, statementsOf(row), { userId, manages: viewer(ctx).manages })
    const look = lookFor(row.look, { ...connection, rules, keptRules: row.keptRules })
    const { notes, stopped } = await notesNow(tx, env, { connectionId: row.connection.id, userId }, row.noteIds)
    const isIn = row.workspaceId !== null && (await pages.seesWorkspace(tx, row.workspaceId, userId))
    const madeWith = (await usedVersions(tx, 'answer', [id])).get(id)
    const mapVersion = madeWith && (await mapVersions(ctx, tx, [madeWith])).get(madeWith)
    return {
      ...entryView(ctx, row), statement: row.statement, checkStatement: row.checkStatement, look,
      kept: rules === row.keptRules ? { ...row.kept, statement: row.statement, check: { ...row.kept.check, statement: row.checkStatement }, look, notes } : null,
      workspaceId: isIn ? row.workspaceId : null, sessionId: isIn ? row.sessionId : null, mySchedules: await schedulesView(ctx, tx, id), othersSchedules: mayChange(ctx, row) ? row.others : 0,
      ...(mapVersion && { mapVersion }), ...(stopped && { stopped }),
    }
  }
  const answer = async (ctx: RequestContext, tx: OrgTx, id: string) => ({ page: await pageView(ctx, tx, id) })

  /** Null in a channel or a chat that is not there for this person. */
  async function placeOf(ctx: RequestContext, tx: OrgTx, goesTo: { to: 'me' } | { to: 'chat'; programId: string } | { to: 'channel'; roomId: string }): Promise<Pick<pages.ScheduleRow, 'goesTo' | 'programId' | 'roomId'>> {
    if (goesTo.to === 'me') return { goesTo: 'me', programId: null, roomId: null }
    if (goesTo.to === 'chat') {
      const { chats } = env.chatsOn(tx.orgId) ? await pages.chatsOf(tx, person(ctx)) : { chats: [] }
      if (!chats.some(({ programId }) => programId === goesTo.programId)) throw invalid('body.goesTo.programId', 'is no chat program that your account is linked to')
      return { goesTo: 'chat', programId: goesTo.programId, roomId: null }
    }
    const [room] = env.chatsOn(tx.orgId) ? await pages.roomsFor(tx, { seesPrivate: memberAllows(ctx.org!.standing, 'knowledge.connect'), id: goesTo.roomId, limit: 1 }) : []
    if (!room) throw invalid('body.goesTo.roomId', 'is no channel that an answer can be sent to')
    return { goesTo: 'channel', programId: null, roomId: room.id }
  }
  /** ACR-5: a channel is nobody in particular, so it gets no answer that depends on a person. */
  const mayGoTo = async (ctx: RequestContext, tx: OrgTx, page: pages.PageRow, { goesTo }: Pick<pages.ScheduleRow, 'goesTo'>): Promise<void> => {
    const why = goesTo === 'channel' ? await whyNotForOthers(tx, await connectionOf(ctx, tx, page.connection.id), statementsOf(page)) : null
    if (why !== null) throw invalid('body.goesTo', `cannot be a channel. ${why}`)
  }
  const daysOf = (when: { days: number[] } | { monthDay: number }): Pick<pages.ScheduleRow, 'days' | 'monthDay'> => ('days' in when ? { days: [...new Set(when.days)].sort((a, b) => a - b), monthDay: null } : { days: null, monthDay: when.monthDay })
  const mySchedule = async (ctx: RequestContext, tx: OrgTx, pageId: string, id: string): Promise<pages.ScheduleRow> => {
    const row = await pages.scheduleById(tx, id, { lock: true })
    // that somebody else has one is nobody's business
    if (!row || row.pageId !== pageId || row.personId !== person(ctx)) throw notThere()
    return row
  }

  /** Asks both questions of an answer with the rights of this person. */
  const askFor = (ctx: RequestContext, orgId: string, { connection, statement, checkStatement, at }: Questions, of: { look: DataAnswerLook; noteIds: readonly string[]; title: string; isAgain?: boolean }) =>
    askForAnswer(env, { orgId, connectionId: connection.id, userId: person(ctx), manages: viewer(ctx).manages, title: of.title, statement, checkStatement, look: of.look, noteIds: of.noteIds, isAgain: of.isAgain ?? now().getTime() - at.getTime() > SAID_HOLDS_MS }, ctx.signal)

  return {
    'data.askAgain': {
      authz, rateLimit: asks, audit: { none: 'every question is written there with what became of it (data.asked)' },
      async handle(ctx, { params, body }) {
        const questions = await inOrg(ctx, params.orgId, 'ask_again', (tx) => questionsOf(ctx, tx, body))
        const answered = await askFor(ctx, params.orgId, questions, { look: body.look, noteIds: body.notes, title: body.look.question })
        return 'card' in answered ? { card: answered.card, no: null } : { card: null, no: answered.no }
      },
    },
    'data.pages': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'pages', async (tx) => {
        const after = decodeCursor(query.cursor, (id) => UUID.test(id))
        const found = await pages.pageOfPages(tx, { asker: viewer(ctx), limit: query.limit + 1, ...(query.query ? { query: query.query } : {}), ...(query.connectionId ? { connectionId: query.connectionId } : {}), ...(after ? { before: after[0] } : {}) })
        const rows = found.slice(0, query.limit)
        return { items: rows.map((row) => entryView(ctx, row)), nextCursor: found.length > query.limit ? encodeCursor([rows.at(-1)!.id, '']) : null }
      }),
    },
    'data.keepPage': {
      ...change, rateLimit: asks,
      async handle(ctx, { params, body }) {
        const { orgId } = params
        const before = await inOrg(ctx, orgId, 'page_before', async (tx) => {
          const keeper = await pages.keeperOf(tx, body.id)
          // the same one once more, after a line that broke
          if (keeper) return keeper.createdBy === person(ctx) ? { page: await pageView(ctx, tx, body.id) } : (() => { throw new ApiError('conflict', 'Another page has this id.') })()
          if (body.workspaceId !== null && !(await pages.seesWorkspace(tx, body.workspaceId, person(ctx)))) throw invalid('body.workspaceId', 'is no workspace that you are in')
          const questions = await questionsOf(ctx, tx, body)
          if ((await pages.countPages(tx)) >= DATA_PAGE_LIMITS.pages) throw tooMany()
          return { questions, rules: await rulesOf(tx, questions.connection, statementsOf(questions), { userId: person(ctx), manages: viewer(ctx).manages }) }
        })
        if ('page' in before) return { page: before.page!, no: null }
        const { questions, rules } = before
        const answered = await askFor(ctx, orgId, questions, { look: body.look, noteIds: body.notes, title: body.title })
        if ('no' in answered) return { page: null, no: answered.no }
        if (rules === null) return { page: null, no: CHANGED }
        return inOrg(ctx, orgId, 'page_keep', async (tx) => {
          await pages.lockPages(tx)
          if (!(await pages.keeperOf(tx, body.id))) {
            if ((await pages.countPages(tx)) >= DATA_PAGE_LIMITS.pages) throw tooMany()
            await pages.insertPage(tx, {
              id: body.id, connectionId: questions.connection.id, title: body.title, statement: questions.statement, checkStatement: questions.checkStatement, look: answered.card.look!, noteIds: body.notes, opensWith: body.opensWith, kept: pages.keptOf(answered.card), keptRules: rules,
              workspaceId: body.workspaceId, sessionId: body.sessionId, createdBy: person(ctx), at: now(),
            })
            if (env.mapIsOn(orgId)) await keptWith(tx, viewerOf(ctx), body.id, answered.card.notes, now())
            await noted(ctx, tx, 'data.page_kept', questions.connection.id, { connection: questions.connection.name, page: body.id, opens_with: body.opensWith })
          }
          return { page: await pageView(ctx, tx, body.id), no: null }
        })
      },
    },
    'data.page': { ...read, handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'page', (tx) => answer(ctx, tx, params.pageId)) },
    'data.updatePage': {
      ...change,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'page_update', async (tx) => {
        const row = await pageRow(ctx, tx, params.pageId, { lock: true })
        mustChange(ctx, row)
        if (row.version !== body.expectedVersion) throw conflict(row.version)
        const next = { title: body.title ?? row.title, opensWith: body.opensWith ?? row.opensWith }
        const fields = [...(next.title === row.title ? [] : ['title' as const]), ...(next.opensWith === row.opensWith ? [] : ['opens_with' as const])]
        if (fields.length > 0) {
          await pages.updatePage(tx, row.id, { ...next, at: now() })
          await noted(ctx, tx, 'data.page_changed', row.connection.id, { connection: row.connection.name, page: row.id, fields })
        }
        return answer(ctx, tx, row.id)
      }),
    },
    'data.deletePage': {
      ...change,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'page_delete', async (tx) => {
        const row = await pageRow(ctx, tx, params.pageId, { lock: true })
        mustChange(ctx, row)
        await pages.deletePage(tx, row.id)
        await endUse(tx, 'answer', row.id)
        await noted(ctx, tx, 'data.page_deleted', row.connection.id, { connection: row.connection.name, page: row.id, schedules: row.mine + row.others })
        return { ok: true as const }
      }),
    },
    'data.openPage': {
      authz, rateLimit: asks, audit: { none: 'every question is written there with what became of it (data.asked), and kept numbers as data.page_changed' },
      async handle(ctx, { params, body }) {
        const { orgId, pageId } = params
        const { row, connection, rules } = await inOrg(ctx, orgId, 'page_open', async (tx) => {
          const found = await pageRow(ctx, tx, pageId)
          if (body.keep) mustChange(ctx, found)
          const of = await connectionOf(ctx, tx, found.connection.id)
          return { row: found, connection: of, rules: await rulesOf(tx, of, statementsOf(found), { userId: person(ctx), manages: viewer(ctx).manages }) }
        })
        const answered = await askFor(ctx, orgId, { connection, statement: row.statement, checkStatement: row.checkStatement, at: row.keptAt }, { look: lookFor(row.look, { ...connection, rules, keptRules: row.keptRules }), noteIds: row.noteIds, title: row.title, isAgain: true })
        return inOrg(ctx, orgId, 'page_opened', async (tx) => {
          if ('no' in answered) return { page: await pageView(ctx, tx, pageId), card: null, no: answered.no }
          if (body.keep && rules !== null) {
            mustChange(ctx, await pageRow(ctx, tx, pageId, { lock: true }))
            await pages.keepNumbers(tx, pageId, { kept: pages.keptOf(answered.card), keptRules: rules, at: now() })
            await noted(ctx, tx, 'data.page_changed', connection.id, { connection: connection.name, page: pageId, fields: ['numbers'] })
          }
          return { page: await pageView(ctx, tx, pageId), card: answered.card, no: null }
        })
      },
    },
    'data.places': {
      ...read,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'places', async (tx) => {
        const email = channelEnabled('data.answer', 'email', tx.orgId, await preferencesFor(tx, [person(ctx)], 'data.answer'))
        if (!env.chatsOn(params.orgId)) return { email, chats: [], rooms: [], canLink: false }
        const { chats, canLink } = await pages.chatsOf(tx, person(ctx))
        const rooms = await pages.roomsFor(tx, { seesPrivate: memberAllows(ctx.org!.standing, 'knowledge.connect'), limit: DATA_PAGE_LIMITS.rooms })
        return { email, chats: chats.map(({ programId, name }) => ({ id: programId, name })), rooms: rooms.map(({ id, name, program, isPrivate }) => ({ id, name, program, isPrivate })), canLink }
      }),
    },
    'data.addSchedule': {
      ...change,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'schedule_add', async (tx) => {
        const page = await pageRow(ctx, tx, params.pageId)
        const personId = person(ctx)
        const { ofPage, ofPerson } = await pages.countSchedules(tx, page.id, personId)
        const before = await pages.scheduleById(tx, body.id)
        if (before) return before.pageId === page.id && before.personId === personId ? answer(ctx, tx, page.id) : (() => { throw new ApiError('conflict', 'Another schedule has this id.') })()
        if (ofPage >= DATA_PAGE_LIMITS.schedules) throw full('data_schedules', DATA_PAGE_LIMITS.schedules, `One person can have at most ${DATA_PAGE_LIMITS.schedules} schedules for a page. Change or delete one of them.`)
        if (ofPerson >= DATA_PAGE_LIMITS.schedulesOfPerson) throw full('data_schedules_of_person', DATA_PAGE_LIMITS.schedulesOfPerson, `One person can have at most ${DATA_PAGE_LIMITS.schedulesOfPerson} schedules. Delete one that you do not need.`)
        const times = { ...daysOf(body.when), minute: pages.minuteOf(body.time), timeZone: body.timeZone }
        const place = await placeOf(ctx, tx, body.goesTo)
        await mayGoTo(ctx, tx, page, place)
        await pages.insertSchedule(tx, { id: body.id, pageId: page.id, personId, ...times, ...place, whenAway: body.whenAway, nextAt: pages.nextTime(times, now()) }, now())
        await noted(ctx, tx, 'data.schedule_added', page.connection.id, { connection: page.connection.name, page: page.id, schedule: body.id, to: place.goesTo, place: place.roomId ?? place.programId })
        return answer(ctx, tx, page.id)
      }),
    },
    'data.updateSchedule': {
      ...change,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'schedule_update', async (tx) => {
        const page = await pageRow(ctx, tx, params.pageId)
        const row = await mySchedule(ctx, tx, page.id, params.scheduleId)
        if (row.version !== body.expectedVersion) throw conflict(row.version)
        const times = { ...(body.when ? daysOf(body.when) : { days: row.days, monthDay: row.monthDay }), minute: body.time === undefined ? row.minute : pages.minuteOf(body.time), timeZone: body.timeZone ?? row.timeZone }
        const place = body.goesTo ? await placeOf(ctx, tx, body.goesTo) : { goesTo: row.goesTo, programId: row.programId, roomId: row.roomId }
        const whenAway = body.whenAway ?? row.whenAway
        const isPaused = body.isPaused ?? row.paused !== null
        if (body.goesTo || (row.paused !== null && !isPaused)) await mayGoTo(ctx, tx, page, place)
        const isMoved = !isSame([times.days, times.monthDay, times.minute, times.timeZone], [row.days, row.monthDay, row.minute, row.timeZone])
        const fields = [
          ...(isMoved ? ['time' as const] : []), ...(isSame([place.goesTo, place.programId, place.roomId], [row.goesTo, row.programId, row.roomId]) ? [] : ['to' as const]), ...(whenAway === row.whenAway ? [] : ['when_away' as const]), ...(isPaused === (row.paused !== null) ? [] : ['paused' as const]),
        ]
        if (fields.length === 0) return answer(ctx, tx, page.id)
        // one that goes on again needs a place that is there
        if (!isPaused && row.paused === 'no_place' && !body.goesTo) throw invalid('body.goesTo', 'is needed, because the place of before is not there any more')
        const paused = isPaused ? (row.paused ?? 'person') : null
        await pages.updateSchedule(tx, { id: row.id, ...times, ...place, whenAway, paused, nextAt: paused ? null : isMoved || row.nextAt === null ? pages.nextTime(times, now()) : row.nextAt }, now())
        if (paused && row.paused === null) await pages.leaveOutWaiting(tx, row.id, now())
        await noted(ctx, tx, 'data.schedule_changed', page.connection.id, { connection: page.connection.name, page: page.id, schedule: row.id, fields, to: place.goesTo, place: place.roomId ?? place.programId })
        return answer(ctx, tx, page.id)
      }),
    },
    'data.deleteSchedule': {
      ...change,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'schedule_delete', async (tx) => {
        const page = await pageRow(ctx, tx, params.pageId)
        const row = await mySchedule(ctx, tx, page.id, params.scheduleId)
        await pages.deleteSchedule(tx, row.id)
        await noted(ctx, tx, 'data.schedule_deleted', page.connection.id, { connection: page.connection.name, page: page.id, schedule: row.id })
        return answer(ctx, tx, page.id)
      }),
    },
    'data.sendNow': {
      ...change, rateLimit: { key: 'user', limit: 10, windowSeconds: 60 }, audit: { none: 'what is asked and what is sent are written there (data.asked, data.answer_sent)' },
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'schedule_now', async (tx) => {
        const page = await pageRow(ctx, tx, params.pageId)
        const row = await mySchedule(ctx, tx, page.id, params.scheduleId)
        await askNow(env, tx, row.id)
        return answer(ctx, tx, page.id)
      }),
    },
  }
}

const tooMany = () => full('data_pages', DATA_PAGE_LIMITS.pages, `An organisation can keep at most ${DATA_PAGE_LIMITS.pages} pages. Delete one that nobody needs.`)
const CHANGED: DataNoAnswer = { why: 'closed', message: 'What may be seen in this database was changed at this moment. Try again.' }
const statementsOf = ({ statement, checkStatement }: { statement: string; checkStatement: string | null }): string[] => [statement, ...(checkStatement === null ? [] : [checkStatement])]
