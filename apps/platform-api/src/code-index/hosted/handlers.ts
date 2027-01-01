/**
 * The addresses of the code index on the platform (WIS-1, packages/platform-client `schemas/hosted-code-index.ts`, docs/cloud/code-index-on-the-platform.md).
 *
 * Every member reads (`repo.list`), whoever connects repositories says which ones have an index, builds and removes one (`git.installation.manage`). A repository that
 * the caller may not open answers 404 (access.ts), as one that is not there. Each change writes its audit row in its own transaction, and what is to be done with
 * machines and with the storage comes after it.
 */
import type { OrgTx } from '@nexgile/db'
import type { HostedCodeError, HostedCodeIndex, HostedCodeSettings, HostedCodeState, ROUTES } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import { auditActor } from '../../audit/route-hook.ts'
import type { AuditEventInput } from '../../audit/sink.ts'
import { isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { runnerProviderNotConfigured } from '../../modules/runners/errors.ts'
import { registerQuotaCounter } from '../../modules/usage/quotas.ts'
import { openCode, SHOWN_AGE_MS } from './access.ts'
import { afterSettling, settleIndexes, type Settled } from './choices.ts'
import { hostedCodeEnvOf } from './env.ts'
import { codeSearchHandler } from './search/route.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import { askNow, countStates, heldIndexes, listIndexes, lockChoices, readFiles, readScope, writeChoice, writeScope, type HostedView } from './store.ts'

type Routes = typeof ROUTES
type HostedCodeRouteId = Extract<keyof Routes, `codeIndex.${string}`>

// PLT-11 counts `code_index.repositories.max` with the repositories that have an index, or are getting one
registerQuotaCounter('code_index.repositories.max', (tx) => heldIndexes(tx))

/** The page asks again every few seconds while something is built. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Somebody adds a hundred repositories in a row. */
const WRITES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const IN_HANDLER = { none: 'the handler writes the audit row in the transaction of the change' } as const

const cursorOf = (row: HostedView): string => Buffer.from(JSON.stringify([row.fullName, row.repositoryId]), 'utf8').toString('base64url')
function decodeCursor(cursor: string | undefined): { fullName: string; id: string } | null {
  if (cursor === undefined) return null
  try {
    const [fullName, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof fullName === 'string' && fullName.length <= 512 && !fullName.includes('\0') && typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return { fullName, id }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

export function viewOf(row: HostedView): HostedCodeIndex {
  const { index } = row
  return {
    repositoryId: row.repositoryId,
    fullName: row.fullName,
    htmlUrl: row.htmlUrl,
    state: row.state,
    choice: row.choice,
    step: row.state === 'working' || row.state === 'waiting' ? row.step : null,
    index: index && {
      commit: index.commit, commitUrl: commitPage(row, index.commit), pushedAt: index.pushedAt?.toISOString() ?? null, builtAt: index.builtAt.toISOString(), files: index.files, filesTotal: index.filesTotal, bytes: index.bytes, hasGraph: index.hasGraph,
    },
    isBehind: index !== null && row.isBehind,
    error: row.error as HostedCodeError | null,
    graphError: row.graphError as HostedCodeError | null,
    againAt: row.state === 'failed' ? (row.dueAt?.toISOString() ?? null) : null,
  }
}

export function hostedCodeHandlers(deps: AppDeps): { [Id in HostedCodeRouteId]: HandlerDef<Routes[Id]> } {
  const env = hostedCodeEnvOf({ ...deps, quotas: deps.usage.quotas })

  const whoAsks = (ctx: RequestContext, orgId: string) => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return { orgId, userId: isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal) }
  }
  const mayManage = async (ctx: RequestContext, tx: OrgTx): Promise<boolean> => (await deps.authorizer.check(tx, ctx.principal, 'git.installation.manage', { orgId: tx.orgId })).allow
  const inOrg = <T>(orgId: string, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => deps.db.withOrg(orgId, work, { name: `hosted_code.${name}` })
  const settingsOf = async (ctx: RequestContext, tx: OrgTx): Promise<HostedCodeSettings> => {
    const scope = await readScope(tx)
    return { scope, limit: await env.limit(tx), counts: await countStates(tx, scope), supported: env.machines !== null, mayManage: await mayManage(ctx, tx) }
  }
  const oneOf = async (tx: OrgTx, repositoryId: string): Promise<HostedView> => {
    const [row] = await listIndexes(tx, { scope: await readScope(tx), limit: 1, repositoryId })
    if (!row) throw new ApiError('not_found')
    return row
  }
  /** Runs `work` for a repository that the caller may open, and then what is left to do outside the transaction. */
  const change = async (ctx: RequestContext, params: { orgId: string; repositoryId: string }, name: string, work: (tx: OrgTx) => Promise<Settled | null>) => {
    if (!(await openCode(deps, whoAsks(ctx, params.orgId), [params.repositoryId])).ids.has(params.repositoryId)) throw new ApiError('not_found')
    const { settled, view } = await inOrg(params.orgId, name, async (tx) => {
      // The lock first: nobody else changes what is indexed until this is written
      await lockChoices(tx)
      await oneOf(tx, params.repositoryId)
      return { settled: await work(tx), view: viewOf(await oneOf(tx, params.repositoryId)) }
    })
    if (settled) await afterSettling(env, params.orgId, settled)
    return { index: view }
  }
  const noted = <A extends AuditAction>(ctx: RequestContext, tx: OrgTx, action: A, repositoryId: string | null, details: AuditEventInput<A>['details']): Promise<void> => {
    const { actorType: type, actorId: id } = auditActor(ctx.principal)
    return deps.auditSink.record(
      {
        action, orgId: tx.orgId, actor: { type, id }, target: repositoryId ? { type: 'repository', id: repositoryId } : { type: 'organization', id: tx.orgId }, outcome: 'success', details,
        ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null, requestId: ctx.requestId,
      } as AuditEventInput<A>,
      tx,
    )
  }
  const read = { authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const manage = { authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: WRITES, audit: IN_HANDLER } as const

  return {
    'codeIndex.list': {
      ...read,
      async handle(ctx, { params, query }) {
        const who = whoAsks(ctx, params.orgId)
        const after = decodeCursor(query.cursor)
        const { settings, rows } = await inOrg(params.orgId, 'list', async (tx) => {
          const settings = await settingsOf(ctx, tx)
          return { settings, rows: await listIndexes(tx, { scope: settings.scope, limit: query.limit + 1, after, ...(query.query ? { query: query.query } : {}), ...(query.state ? { state: query.state } : {}) }) }
        })
        const page = rows.slice(0, query.limit)
        const open = await openCode(deps, who, page.map((row) => row.repositoryId), { maxAgeMs: SHOWN_AGE_MS })
        return { settings, items: page.filter((row) => open.ids.has(row.repositoryId)).map(viewOf), nextCursor: rows.length > query.limit ? cursorOf(page.at(-1)!) : null, problem: open.problem }
      },
    },
    'codeIndex.get': {
      ...read,
      async handle(ctx, { params }) {
        if (!(await openCode(deps, whoAsks(ctx, params.orgId), [params.repositoryId])).ids.has(params.repositoryId)) throw new ApiError('not_found')
        return { index: await inOrg(params.orgId, 'get', async (tx) => viewOf(await oneOf(tx, params.repositoryId))) }
      },
    },
    'codeIndex.update': {
      ...manage,
      async handle(ctx, { params, body }) {
        whoAsks(ctx, params.orgId)
        const { settled, settings } = await inOrg(params.orgId, 'update', async (tx) => {
          await lockChoices(tx)
          if (!(await writeScope(tx, body.scope, memberIdOf(ctx.principal), new Date(deps.now())))) return { settled: null, settings: await settingsOf(ctx, tx) }
          const settled = await settleIndexes(env, tx)
          await noted(ctx, tx, 'code_index.scope_updated', null, { scope: body.scope, begun: settled.begun, ended: settled.ended })
          return { settled, settings: await settingsOf(ctx, tx) }
        })
        if (settled) await afterSettling(env, params.orgId, settled)
        return { settings }
      },
    },
    'codeIndex.build': {
      ...manage,
      handle: (ctx, { params }) => {
        if (!env.machines) throw runnerProviderNotConfigured()
        return change(ctx, params, 'build', async (tx) => {
          const at = new Date(deps.now())
          const before = await oneOf(tx, params.repositoryId)
          const isNew = NONE.has(before.state) || !before.hasRow
          if (isNew) {
            // It never takes the place of another one: that one is removed first
            await deps.usage.quotas.enforce(tx, 'code_index.repositories.max', { adding: 1 })
            await writeChoice(tx, params.repositoryId, 'in', at)
          } else if (!(await askNow(tx, params.repositoryId, at))) return null
          const settled = isNew ? await settleIndexes(env, tx) : null
          await noted(ctx, tx, 'code_index.build_requested', params.repositoryId, { added: isNew })
          return settled
        })
      },
    },
    'codeIndex.remove': {
      ...manage,
      handle: (ctx, { params }) =>
        change(ctx, params, 'remove', async (tx) => {
          const before = await oneOf(tx, params.repositoryId)
          if (before.choice === 'out') return null
          const files = (await readFiles(tx, [params.repositoryId])).length
          await writeChoice(tx, params.repositoryId, 'out', new Date(deps.now()))
          const settled = await settleIndexes(env, tx)
          await noted(ctx, tx, 'code_index.removed', params.repositoryId, { files })
          return settled
        }),
    },
    'codeIndex.search': codeSearchHandler(deps),
  }
}

const NONE: ReadonlySet<HostedCodeState> = new Set(['off', 'over_limit'])
