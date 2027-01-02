/**
 * The routes of the databases that a chat can ask (schemas: `@nexgile/platform-client` schemas/data-connections.ts; docs/cloud/data-connections.md).
 * Whoever has `data.manage` connects them and says what may be seen, by whom and how much. Whoever has `data.ask` sees and asks those that are open for
 * them; any other one answers 404, as one that is not there.
 */
import type { OrgTx } from '@nexgile/db'
import { DATA_DEFAULTS, DATA_LIMITS, type DataBudget, type DataCalls, type DataConnection, type DataHidden, type DataRowRules, type DataTableName, isDataApp, ownAccountBy, type ROUTES } from '@nexgile/platform-client'
import type { AuditAction } from '../audit/catalogue.ts'
import type { AuditEventInput } from '../audit/sink.ts'
import { AuthzRefusal, isServiceToken, memberIdOf } from '../authz/authorize.ts'
import { standingIn } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import { actingPerson, actsAsPerson } from '../http/acting.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { isMoment } from '../http/moments.ts'
import { takeInCowork } from '../company-map/sources/changes.ts'
import { type SourcesEnv, sourcesEnv } from '../company-map/sources/env.ts'
import { nameWay } from '../company-map/sources/store.ts'
import { cut } from '../modules/identity/store.ts'
import { packEncrypted } from '../notifications/email-data.ts'
import { ask, estimate } from './ask.ts'
import { chooseAgain } from './catalogue.ts'
import { costsOf } from './costs.ts'
import { beginCheck, isUnsaid } from './check.ts'
import { type DataEnv, dataEnv, isThere, MAP_FLAG, SECRET_LABEL } from './env.ts'
import { dropOwnAccounts } from './own-accounts.ts'
import { accountOf, clockOf, goesToTheSame, type Place, placeBehind, placeFrom, secretFrom } from './place.ts'
import { noteHandlers, type NoteKit } from './notes-handlers.ts'
import { pageHandlers } from './pages-handlers.ts'
import { checkedRowRules, rowRulesText } from './rows-choice.ts'
import { rowHandlers } from './rows-handlers.ts'
import { isAskedState } from './seen.ts'
import * as store from './store.ts'
import { beforeThese, connectionViews, entryView, questionView, tableView, type Viewer } from './views.ts'

type Routes = typeof ROUTES
/** But those of a question over several sources: they have a place of their own (company-map/across/handlers.ts). */
type DataRouteId = Exclude<Extract<keyof Routes, `data.${string}`>, `data.across.${string}`>

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each goes to a warehouse of a customer. */
const ASKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const CHECKS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const IN_HANDLER = { none: 'the handler writes the audit row in the transaction of the change' } as const

const notThere = () => new ApiError('not_found')
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const conflict = (reason: string, more: object = {}, message?: string) => new ApiError('conflict', message, { details: { reason, ...more } })

const encodeCursor = (parts: readonly string[]): string => Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url')
function decodeCursor(cursor: string | undefined, isRight: (first: string, second: string) => boolean): [string, string] | undefined {
  if (cursor === undefined) return undefined
  try {
    const [first, second] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof first === 'string' && typeof second === 'string' && isRight(first, second)) return [first, second]
  } catch {
    // said below
  }
  throw invalid('query.cursor', 'is not a cursor of this list')
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const questionCursor = (cursor: string | undefined) => {
  const found = decodeCursor(cursor, (at, id) => isMoment(at) && UUID.test(id))
  return found && { at: new Date(found[0]), id: found[1] }
}

/** Each once, whatever was sent. */
const once = <T>(list: readonly T[]): T[] => [...new Map(list.map((one) => [JSON.stringify(one), one])).values()]
const ruleOf = ({ schema, table, column, shown }: DataHidden): DataHidden => ({ schema, table, column, shown })
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)

export function dataHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps), sources: SourcesEnv = sourcesEnv(deps)): { [Id in DataRouteId]: HandlerDef<Routes[Id]> } {
  const now = () => new Date(deps.now())
  const mayBePlain = env.rules.allowPrivate.length > 0

  const viewer = (ctx: RequestContext): Viewer => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    const isPerson = !isServiceToken(ctx.principal)
    return { userId: isPerson ? memberIdOf(ctx.principal) : null, manages: ctx.org !== undefined && memberAllows(ctx.org.standing, 'data.manage'), isPerson: ctx.principal.kind === 'user' }
  }
  const person = actingPerson
  const inOrg = <T>(ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const { userId } = viewer(ctx)
    return deps.db.withOrg(orgId, run, { name: `data.${name}`, ...(userId ? { userId } : {}) })
  }
  const connectionOf = async (ctx: RequestContext, tx: OrgTx, id: string): Promise<store.ConnectionRow> => {
    const row = await store.connectionFor(tx, id, viewer(ctx))
    if (!row || !isThere(env, tx.orgId, row)) throw notThere()
    return row
  }
  const answer = async (ctx: RequestContext, tx: OrgTx, id: string): Promise<{ connection: DataConnection }> => ({ connection: (await connectionViews(tx, [await connectionOf(ctx, tx, id)], viewer(ctx), now(), env.mapIsOn(tx.orgId)))[0]! })
  const noted = <A extends AuditAction>(ctx: RequestContext, tx: OrgTx, action: A, id: string, details: AuditEventInput<A>['details']): Promise<void> =>
    deps.auditSink.record({ action, orgId: tx.orgId, actor: { type: 'user', id: person(ctx) }, target: { type: 'data_connection', id }, outcome: 'success', details, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId } as AuditEventInput<A>, tx)
  const read = { authz: { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const manage = { authz: { action: 'data.manage', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: WRITES, audit: IN_HANDLER } as const

  const sealed = async (tx: OrgTx, id: string, text: string): Promise<Uint8Array> => packEncrypted(await env.encryptForOrg(tx, { label: SECRET_LABEL, id }, text))
  const nameIsFree = async (tx: OrgTx, name: string, id: string | null): Promise<void> => {
    if (await store.nameIsTaken(tx, name, id)) throw conflict('name_taken', {}, `There is a connection "${name}" already.`)
  }
  /** Two at the same moment take the same name, and the index of the names lets one of them in. */
  const namesOnce = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      if (error instanceof Error && /data_connections_name_idx/.test(`${error.message} ${(error as { constraint?: string }).constraint ?? ''}`)) throw conflict('name_taken', {}, `There is a connection "${name}" already.`)
      throw error
    }
  }

  const kit: NoteKit = { now, mapIsOn: env.mapIsOn, viewer, person, inOrg, connectionOf, noted, decodeCursor, encodeCursor }

  return {
    ...noteHandlers(kit),
    ...pageHandlers(env, kit),
    ...rowHandlers(env, kit),
    'data.list': {
      ...read,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'list', async (tx) => {
        const who = viewer(ctx)
        return { items: await connectionViews(tx, (await store.connectionsFor(tx, who)).filter((row) => isThere(env, tx.orgId, row)), who, now(), env.mapIsOn(tx.orgId)), may: { manage: who.manages && actsAsPerson(ctx) }, mayBePlain: mayBePlain && who.manages }
      }),
    },
    'data.create': {
      ...manage,
      async handle(ctx, { params, body }) {
        const id = Bun.randomUUIDv7()
        return namesOnce(body.name, () => inOrg(ctx, params.orgId, 'create', async (tx) => {
          await tx.named('data.create_lock')`select pg_advisory_xact_lock(hashtextextended(${`data-connections:${tx.orgId}`}, 0))`
          if ((await store.countConnections(tx)) >= DATA_LIMITS.connections) throw new ApiError('limit_reached', `An organisation can connect at most ${DATA_LIMITS.connections} databases. Delete one that nobody needs.`, { details: { limit: 'data_connections', max: DATA_LIMITS.connections } })
          if (!isThere(env, tx.orgId, body)) throw new ApiError('feature_disabled', undefined, { details: { flag: MAP_FLAG } })
          await nameIsFree(tx, body.name, null)
          const { place, relay, secret = null } = await placeOf(ctx, tx, body, body.secret)
          await store.insertConnection(tx, {
            id, name: body.name, about: body.about, ...place, account: secret === null ? null : accountOf(place, secret), secret: secret === null ? null : await sealed(tx, id, secret), relay, limits: { ...DATA_DEFAULTS, asksWithoutEstimate: false }, createdBy: person(ctx), at: now(),
          })
          await beginCheck(env, tx, id)
          await noted(ctx, tx, 'data.connection_created', id, { connection: body.name, system: place.system, way: place.way, relay: relay !== null })
          // CMP-3: it stands in the list of sources at once, or as something that seems to be there already
          if (sources.isOn(tx.orgId)) await takeInCowork(sources, tx, { id: person(ctx), audit: { ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId } })
          return answer(ctx, tx, id)
        }))
      },
    },
    'data.get': { ...read, handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'get', (tx) => answer(ctx, tx, params.connectionId)) },
    'data.update': {
      ...manage,
      async handle(ctx, { params, body }) {
        const { connectionId: id } = params
        const changed = await namesOnce(body.name ?? '', () => inOrg(ctx, params.orgId, 'update', async (tx) => {
          await store.lockConnection(tx, id)
          const row = await connectionOf(ctx, tx, id)
          if (row.version !== body.expectedVersion) throw conflict('version_conflict', { currentVersion: row.version })
          const place = body.place ? await newPlace(ctx, tx, row, body.place) : null
          const people = body.audience?.of === 'people' ? await peopleWhoMay(tx, body.audience.people) : null
          const before = people && row.audience === 'people' ? ((await store.peopleOf(tx, [id])).get(id) ?? []).map((one) => one.id).sort() : []
          const next = {
            name: body.name ?? row.name, about: body.about ?? row.about,
            seen: body.seen ? { schemas: once(body.seen.schemas), tables: once(body.seen.tables.map(({ schema, name }): DataTableName => ({ schema, name }))) } : row.seen,
            hidden: body.hidden ? once(body.hidden.map(ruleOf)) : row.hidden, trustedViews: body.trustedViews ? once(body.trustedViews.map(({ schema, name, mark }) => ({ schema, name, mark }))) : row.trustedViews,
            rowRules: body.rows ? await newRowRules(tx, row, body.rows, place) : row.rowRules, limits: body.limits ?? row.limits, calls: body.calls ? newCalls(row, body.calls) : row.calls, budget: body.budget ? newBudget(tx, row, body.budget) : row.budget, price: body.price ?? row.price, audience: body.audience?.of ?? row.audience, isPaused: body.isPaused ?? row.isPaused,
          }
          if (next.name.toLowerCase() !== row.name.toLowerCase()) await nameIsFree(tx, next.name, id)
          const confirms = body.confirmsReading === true && saysReading(row, place)
          const fields = [
            ...(next.name === row.name ? [] : ['name' as const]), ...(next.about === row.about ? [] : ['about' as const]), ...(place?.isMoved || place?.isOtherClock ? ['place' as const] : []), ...(place?.isNewSecret ? ['secret' as const] : []),
            ...(isSame(seenOf(next.seen), seenOf(row.seen)) ? [] : ['seen' as const]), ...(isSame(next.hidden.map(ruleOf), row.hidden.map(ruleOf)) ? [] : ['hidden' as const]), ...(isSame(markedOf(next.trustedViews), markedOf(row.trustedViews)) ? [] : ['views' as const]),
            ...(isSame(limitsOf(next.limits), limitsOf(row.limits)) ? [] : ['limits' as const]), ...(next.calls?.question === row.calls?.question && next.calls?.day === row.calls?.day ? [] : ['calls' as const]), ...(isSame(budgetOf(next.budget), budgetOf(row.budget)) ? [] : ['budget' as const]), ...(confirms ? ['only_reads' as const] : []), ...(next.price.perHour === row.price.perHour && next.price.perTerabyte === row.price.perTerabyte ? [] : ['price' as const]),
            ...(next.audience === row.audience && (people === null || isSame([...people].sort(), before)) ? [] : ['people' as const]), ...(next.isPaused === row.isPaused ? [] : ['paused' as const]),
            ...(rowRulesText(next.rowRules) === rowRulesText(row.rowRules) ? [] : ['rows' as const]),
          ]
          if (place?.isMoved && next.rowRules.by === 'own_account' && (place.signsIn || ownAccountBy(row.system, place.way) === null)) throw invalid('body.place.way', 'has no account for a person, and each person asks this database with their own. Choose first who sees which rows')
          if (fields.length === 0) return false
          await store.updateConnection(tx, id, { ...next, confirmedBy: confirms ? person(ctx) : null, place: place && (place.isMoved || place.isNewSecret) ? place : null, clock: place?.isOtherClock ? place.settings : null, at: now() })
          if (fields.includes('people')) await store.putPeople(tx, id, people ?? [])
          if (fields.some((field) => field === 'seen' || field === 'hidden' || field === 'views' || field === 'rows')) await chooseAgain(tx, id, next)
          // what somebody entered for one place goes to no other one
          if (place?.isMoved || (row.rowRules.by === 'own_account' && next.rowRules.by !== 'own_account')) await dropOwnAccounts(tx, id)
          if (place?.isMoved || place?.isNewSecret || confirms || (row.isPaused && !next.isPaused)) await beginCheck(env, tx, id)
          await noted(ctx, tx, 'data.connection_updated', id, { connection: next.name, fields, ...(fields.includes('rows') ? { rows_by: next.rowRules.by } : {}) })
          return true
        }))
        if (changed) env.sessions.forget(params.orgId, id)
        return inOrg(ctx, params.orgId, 'updated', (tx) => answer(ctx, tx, id))
      },
    },
    'data.delete': {
      ...manage,
      async handle(ctx, { params }) {
        await inOrg(ctx, params.orgId, 'delete', async (tx) => {
          await store.lockConnection(tx, params.connectionId)
          const row = await connectionOf(ctx, tx, params.connectionId)
          // CMP-3: a source whose database is gone says how it was called
          await nameWay(tx, row.id, row.name)
          await store.deleteConnection(tx, row.id)
          await noted(ctx, tx, 'data.connection_deleted', row.id, { connection: row.name, system: row.system })
        })
        env.sessions.forget(params.orgId, params.connectionId)
        return { ok: true }
      },
    },
    'data.check': {
      ...manage, rateLimit: CHECKS, audit: { none: 'it tries the connection out; what it finds is written there when it is news (data.connection_checked)' },
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'check_now', async (tx) => {
        await store.lockConnection(tx, params.connectionId)
        const row = await connectionOf(ctx, tx, params.connectionId)
        if (row.isPaused) throw conflict('paused', {}, 'This connection is paused.')
        // pressed twice, or in two tabs: one check
        if (row.checkId === null || row.checkUntil === null || row.checkUntil <= now()) await beginCheck(env, tx, row.id)
        return answer(ctx, tx, row.id)
      }),
    },
    'data.tables': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'tables', async (tx) => {
        const row = await connectionOf(ctx, tx, params.connectionId)
        const { manages } = viewer(ctx)
        const after = decodeCursor(query.cursor, () => true)
        const found = await store.pageOfTables(tx, row.id, {
          isAsked: !manages, limit: query.limit + 1, ...(query.query ? { query: query.query } : {}), ...(query.schema ? { schema: query.schema } : {}), ...(query.state ? { state: query.state } : {}), ...(after ? { after: { schema: after[0], name: after[1] } } : {}),
        })
        const page = found.slice(0, query.limit)
        const last = page.at(-1)
        return { items: page.map(entryView), nextCursor: found.length > query.limit && last ? encodeCursor([last.schema, last.name]) : null, schemas: await store.schemasOf(tx, row.id, !manages) }
      }),
    },
    'data.table': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'table', async (tx) => {
        const row = await connectionOf(ctx, tx, params.connectionId)
        const { manages } = viewer(ctx)
        const table = await store.tableByName(tx, row.id, query)
        if (!table || (!manages && !isAskedState(table.state))) throw notThere()
        return { table: await tableView(tx, row.id, table, manages) }
      }),
    },
    'data.ask': {
      authz: read.authz, rateLimit: ASKS, audit: { none: 'every question is written there with what became of it (data.asked)' },
      async handle(ctx, { params, body }) {
        const { question, answer: rows } = await ask(env, {
          orgId: params.orgId, connectionId: params.connectionId, questionId: body.id ?? Bun.randomUUIDv7(), userId: person(ctx), manages: viewer(ctx).manages, workspaceId: null, sessionId: null, title: body.title, statement: body.statement,
        }, ctx.signal)
        return { question: questionView(question, viewer(ctx)), answer: rows }
      },
    },
    'data.estimate': {
      authz: read.authz, rateLimit: ASKS, audit: { none: 'it changes nothing: the warehouse says how much a question would read, and nothing is read' },
      handle: async (ctx, { params, body }) => ({ estimate: await estimate(env, { orgId: params.orgId, connectionId: params.connectionId, userId: person(ctx), manages: viewer(ctx).manages, workspaceId: null, sessionId: null, statement: body.statement }, ctx.signal) }),
    },
    'data.questions': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'questions', async (tx) => {
        const who = viewer(ctx)
        const row = await connectionOf(ctx, tx, params.connectionId)
        // whoever looks after it sees all; the others see what they asked themselves
        const askedBy = who.manages ? query.person : who.userId
        if (askedBy === null) return { items: [], nextCursor: null }
        return page(tx, await store.pageOfQuestions(tx, { connectionId: row.id, asker: who, limit: query.limit + 1, ...(askedBy ? { askedBy } : {}), ...(query.state ? { state: query.state } : {}), ...(query.query ? { query: query.query } : {}), ...after(query.cursor) }), query.limit, who)
      }),
    },
    'data.question': {
      ...read,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'question', async (tx) => {
        const who = viewer(ctx)
        const row = await connectionOf(ctx, tx, params.connectionId)
        const question = await store.questionById(tx, params.questionId)
        if (!question || question.connectionId !== row.id || (!who.manages && question.person.id !== who.userId)) throw notThere()
        return { question: questionView(question, who, false, await beforeThese(tx, [question])) }
      }),
    },
    'data.costs': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'costs', async (tx) => {
        const row = await connectionOf(ctx, tx, params.connectionId)
        const { manages, userId } = viewer(ctx)
        if (!manages && userId === null) throw notThere()
        return { costs: await costsOf(tx, { connectionId: row.id, askedBy: manages ? null : userId, days: query.days, at: now() }) }
      }),
    },
    'data.workspaceQuestions': {
      // whoever may be in the workspace, and may ask a database too
      authz: { action: 'workspace.connect', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: 'workspace', id: params.workspaceId, orgId: params.orgId }), transaction: 'authz-only' },
      rateLimit: READS, audit: null,
      async handle(ctx, { params, query }) {
        if (!memberAllows(ctx.org!.standing, 'data.ask')) throw new AuthzRefusal('data.ask', 'role', 'forbidden', { target: { workspace_id: params.workspaceId } })
        return inOrg(ctx, params.orgId, 'workspace_questions', async (tx) =>
          page(tx, await store.pageOfQuestions(tx, { workspaceId: params.workspaceId, asker: viewer(ctx), limit: query.limit + 1, ...(query.sessionId ? { sessionId: query.sessionId } : {}), ...after(query.cursor) }), query.limit, viewer(ctx)))
      },
    },
  }

  function after(cursor: string | undefined) {
    const found = questionCursor(cursor)
    return found ? { after: found } : {}
  }
  async function page(tx: OrgTx, found: readonly store.QuestionRow[], limit: number, who: store.Asker) {
    const rows = found.slice(0, limit)
    const last = rows.at(-1)
    const before = await beforeThese(tx, rows)
    return { items: rows.map((row) => questionView(row, who, true, before)), nextCursor: found.length > limit && last ? encodeCursor([last.at.toISOString(), last.id]) : null }
  }

  /**
   * Where it is and how the account signs in, by what somebody typed. `secret`: null when the relay has it. Whoever chooses a system of a relay opens it for this
   * database, so they need the right that opens it for workspaces.
   */
  async function placeOf(ctx: RequestContext, tx: OrgTx, { relaySystemId, ...given }: Place & { relaySystemId?: string | null | undefined }, typed: Record<string, string> | undefined, at = 'body') {
    const { system, way, settings } = given
    if (relaySystemId === null || relaySystemId === undefined) {
      const place = placeFrom({ system, way, settings }, { mayBePlain, at })
      return { place, relay: null, signsIn: false, secret: typed && secretFrom(place, typed, at) }
    }
    if (!memberAllows(ctx.org!.standing, 'org.update')) throw new AuthzRefusal('org.update', 'role', 'forbidden')
    const of = await deps.relays.systems.forDatabase(tx, relaySystemId)
    if (!of) throw invalid(`${at}.relaySystemId`, 'is no database that a relay of this organisation calls')
    const place = placeBehind({ system, way, settings }, of, at)
    const relay = { systemId: of.id, digest: of.digest }
    if (!of.signsIn) return { place, relay, signsIn: false, secret: typed && secretFrom(place, typed, at) }
    if (typed && Object.values(typed).some((part) => part !== '')) throw invalid(`${at}.secret`, 'is not needed, because the relay signs in by itself')
    return { place, relay, signsIn: true, secret: null }
  }

  /** Where it is from now on. The secret of before goes along only to the same machine. */
  async function newPlace(ctx: RequestContext, tx: OrgTx, row: store.ConnectionRow, given: { way: Place['way']; settings: Place['settings']; relaySystemId: string | null; secret?: Record<string, string> | undefined }) {
    const before: Place = { system: row.system, way: row.way, settings: row.settings }
    const { place, relay, secret, signsIn } = await placeOf(ctx, tx, { system: row.system, way: given.way, settings: given.settings, relaySystemId: given.relaySystemId }, given.secret, 'body.place')
    // another address behind the same name of the relay is another machine
    const isSameWay = (relay?.systemId ?? null) === row.relaySystemId && (relay?.digest ?? null) === row.relayDigest
    const placeOnly = ({ settings: { time_zone: _, ...settings } }: Place) => Object.entries(settings).sort()
    const isMoved = !isSameWay || place.way !== before.way || !isSame(placeOnly(place), placeOnly(before))
    const next = { way: place.way, settings: place.settings, relay, isMoved, isOtherClock: clockOf(place) !== clockOf(before), signsIn }
    if (secret === null) return { ...next, account: null, secret: row.secretSetAt === null ? undefined : null, isNewSecret: false }
    if (secret === undefined) {
      if (!isSameWay || !goesToTheSame(place, before) || row.secretSetAt === null) throw invalid('body.place.secret', 'is needed again, because the address, the certificate or the way to sign in is not the same as before')
      return { ...next, account: accountOf({ ...place, settings: place.settings }, '{}') ?? row.account, secret: undefined, isNewSecret: false }
    }
    return { ...next, account: accountOf(place, secret), secret: await sealed(tx, row.id, secret), isNewSecret: true }
  }

  function newCalls(row: store.ConnectionRow, calls: DataCalls): DataCalls {
    if (row.calls === null) throw invalid('body.calls', 'is for a system that is no database')
    return calls
  }
  /** ACR-9: one that is there can be sent back as it is, whatever the switch says. */
  function newBudget(tx: OrgTx, row: store.ConnectionRow, budget: DataBudget): DataBudget {
    const { peopleOnly } = budget
    const next = { ...budget, peopleOnly: peopleOnly && { ...peopleOnly, days: once(peopleOnly.days).sort((a, b) => a - b) } }
    if (!env.mapIsOn(tx.orgId) && !isSame(budgetOf(next), budgetOf(row.budget))) throw new ApiError('feature_disabled', undefined, { details: { flag: MAP_FLAG } })
    return next
  }
  /** ACR-8: somebody has looked at the role of the account there. It is asked for only where the system does not tell it, and holds for the place and the account of the last check. False: it was said before. */
  function saysReading(row: store.ConnectionRow, place: { isMoved: boolean; isNewSecret: boolean } | null): boolean {
    if (!isDataApp(row.system)) throw invalid('body.confirmsReading', 'is for a system that is no database')
    if (place?.isMoved || place?.isNewSecret) throw invalid('body.confirmsReading', 'is for the account that was checked. Wait for the check of this one')
    if (row.confirmed !== null) return false
    if (!row.proof || !isUnsaid(row, row.proof)) throw conflict('nothing_to_confirm', {}, 'The last check of this connection does not ask for it.')
    return true
  }

  /** Somebody chooses it only while the company map is on. A rule that is there can be changed whatever the switch says, because it holds. */
  async function newRowRules(tx: OrgTx, row: store.ConnectionRow, given: DataRowRules, place: { way: Place['way']; signsIn: boolean } | null): Promise<DataRowRules> {
    if (row.rowRules.by === 'everyone' && given.by !== 'everyone' && !env.mapIsOn(tx.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: MAP_FLAG } })
    const signsIn = place ? place.signsIn : row.relaySystemId !== null && ((await store.relaysOf(tx, [row.relaySystemId])).get(row.relaySystemId)?.signsIn ?? false)
    return checkedRowRules(tx, given, { ...row, way: place?.way ?? row.way }, { signsIn })
  }

  /** Those of the list who are here and may ask. One who is not is a mistake of whoever chose, and is said. */
  async function peopleWhoMay(tx: OrgTx, ids: readonly string[]): Promise<string[]> {
    const people = once(ids)
    for (const id of people) {
      const standing = await standingIn(tx, id)
      if (!standing || !memberAllows(standing, 'data.ask')) throw invalid('body.audience.people', `has somebody who cannot ask a database: ${id}`)
    }
    return people
  }
}

// the database of the platform gives the parts of a value in an order of its own
const seenOf = ({ schemas, tables }: store.ConnectionRow['seen']) => [schemas, tables.map(({ schema, name }) => [schema, name])]
const markedOf = (views: store.ConnectionRow['trustedViews']) => views.map(({ schema, name, mark }) => [schema, name, mark])
const budgetOf = ({ atOnce, hourMinutes, peopleOnly }: DataBudget) => [atOnce, hourMinutes, peopleOnly && [peopleOnly.days, peopleOnly.from, peopleOnly.to, peopleOnly.timeZone]]
const limitsOf = ({ seconds, rows, bytes, personDayBytes, asksWithoutEstimate }: store.ConnectionRow['limits']) => [seconds, rows, bytes, personDayBytes, asksWithoutEstimate]
