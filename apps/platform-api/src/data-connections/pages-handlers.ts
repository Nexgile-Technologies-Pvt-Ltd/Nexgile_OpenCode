/** WIS-5 (#2367): the routes of kept answers and of what is asked by the clock (schemas: `@nexgile/platform-client` schemas/data-pages.ts). */
import type { OrgTx } from '@nexgile/db'
import { DATA_PAGE_LIMITS, type CompanyMapVersionMark, type DataAnswerCard, type DataAnswerLook, type DataNoAnswer, type DataPage, type DataPageEntry, type DataSchedule, type ROUTES } from '@nexgile/platform-client'
import { AuthzRefusal } from '../authz/authorize.ts'
import { memberAllows } from '../authz/policy.ts'
import { openSources } from '../company-map/access.ts'
import { acrossById, mayKnow } from '../company-map/across/asked.ts'
import { askKept, auditOf, goesBy, rulesOfKept, wasAsked, type WentBy, whyKeptNotForOthers } from '../company-map/kept/ask.ts'
import { changesSince } from '../company-map/kept/changes.ts'
import { numbersNamed, questionOfNumber } from '../company-map/kept/number.ts'
import { keptWith } from '../company-map/notes/meanings.ts'
import { marksAt, usedBy, usedVersions } from '../company-map/versions/store.ts'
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
export type PageRouteId = 'data.askAgain' | 'data.pages' | 'data.keepPage' | 'data.page' | 'data.updatePage' | 'data.deletePage' | 'data.openPage' | 'data.readChanges' | 'data.useNumber' | 'data.places' | 'data.addSchedule' | 'data.updateSchedule' | 'data.deleteSchedule' | 'data.sendNow'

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
  /** Null: they are asked with the names of the company map, over as many sources as they need. */
  connection: store.ConnectionRow | null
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

  /** With the sources of the map that they may ask, as it is for a model: a page is asked by a program in their name. */
  const seer = async (ctx: RequestContext, tx: OrgTx): Promise<pages.PageAsker> => {
    const who = viewer(ctx)
    return { ...who, map: env.mapIsOn(tx.orgId) ? await openSources(tx, { userId: who.userId, standing: ctx.org!.standing, isPerson: false }) : null }
  }

  /** Their own question, or one of a chat in a workspace that they are in; whoever looks after the databases sees all. */
  async function questionsOf(ctx: RequestContext, tx: OrgTx, { asked, checked }: { asked: string; checked: string | null }): Promise<Questions> {
    const who = viewer(ctx)
    const isIn = async (workspace: { id: string } | null): Promise<boolean> => workspace !== null && (await pages.seesWorkspace(tx, workspace.id, person(ctx)))
    const one = async (id: string): Promise<store.QuestionRow> => {
      const row = await store.questionById(tx, id)
      if (!row) throw notThere()
      const isTheirs = who.manages || row.person.id === who.userId || (await isIn(row.workspace))
      if (!isTheirs) throw notThere()
      return row
    }
    const open = new Set((env.mapIsOn(tx.orgId) ? await store.connectionsFor(tx, who) : []).map(({ id }) => id))
    /** Of somebody else only when they may ask all of its sources. */
    const overMap = async (id: string) => {
      const row = env.mapIsOn(tx.orgId) ? await acrossById(tx, id) : null
      return row && mayKnow(row, { userId: who.userId, manages: who.manages, open }) && (who.manages || row.person.id === who.userId || (await isIn(row.workspace))) ? row : null
    }
    const whole = await overMap(asked)
    if (whole) {
      const other = checked === null ? null : await overMap(checked)
      if (checked !== null && !other) throw notThere()
      return { connection: null, statement: whole.question, checkStatement: other?.question ?? null, at: whole.at }
    }
    const [first, second] = [await one(asked), checked === null ? null : await one(checked)]
    if (second && second.connectionId !== first.connectionId) throw invalid('body.checked', 'is a question to another database')
    return { connection: await connectionOf(ctx, tx, first.connectionId), statement: first.statement, checkStatement: second?.statement ?? null, at: first.at }
  }

  const pageRow = async (ctx: RequestContext, tx: OrgTx, id: string, o?: { lock: boolean }): Promise<pages.PageRow> => {
    const row = await pages.pageById(tx, id, await seer(ctx, tx), o)
    if (!row) throw notThere()
    return row
  }
  const mayChange = (ctx: RequestContext, { createdBy }: Pick<pages.PageRow, 'createdBy'>): boolean => { const who = viewer(ctx); return who.isPerson && (who.manages || createdBy.id === who.userId) }
  const mustChange = (ctx: RequestContext, row: pages.PageRow): void => { if (!mayChange(ctx, row)) throw new AuthzRefusal('data.manage', 'role', 'forbidden') }
  const entryView = (ctx: RequestContext, row: pages.PageEntryRow): DataPageEntry => ({
    id: row.id, title: row.title, connection: row.connection, ...(row.connection === null && { sources: row.sources }), opensWith: row.opensWith, keptAt: row.keptAt.toISOString(), createdBy: row.createdBy.id === null ? { id: null, name: null } : row.createdBy, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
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
      runs: (runs.get(row.id) ?? []).map((run) => ({ id: run.id, dueAt: run.dueAt.toISOString(), state: run.state, reason: run.reason, message: run.message, endedAt: run.endedAt?.toISOString() ?? null, nextTryAt: run.nextTryAt?.toISOString() ?? null, ...(run.awaySource !== null && { awaySource: run.awaySource }), ...withMap(run) })),
    }))
  }

  /** With its kept numbers, as long as what may be seen in the database is what it was then. */
  async function pageView(ctx: RequestContext, tx: OrgTx, id: string): Promise<DataPage> {
    const row = await pageRow(ctx, tx, id)
    const userId = person(ctx)
    const connection = row.connection && (await connectionOf(ctx, tx, row.connection.id))
    const rules = await rulesFor(ctx, tx, connection, row)
    const look = lookFor(row.look, { ...(connection && { rowRules: connection.rowRules }), rules, keptRules: row.keptRules })
    const { notes, stopped } = await notesNow(tx, env, { connectionId: row.connection?.id ?? row.sources.map(({ id: of }) => of), userId }, row.noteIds)
    const isIn = row.workspaceId !== null && (await pages.seesWorkspace(tx, row.workspaceId, userId))
    const madeWith = (await usedVersions(tx, 'answer', [id])).get(id)
    const mapVersion = madeWith && (await mapVersions(ctx, tx, [madeWith])).get(madeWith)
    return {
      ...entryView(ctx, row), statement: row.statement, checkStatement: row.checkStatement, look,
      kept: rules === row.keptRules ? { ...row.kept, statement: row.statement, check: { ...row.kept.check, statement: row.checkStatement }, look, notes } : null,
      workspaceId: isIn ? row.workspaceId : null, sessionId: isIn ? row.sessionId : null, mySchedules: await schedulesView(ctx, tx, id), othersSchedules: mayChange(ctx, row) ? row.others : 0,
      ...(mapVersion && { mapVersion }), ...(stopped && { stopped }), ...(await changesView(ctx, tx, row)), ...(await numbersView(ctx, tx, row)),
    }
  }
  /** USE-3: what the map has for a page that asks one database in its SQL. Nobody else can do anything with it. */
  async function numbersView(ctx: RequestContext, tx: OrgTx, row: pages.PageRow): Promise<Pick<DataPage, 'mapNumbers'>> {
    if (row.connection === null || !env.mapIsOn(tx.orgId) || !mayChange(ctx, row)) return {}
    const named = await numbersNamed(tx, viewerOf(ctx), row, now())
    return named.length === 0 ? {} : { mapNumbers: named }
  }
  /** USE-3: what the page goes by and means something else since it was made. */
  async function changesView(ctx: RequestContext, tx: OrgTx, { id, mapVersionAt }: pages.PageRow): Promise<Pick<DataPage, 'changes' | 'moreChanges'>> {
    if (mapVersionAt === null) return {}
    const { changes, more } = await changesSince(tx, { userId: person(ctx), standing: ctx.org!.standing, isPerson: true }, { entries: await usedBy(tx, 'answer', id), since: mapVersionAt.toISOString() })
    if (changes.length === 0) return {}
    const upTo = await pages.changesRead(tx, id, person(ctx))
    return { changes: changes.map((one) => ({ ...one, isRead: upTo !== null && Date.parse(one.version.at) <= upTo.getTime() })), ...(more > 0 && { moreChanges: more }) }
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
    const why = goesTo !== 'channel' ? null : page.connection ? await whyNotForOthers(tx, await connectionOf(ctx, tx, page.connection.id), statementsOf(page)) : await whyKeptNotForOthers(tx, page.keptAsked ?? {}, viewer(ctx))
    if (why !== null) throw invalid('body.goesTo', `cannot be a channel. ${why}`)
  }
  const daysOf = (when: { days: number[] } | { monthDay: number }): Pick<pages.ScheduleRow, 'days' | 'monthDay'> => ('days' in when ? { days: [...new Set(when.days)].sort((a, b) => a - b), monthDay: null } : { days: null, monthDay: when.monthDay })
  const mySchedule = async (ctx: RequestContext, tx: OrgTx, pageId: string, id: string): Promise<pages.ScheduleRow> => {
    const row = await pages.scheduleById(tx, id, { lock: true })
    // that somebody else has one is nobody's business
    if (!row || row.pageId !== pageId || row.personId !== person(ctx)) throw notThere()
    return row
  }

  /** Asks both questions of an answer with the rights of this person. `by`: what one over the map went by. */
  const askFor = async (ctx: RequestContext, orgId: string, { connection, statement, checkStatement, at }: Questions, of: { look: DataAnswerLook; noteIds: readonly string[]; title: string; isAgain?: boolean; kept?: pages.KeptCard | null }): Promise<{ card: DataAnswerCard; by: WentBy | null } | { no: DataNoAnswer }> => {
    const asking = { orgId, userId: person(ctx), manages: viewer(ctx).manages, isAgain: of.isAgain ?? now().getTime() - at.getTime() > SAID_HOLDS_MS }
    const question = { title: of.title, statement, checkStatement, look: of.look, noteIds: of.noteIds }
    if (connection === null) return askKept(env, { ...asking, kept: of.kept ?? null }, question, ctx.signal)
    const answered = await askForAnswer(env, { ...asking, ...question, connectionId: connection.id }, ctx.signal)
    return 'card' in answered ? { card: answered.card, by: null } : answered
  }
  /** The digest of what these show of their sources. Null: one of them would not be asked any more. */
  const rulesFor = (ctx: RequestContext, tx: OrgTx, connection: store.ConnectionRow | null, of: { statement: string; checkStatement: string | null; keptAsked: pages.KeptAsked | null }): Promise<string | null> => {
    const asker = { userId: person(ctx), manages: viewer(ctx).manages }
    return connection ? rulesOf(tx, connection, statementsOf(of), asker) : rulesOfKept(tx, env, of.keptAsked ?? {}, asker)
  }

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
        const found = await pages.pageOfPages(tx, { asker: await seer(ctx, tx), limit: query.limit + 1, isOfDatabase: query.of === 'database', ...(query.query ? { query: query.query } : {}), ...(query.connectionId ? { connectionId: query.connectionId } : {}), ...(after ? { before: after[0] } : {}) })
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
          // of one over the map it is known when its sources have been asked
          return { questions, rules: questions.connection && (await rulesFor(ctx, tx, questions.connection, { ...questions, keptAsked: null })) }
        })
        if ('page' in before) return { page: before.page!, no: null }
        const { questions } = before
        const answered = await askFor(ctx, orgId, questions, { look: body.look, noteIds: body.notes, title: body.title })
        if ('no' in answered) return { page: null, no: answered.no }
        const { card, by } = answered
        return inOrg(ctx, orgId, 'page_keep', async (tx) => {
          const rules = by ? await rulesFor(ctx, tx, null, { ...questions, keptAsked: by.asked }) : before.rules
          if (rules === null) return { page: null, no: CHANGED }
          await pages.lockPages(tx)
          if (!(await pages.keeperOf(tx, body.id))) {
            if ((await pages.countPages(tx)) >= DATA_PAGE_LIMITS.pages) throw tooMany()
            await pages.insertPage(tx, {
              id: body.id, connectionId: questions.connection?.id ?? null, ofMap: by, title: body.title, statement: questions.statement, look: card.look!, noteIds: body.notes, opensWith: body.opensWith, kept: pages.keptOf(card), keptRules: rules,
              // a number that people approved as it stands is not counted in a second way
              checkStatement: by && card.checked === null ? null : questions.checkStatement,
              workspaceId: body.workspaceId, sessionId: body.sessionId, createdBy: person(ctx), at: now(),
            })
            if (by) await goesBy(tx, body.id, by, by.versionAt, now())
            else if (env.mapIsOn(orgId)) await keptWith(tx, viewerOf(ctx), body.id, card.notes, now())
            const made = by ? { id: body.id, connection: null, sources: await store.namesOf(tx, by.sources) } : { id: body.id, connection: questions.connection, sources: [] }
            const [target, about] = auditOf(made)
            await noted(ctx, tx, 'data.page_kept', target, { ...about, page: body.id, opens_with: body.opensWith })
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
          const [target, about] = auditOf(row)
          await noted(ctx, tx, 'data.page_changed', target, { ...about, page: row.id, fields })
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
        const [target, about] = auditOf(row)
        await noted(ctx, tx, 'data.page_deleted', target, { ...about, page: row.id, schedules: row.mine + row.others })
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
          const of = found.connection && (await connectionOf(ctx, tx, found.connection.id))
          return { row: found, connection: of, rules: await rulesFor(ctx, tx, of, found) }
        })
        const answered = await askFor(ctx, orgId, { connection, statement: row.statement, checkStatement: row.checkStatement, at: row.keptAt }, { look: lookFor(row.look, { ...(connection && { rowRules: connection.rowRules }), rules, keptRules: row.keptRules }), noteIds: row.noteIds, title: row.title, isAgain: true, kept: rules !== null && rules === row.keptRules ? row.kept : null })
        return inOrg(ctx, orgId, 'page_opened', async (tx) => {
          if ('no' in answered) return { page: await pageView(ctx, tx, pageId), card: null, no: answered.no }
          const { card, by } = answered
          // somebody gave the page another question while this one was asked (USE-3)
          if ((await pageRow(ctx, tx, pageId, { lock: body.keep })).statement !== row.statement) return { page: await pageView(ctx, tx, pageId), card: null, no: ANOTHER_QUESTION }
          const rulesNow = by && body.keep ? await rulesFor(ctx, tx, null, { ...row, keptAsked: by.asked }) : rules
          const isKept = body.keep && rulesNow !== null
          // the map can say by now that the number comes out of other sources, and then the page is there for whoever may ask those
          if (by) await wasAsked(env, tx, row, by, { userId: person(ctx), isKept, at: now() })
          if (isKept) {
            mustChange(ctx, await pageRow(ctx, tx, pageId, { lock: true }))
            await pages.keepNumbers(tx, pageId, { kept: pages.keptOf(card), keptRules: rulesNow, asked: by?.asked ?? null, at: now() })
            const [target, about] = auditOf(row)
            await noted(ctx, tx, 'data.page_changed', target, { ...about, page: pageId, fields: ['numbers'] })
          }
          return { page: await pageView(ctx, tx, pageId), card, no: null }
        })
      },
    },
    'data.readChanges': {
      ...change, audit: { none: 'a person has read a sentence: nothing that anybody else sees changes' },
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'page_changes_read', async (tx) => {
        const row = await pageRow(ctx, tx, params.pageId)
        // what comes later is not read yet, whatever somebody sends
        if (row.mapVersionAt !== null) await pages.readChanges(tx, row.id, person(ctx), new Date(Math.min(Date.parse(body.upTo), now().getTime())), now())
        return answer(ctx, tx, row.id)
      }),
    },
    'data.useNumber': {
      authz, rateLimit: asks, audit: { none: 'every question is written there with what became of it (data.asked), and the change as data.page_changed' },
      async handle(ctx, { params, body }) {
        const { orgId, pageId } = params
        /** The page as whoever looked at it saw it, and still one of its own SQL. */
        const pageOfThen = async (tx: OrgTx, o?: { lock: boolean }) => {
          const row = await pageRow(ctx, tx, pageId, o)
          mustChange(ctx, row)
          if (row.version !== body.expectedVersion) throw conflict(row.version)
          if (row.connection === null) throw new ApiError('conflict', 'This page asks the company map already.')
          return row
        }
        const { title, question } = await inOrg(ctx, orgId, 'page_number', async (tx) => ({ title: (await pageOfThen(tx)).title, question: await questionOfNumber(tx, person(ctx), body, now()) }))
        const answered = await askFor(ctx, orgId, { connection: null, statement: question.statement, checkStatement: null, at: now() }, { look: question.look, noteIds: [], title, isAgain: true })
        return inOrg(ctx, orgId, 'page_number_used', async (tx) => {
          const no = (why: DataNoAnswer) => pageView(ctx, tx, pageId).then((page) => ({ page, card: null, no: why }))
          if ('no' in answered) return no(answered.no)
          const { card, by } = answered
          if (!body.keep) return { page: await pageView(ctx, tx, pageId), card, no: null }
          const row = await pageOfThen(tx, { lock: true })
          const keptRules = await rulesFor(ctx, tx, null, { statement: question.statement, checkStatement: null, keptAsked: by!.asked })
          if (keptRules === null) return no(CHANGED)
          await pages.asksTheMap(tx, pageId, { statement: question.statement, look: card.look!, kept: pages.keptOf(card), keptRules, ofMap: by!, at: now() })
          await goesBy(tx, pageId, by!, by!.versionAt, now())
          // where the page was until now
          const [target, about] = auditOf(row)
          await noted(ctx, tx, 'data.page_changed', target, { ...about, page: pageId, fields: ['number'], number: body.number })
          return { page: await pageView(ctx, tx, pageId), card, no: null }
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
        // whoever orders it sees on the page what has changed until now
        if (page.mapVersionAt !== null) await pages.toldOfMap(tx, body.id, now().toISOString())
        const [target, about] = auditOf(page)
        await noted(ctx, tx, 'data.schedule_added', target, { ...about, page: page.id, schedule: body.id, to: place.goesTo, place: place.roomId ?? place.programId })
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
        const [target, about] = auditOf(page)
        await noted(ctx, tx, 'data.schedule_changed', target, { ...about, page: page.id, schedule: row.id, fields, to: place.goesTo, place: place.roomId ?? place.programId })
        return answer(ctx, tx, page.id)
      }),
    },
    'data.deleteSchedule': {
      ...change,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'schedule_delete', async (tx) => {
        const page = await pageRow(ctx, tx, params.pageId)
        const row = await mySchedule(ctx, tx, page.id, params.scheduleId)
        await pages.deleteSchedule(tx, row.id)
        const [target, about] = auditOf(page)
        await noted(ctx, tx, 'data.schedule_deleted', target, { ...about, page: page.id, schedule: row.id })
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
const ANOTHER_QUESTION: DataNoAnswer = { why: 'changed', message: 'Somebody gave this page another question at this moment. Ask again.' }
const statementsOf = ({ statement, checkStatement }: { statement: string; checkStatement: string | null }): string[] => [statement, ...(checkStatement === null ? [] : [checkStatement])]
