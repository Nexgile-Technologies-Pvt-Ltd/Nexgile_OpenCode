/**
 * The routes of the sources of the company map (schemas: `@nexgile/platform-client` schemas/company-map-sources.ts; docs/cloud/company-map-sources.md). Whoever has
 * `data.ask` sees the sources that are open for them; any other one answers 404, as one that is not there. Whoever has `data.manage` says what is in the list, and
 * which two are one.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompanySource, CompanySourceFound, CompanySourceWay, ROUTES } from '@nexgile/platform-client'
import type { AuditEventInput } from '../../audit/sink.ts'
import { isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { entryView } from '../../data-connections/views.ts'
import { actingPerson, actsAsPerson } from '../../http/acting.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../../modules/identity/store.ts'
import { viewerOf } from '../viewer.ts'
import * as changes from './changes.ts'
import { pageOfSourceTables, tableOf, toldWays } from './contents.ts'
import { type SourcesEnv, sourcesEnv } from './env.ts'
import { type Found, findSources } from './found.ts'
import * as store from './store.ts'
import type { RuntimeOf } from './told.ts'
import { type SourceWay, stateOfSource, waysFor } from './ways.ts'

type Routes = typeof ROUTES
type SourceRouteId = Extract<keyof Routes, `companySources.${string}`>

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const IN_HANDLER = { none: 'the handler writes the audit row in the transaction of the change' } as const
const FOUND = 200

const notThere = () => new ApiError('not_found')
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const conflict = (reason: string, message: string | undefined, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

const encodeCursor = (parts: readonly string[]): string => Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url')
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
function decodeCursor(cursor: string | undefined, isRight: (second: string) => boolean): [string, string] | undefined {
  if (cursor === undefined) return undefined
  try {
    const [first, second] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof first === 'string' && typeof second === 'string' && isRight(second)) return [first, second]
  } catch {
    // said below
  }
  throw invalid('query.cursor', 'is not a cursor of this list')
}

const iso = (at: Date | null): string | null => at?.toISOString() ?? null
const runtimeView = (runtime: Pick<RuntimeOf, 'id' | 'name' | 'lastSeenAt'> | null, area: string | null): CompanySourceWay['runtime'] => (runtime && area !== null ? { id: runtime.id, name: runtime.name.slice(0, 200), area, lastSeenAt: iso(runtime.lastSeenAt) } : null)
const wayView = (way: SourceWay, manages: boolean): CompanySourceWay => ({
  id: way.id, kind: way.kind, name: way.name, state: way.state, readAt: iso(way.readAt), tables: way.tables, share: way.share, part: way.part, connectionId: way.kind === 'cowork' ? way.connectionId : null, overRelay: manages && way.kind === 'cowork' && way.overRelay,
  runtime: way.kind === 'runtime' ? { id: way.runtimeId, name: way.runtimeName?.slice(0, 200) ?? null, area: way.area, lastSeenAt: iso(way.lastSeenAt) } : null,
})
const foundView = ({ side, name, system, state, runtime, area, fits }: Found): CompanySourceFound => ({
  side, name: name.slice(0, 200), system, state, runtime: runtimeView(runtime, area), fits: fits && { side: fits.side, name: fits.name.slice(0, 200), runtime: runtimeView(fits.runtime, fits.area), how: fits.how },
})

export function sourceHandlers(deps: AppDeps, env: SourcesEnv = sourcesEnv(deps)): { [Id in SourceRouteId]: HandlerDef<Routes[Id]> } {
  const now = () => new Date(env.now())
  const viewer = (ctx: RequestContext): store.Asker => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return { userId: isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal), manages: ctx.org !== undefined && memberAllows(ctx.org.standing, 'data.manage') }
  }
  const inOrg = <T>(ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const { userId } = viewer(ctx)
    return deps.db.withOrg(orgId, run, { name: `company_sources.${name}`, ...(userId ? { userId } : {}) })
  }
  const by = (ctx: RequestContext): changes.By => ({ id: actingPerson(ctx), audit: { ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId } })
  const read = { authz: { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const manage = { authz: { action: 'data.manage', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: WRITES, audit: IN_HANDLER } as const

  const views = async (ctx: RequestContext, tx: OrgTx, rows: readonly store.SourceRow[]): Promise<CompanySource[]> => {
    const who = viewer(ctx)
    const ids = rows.map(({ id }) => id)
    const ways = await waysFor(env, tx, who, ids)
    const people = who.manages ? await store.peopleOfSources(tx, ids) : new Map<string, Array<{ id: string; name: string | null }>>()
    const entries = env.countEntries ? await env.countEntries(tx, rows.flatMap(({ key, otherKeys }) => [key, ...otherKeys]), viewerOf(ctx)) : null
    return rows.map((row) => {
      const all = ways.get(row.id)!
      const told = new Set(toldWays(all, who))
      // that it came with another source says that there is one. Where the last question got no answer, nobody gets one until the next try, whatever the check of before has found
      const own = all.map((way) => ({ ...way, ...(way.state === 'ready' && way.share?.away ? { state: 'failing' as const } : {}), ...(told.has(way) ? {} : { tables: null, readAt: null }), ...(who.manages ? {} : { part: null }) }))
      const readAt = own.map((way) => way.readAt?.getTime() ?? 0).reduce((most, at) => Math.max(most, at), 0)
      const tables = own.flatMap((way) => way.tables ?? [])
      return {
        key: row.key, otherKeys: row.otherKeys, name: row.name, about: row.about, system: row.system, owner: row.owner, state: stateOfSource(own), ways: own.map((way) => wayView(way, who.manages)), readAt: readAt === 0 ? null : new Date(readAt).toISOString(),
        tables: tables.length === 0 ? null : Math.max(...tables), entries: entries && [row.key, ...row.otherKeys].reduce((sum, key) => sum + (entries.get(key) ?? 0), 0),
        audience: row.isOfCowork ? 'cowork' : row.audience, people: (people.get(row.id) ?? []).map(({ id, name }) => ({ id, name })), version: who.manages ? row.version : null, createdAt: row.createdAt.toISOString(), updatedAt: who.manages ? row.updatedAt.toISOString() : null, may: { manage: who.manages && actsAsPerson(ctx) },
      }
    })
  }
  const sourceOf = async (ctx: RequestContext, tx: OrgTx, key: string): Promise<store.SourceRow> => {
    const row = await store.sourceByKey(tx, key, viewer(ctx))
    if (!row) throw notThere()
    return row
  }
  const answer = async (ctx: RequestContext, tx: OrgTx, key: string): Promise<{ source: CompanySource }> => ({ source: (await views(ctx, tx, [await sourceOf(ctx, tx, key)]))[0]! })
  /** One change of the list at a time, on the version that the person saw. */
  const changing = async (ctx: RequestContext, tx: OrgTx, key: string, expectedVersion?: number): Promise<store.SourceRow> => {
    await store.lockSources(tx)
    const row = await sourceOf(ctx, tx, key)
    if (expectedVersion !== undefined && row.version !== expectedVersion) throw conflict('version_conflict', undefined, { currentVersion: row.version })
    return row
  }

  return {
    'companySources.list': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'list', async (tx) => {
        const who = viewer(ctx)
        const after = decodeCursor(query.cursor, (id) => UUID.test(id))
        const search = query.query ? { query: query.query } : {}
        const found = await store.pageOfSources(tx, who, { ...search, ...(after ? { after: { name: after[0], id: after[1] } } : {}), limit: query.limit + 1 })
        const rows = found.slice(0, query.limit)
        const last = rows.at(-1)
        return {
          items: await views(ctx, tx, rows), nextCursor: found.length > query.limit && last ? encodeCursor([last.name.toLowerCase(), last.id]) : null, total: await store.countSources(tx, who, query.query),
          waiting: who.manages ? (await findSources(env, tx)).length : null, may: { manage: who.manages && actsAsPerson(ctx) },
        }
      }),
    },
    'companySources.found': {
      ...read, authz: { ...read.authz, action: 'data.manage' },
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'found', async (tx) => {
        const found = await findSources(env, tx)
        return { items: found.slice(0, FOUND).map(foundView), total: found.length }
      }),
    },
    'companySources.create': {
      ...manage,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'create', async (tx) => {
        await store.lockSources(tx)
        return answer(ctx, tx, await changes.createSource(env, tx, by(ctx), body))
      }),
    },
    'companySources.takeIn': {
      ...manage,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'take_in', async (tx) => {
        await store.lockSources(tx)
        return { made: await changes.takeIn(env, tx, by(ctx), body.ways) }
      }),
    },
    'companySources.apart': {
      ...manage,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'apart', async (tx) => {
        await store.lockSources(tx)
        await changes.sayApart(env, tx, by(ctx), body.one, body.other)
        return { ok: true }
      }),
    },
    'companySources.get': { ...read, handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'get', (tx) => answer(ctx, tx, params.source)) },
    'companySources.update': {
      ...manage,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'update', async (tx) => {
        const row = await changing(ctx, tx, params.source, body.expectedVersion)
        if (body.audience && row.isOfCowork) throw conflict('of_cowork', 'Who sees this source is set at its database, under Settings, Databases.')
        if (body.ownerId) await mayAsk(tx, body.ownerId, 'body.ownerId')
        const people = body.audience?.of === 'people' ? [...new Set(body.audience.people)] : []
        for (const id of people) await mayAsk(tx, id, 'body.audience.people')
        const before = body.audience ? ((await store.peopleOfSources(tx, [row.id])).get(row.id) ?? []).map(({ id }) => id).sort() : []
        const next = { name: body.name ?? row.name, about: body.about ?? row.about, ownerId: body.ownerId === undefined ? (row.owner?.id ?? null) : body.ownerId, audience: body.audience?.of ?? row.audience }
        if (next.name.toLowerCase() !== row.name.toLowerCase()) await changes.nameIsFree(tx, next.name, row.id)
        const fields = [
          ...(next.name === row.name ? [] : ['name' as const]), ...(next.about === row.about ? [] : ['about' as const]), ...(next.ownerId === (row.owner?.id ?? null) ? [] : ['owner' as const]),
          ...(next.audience === row.audience && (!body.audience || [...people].sort().join() === before.join()) ? [] : ['people' as const]),
        ]
        if (fields.length > 0) {
          await store.updateSource(tx, row.id, { ...next, at: now() })
          if (fields.includes('people')) await store.putSourcePeople(tx, row.id, people)
          const { id, audit } = by(ctx)
          await env.audit.record({ action: 'company_source.changed', orgId: tx.orgId, actor: { type: 'user', id: id! }, target: { type: 'company_source', id: row.id }, outcome: 'success', details: { source: row.key, fields }, ...audit } as AuditEventInput<'company_source.changed'>, tx)
        }
        return answer(ctx, tx, row.key)
      }),
    },
    'companySources.delete': {
      ...manage,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'delete', async (tx) => {
        await changes.deleteSource(env, tx, by(ctx), await changing(ctx, tx, params.source))
        return { ok: true }
      }),
    },
    'companySources.join': {
      ...manage,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'join', async (tx) => {
        const row = await changing(ctx, tx, params.source, body.expectedVersion)
        await changes.join(env, tx, by(ctx), row, body.with)
        return answer(ctx, tx, row.key)
      }),
    },
    'companySources.separate': {
      ...manage,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'separate', async (tx) => {
        const row = await changing(ctx, tx, params.source, body.expectedVersion)
        const back = await changes.separate(env, tx, by(ctx), row, body.wayId)
        return { ...(await answer(ctx, tx, row.key)), back: back === null ? null : (await answer(ctx, tx, back)).source }
      }),
    },
    'companySources.tables': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'tables', async (tx) => {
        const who = viewer(ctx)
        const row = await sourceOf(ctx, tx, params.source)
        const after = decodeCursor(query.cursor, () => true)
        const found = await pageOfSourceTables(tx, (await waysFor(env, tx, who, [row.id])).get(row.id)!, who, {
          limit: query.limit + 1, ...(query.query ? { query: query.query } : {}), ...(query.schema ? { schema: query.schema } : {}), ...(after ? { after: { schema: after[0], name: after[1] } } : {}),
        })
        const page = found.items.slice(0, query.limit)
        const last = page.at(-1)
        return { items: page.map(entryView), nextCursor: found.items.length > query.limit && last ? encodeCursor([last.schema, last.name]) : null, schemas: found.schemas, readAt: iso(found.readAt) }
      }),
    },
    'companySources.table': {
      ...read,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'table', async (tx) => {
        const table = await tableOf(env, tx, params.source, viewer(ctx), query)
        if (!table) throw notThere()
        return { table }
      }),
    },
  }

  /** One who cannot ask a database is a mistake of whoever chose them, and is said. */
  async function mayAsk(tx: OrgTx, id: string, path: string): Promise<void> {
    const standing = await standingIn(tx, id)
    if (!standing || !memberAllows(standing, 'data.ask')) throw invalid(path, `has somebody who cannot ask a database: ${id}`)
  }
}
