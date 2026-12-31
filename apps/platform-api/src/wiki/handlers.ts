/**
 * The routes of a repository's wiki (schemas: `@nexgile/platform-client` schemas/repository-wiki.ts; docs/cloud/repository-wiki.md).
 * Every member reads (`repo.list`), editors change pages and bring them into the repository (`wiki.edit`), owners and admins say what is
 * written, how often and for how much (`wiki.manage`); the settings of the organisation take `org.update`. Whoever may not open the
 * repository at its Git host gets the same 404 as for one that is not there (access.ts).
 */
import type { OrgTx } from '@nexgile/db'
import {  WIKI_DEFAULTS, type ROUTES, type Wiki } from '@nexgile/platform-client'
import type { AuditAction } from '../audit/catalogue.ts'
import type { AuditEventInput } from '../audit/sink.ts'
import { isServiceToken, memberIdOf, orgScope } from '../authz/authorize.ts'
import { memberAllows } from '../authz/policy.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { cut } from '../modules/identity/store.ts'
import { mayRead } from './access.ts'
import { changePage, decidePart, notThere, refusalOf } from './edit.ts'
import { wikiEnv, type WikiEnv } from './env.ts'
import { orderRun } from './jobs.ts'
import { bringIntoRepository } from './pull-request.ts'
import { cleanPattern } from './settings-file.ts'
import * as store from './store.ts'
import { entryView, problemOf, readPage, searchWiki, wikiView } from './views.ts'

type Routes = typeof ROUTES
type WikiRouteId = Extract<keyof Routes, `wiki.${string}`>

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each asks the Git host for a tree and writes a commit there. */
const BRINGS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const IN_HANDLER = { none: 'the handler writes the audit row in the transaction of the change' } as const

const SENTENCES: Readonly<Partial<Record<NonNullable<Wiki['problem']>, string>>> = {
  no_model: 'The organisation has no AI model that can write the wiki. An owner or admin connects one under Settings, AI.',
  plain_server: 'This Git server gives no single files, so there is no wiki for it.',
  no_branch: 'The repository has no default branch.',
  host: 'Reading repositories of this Git host is switched off for now.',
}

const encodeCursor = (row: { rank: number; pushedAt: string | null; id: string }): string => Buffer.from(JSON.stringify([row.rank, row.pushedAt, row.id]), 'utf8').toString('base64url')
function decodeCursor(cursor: string | undefined): { rank: number; pushedAt: string | null; id: string } | undefined {
  if (cursor === undefined) return undefined
  try {
    const [rank, pushedAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if ((rank === 0 || rank === 1) && (pushedAt === null || (typeof pushedAt === 'string' && Number.isFinite(Date.parse(pushedAt)))) && typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return { rank, pushedAt, id }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

export function wikiHandlers(deps: AppDeps, env: WikiEnv = wikiEnv(deps)): { [Id in WikiRouteId]: HandlerDef<Routes[Id]> } {
  const now = () => new Date(deps.now())

  /** Who asks, as the wiki sees them. */
  const asker = (ctx: RequestContext) => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    const userId = isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal)
    const who = ctx.principal.kind === 'user' ? ctx.org?.standing : undefined
    return { userId, may: { manage: who !== undefined && memberAllows(who, 'wiki.manage'), edit: who !== undefined && memberAllows(who, 'wiki.edit') } }
  }
  const person = (ctx: RequestContext): string => {
    if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
    return ctx.principal.userId
  }
  const inOrg = <T>(ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const { userId } = asker(ctx)
    return deps.db.withOrg(orgId, run, { name: `wiki.${name}`, ...(userId ? { userId } : {}) })
  }
  /** Runs `run` for a repository that the person may open; for any other it answers 404. */
  const forRepository = async <T>(ctx: RequestContext, params: { orgId: string; repositoryId: string }, name: string, run: (tx: OrgTx, repository: store.RepositoryRow) => Promise<T>): Promise<T> => {
    if (!(await mayRead(deps, params.orgId, asker(ctx).userId, [params.repositoryId])).has(params.repositoryId)) throw notThere()
    return inOrg(ctx, params.orgId, name, async (tx) => {
      const repository = await store.repositoryById(tx, params.repositoryId)
      if (!repository) throw notThere()
      return run(tx, repository)
    })
  }
  const answer = async (ctx: RequestContext, tx: OrgTx, repository: store.RepositoryRow) => ({ wiki: await wikiView(tx, env, repository, asker(ctx).may) })
  const noted = <A extends AuditAction>(ctx: RequestContext, tx: OrgTx, action: A, repositoryId: string | null, details: AuditEventInput<A>['details']): Promise<void> =>
    deps.auditSink.record(
      {
        action, orgId: tx.orgId, actor: { type: 'user', id: person(ctx) }, target: repositoryId ? { type: 'repository', id: repositoryId } : { type: 'organization', id: tx.orgId }, outcome: 'success', details,
        ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId,
      } as AuditEventInput<A>,
      tx,
    )
  const read = { authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const manage = { authz: { action: 'wiki.manage', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: WRITES, audit: IN_HANDLER } as const
  const edit = { authz: { action: 'wiki.edit', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: WRITES, audit: IN_HANDLER } as const
  const pageAnswer = async (ctx: RequestContext, params: { orgId: string; repositoryId: string; page: string }) =>
    forRepository(ctx, params, 'page', async (tx, repository) => {
      const page = await readPage(tx, repository, params.page)
      if (!page) throw notThere()
      return { page }
    })
  const orgAnswer = async (ctx: RequestContext, tx: OrgTx) => {
    const settings = await store.orgSettings(tx)
    const who = ctx.principal.kind === 'user' ? ctx.org?.standing : undefined
    const usd = (await store.spentIn(tx, null, now())).all
    return {
      settings: { isAutomatic: settings.isAutomatic, monthlyUsd: settings.monthlyUsd }, version: settings.version, monthUsd: Math.round(usd * 10_000) / 10_000,
      may: { manage: who !== undefined && memberAllows(who, 'org.update') }, problem: (await env.models.names(tx)).length === 0 ? ('no_model' as const) : null,
    }
  }

  return {
    'wiki.list': {
      ...read,
      async handle(ctx, { params, query }) {
        const after = decodeCursor(query.cursor)
        const rows = await inOrg(ctx, params.orgId, 'list', (tx) => store.listWikis(tx, { limit: query.limit, ...(query.query ? { query: query.query } : {}), ...(after ? { after } : {}) }))
        const page = rows.slice(0, query.limit)
        const readable = await mayRead(deps, params.orgId, asker(ctx).userId, page.map((row) => row.id))
        return { items: page.filter((row) => readable.has(row.id)).map(entryView), nextCursor: rows.length > query.limit && page.length > 0 ? encodeCursor(page.at(-1)!) : null }
      },
    },

    'wiki.org.get': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null,
      handle: (ctx) => {
        asker(ctx)
        return orgAnswer(ctx, orgScope(ctx).tx)
      },
    },
    'wiki.org.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: IN_HANDLER,
      async handle(ctx, { body }) {
        asker(ctx)
        const { tx } = orgScope(ctx)
        const before = await store.orgSettings(tx)
        const next = { isAutomatic: body.isAutomatic, monthlyUsd: Math.round(body.monthlyUsd * 100) / 100 }
        const conflict = async () => new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: (await store.orgSettings(tx)).version } })
        if (before.version !== body.expectedVersion) throw await conflict()
        if (before.isAutomatic === next.isAutomatic && before.monthlyUsd === next.monthlyUsd) return orgAnswer(ctx, tx)
        if (!(await store.putOrgSettings(tx, body.expectedVersion, next, person(ctx), now()))) throw await conflict()
        await noted(ctx, tx, 'wiki.org_settings_updated', null, { automatic: next.isAutomatic, monthly_usd: next.monthlyUsd })
        return orgAnswer(ctx, tx)
      },
    },

    'wiki.get': { ...read, handle: (ctx, { params }) => forRepository(ctx, params, 'get', (tx, repository) => answer(ctx, tx, repository)) },
    'wiki.page.get': { ...read, handle: (ctx, { params }) => pageAnswer(ctx, params) },
    'wiki.search': {
      ...read,
      handle: (ctx, { params, query }) => forRepository(ctx, params, 'search', async (tx, repository) => ({ hits: await searchWiki(tx, repository.id, query.q) })),
    },

    'wiki.write': {
      ...manage,
      handle: (ctx, { params, body }) =>
        forRepository(ctx, params, 'write', async (tx, repository) => {
          const problem = problemOf(env, tx.orgId, repository, await env.models.names(tx, { repositoryIds: [repository.id] }))
          if (problem) throw new ApiError('conflict', SENTENCES[problem] ?? 'The wiki cannot be written now.', { details: { reason: problem } })
          const userId = person(ctx)
          await store.makeWiki(tx, repository.id, { userId, isAutomatic: false, language: 'en' })
          const wiki = (await store.wikiById(tx, repository.id, true))!
          const run = await store.openRun(tx, repository.id, body.isAll ? 'all' : wiki.commit === null ? 'first' : 'update', userId, now())
          if (run.isNew) {
            await store.lookAgain(tx, repository.id, null)
            await orderRun(env, tx.orgId, run.id, now(), tx)
            await noted(ctx, tx, 'wiki.write_requested', repository.id, { run: run.id, all: body.isAll, automatic: false })
          }
          return answer(ctx, tx, repository)
        }),
    },
    'wiki.stop': {
      ...manage,
      handle: (ctx, { params }) =>
        forRepository(ctx, params, 'stop', async (tx, repository) => {
          const run = await store.askToStop(tx, repository.id, now())
          if (run) await noted(ctx, tx, 'wiki.write_stopped', repository.id, { run: run.id })
          return answer(ctx, tx, repository)
        }),
    },
    'wiki.settings.put': {
      ...manage,
      handle: (ctx, { params, body }) =>
        forRepository(ctx, params, 'settings', async (tx, repository) => {
          const leftOut = body.leftOut.map(cleanPattern)
          const wrong = leftOut.indexOf(null)
          if (wrong >= 0) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.leftOut.${wrong}`, message: 'must be a folder or a file of the repository, such as "legacy/"' }] })
          const conflict = (currentVersion: number) => new ApiError('conflict', 'Somebody changed the settings in the meantime.', { details: { reason: 'version_conflict', currentVersion } })
          let before = await store.wikiById(tx, repository.id, true)
          if (!before && body.expectedVersion === 0) {
            await store.makeWiki(tx, repository.id, { userId: person(ctx), isAutomatic: false, language: WIKI_DEFAULTS.language })
            before = await store.wikiById(tx, repository.id, true)
          } else if ((before?.version ?? 0) !== body.expectedVersion) throw conflict(before?.version ?? 0)
          const wiki = before!
          const next: store.SettingsToPut = { isOn: body.isOn, pace: body.pace, monthlyUsd: Math.round(body.monthlyUsd * 100) / 100, audience: body.audience, language: body.language, leftOut: [...new Set(leftOut as string[])], model: body.model }
          const fields = (Object.keys(next) as Array<keyof store.SettingsToPut>).filter((key) => JSON.stringify(next[key]) !== JSON.stringify(wiki[key]))
          if (fields.length === 0) return answer(ctx, tx, repository)
          if (next.model !== null && fields.includes('model') && !(await env.models.names(tx, { repositoryIds: [repository.id] })).includes(next.model)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.model', message: 'is no model of the organisation' }] })
          // of two people who make the wiki at the same moment the second one is told
          if (!(await store.putSettings(tx, repository.id, wiki.version, next, now()))) throw conflict((await store.wikiById(tx, repository.id))?.version ?? 0)
          // for other readers, in another language or of other files the pages are written again; so it is after a time when it was off
          const isOther = fields.some((field) => field === 'audience' || field === 'language' || field === 'leftOut') || (fields.includes('isOn') && next.isOn) || (fields.includes('monthlyUsd') && next.monthlyUsd > wiki.monthlyUsd && wiki.nextAt !== null)
          if (isOther && next.isOn && wiki.commit !== null) await store.lookAgain(tx, repository.id, now())
          await noted(ctx, tx, 'wiki.settings_updated', repository.id, { fields })
          return answer(ctx, tx, repository)
        }),
    },
    'wiki.delete': {
      ...manage,
      handle: (ctx, { params }) =>
        forRepository(ctx, params, 'delete', async (tx, repository) => {
          const isGone = await store.deleteWiki(tx, repository.id)
          await store.askToStop(tx, repository.id, now())
          if (isGone) {
            // with a run it is known that there was one, so that it does not come back by itself
            if (!(await store.lastRun(tx, repository.id))) await store.runEnds(tx, (await store.openRun(tx, repository.id, 'first', person(ctx), now())).id, { state: 'stopped', problem: 'stopped', at: now() })
            await noted(ctx, tx, 'wiki.deleted', repository.id, {})
          }
          return answer(ctx, tx, repository)
        }),
    },

    'wiki.page.put': {
      ...edit,
      async handle(ctx, { params, body }) {
        await forRepository(ctx, params, 'page.may', async () => undefined)
        try {
          await changePage(env, params.orgId, params.repositoryId, params.page, body, person(ctx), (tx, { changed }) => noted(ctx, tx, 'wiki.page_changed', params.repositoryId, { page: params.page, parts: changed }))
        } catch (err) {
          throw refusalOf(err)
        }
        return pageAnswer(ctx, params)
      },
    },
    'wiki.page.decide': {
      ...edit,
      async handle(ctx, { params, body }) {
        await forRepository(ctx, params, 'page.may', async () => undefined)
        try {
          await decidePart(env, params.orgId, params.repositoryId, params.page, body, (tx) => noted(ctx, tx, 'wiki.part_decided', params.repositoryId, { page: params.page, part: body.section, decision: body.decision }))
        } catch (err) {
          throw refusalOf(err)
        }
        return pageAnswer(ctx, params)
      },
    },
    'wiki.pullRequest': {
      ...edit,
      rateLimit: BRINGS,
      async handle(ctx, { params }) {
        await forRepository(ctx, params, 'pull_request.may', async () => undefined)
        try {
          return await bringIntoRepository(env, params.orgId, params.repositoryId, (tx, { number, isNew, files }) => noted(ctx, tx, 'wiki.brought_into_repository', params.repositoryId, { number, new: isNew, files }))
        } catch (err) {
          throw refusalOf(err)
        }
      },
    },
  }
}
