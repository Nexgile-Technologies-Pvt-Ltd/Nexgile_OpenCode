/**
 * The routes of the page Searches (SCN-2, `CODE_SEARCH_ROUTES`; docs/cloud/code-searches.md). Every member reads, Editors and above start, stop and let go on, Owners
 * and Admins say what is searched by itself. Whether somebody may open a repository is asked first (findings/access.ts), outside a transaction, because the Git host may be asked; one
 * that they may not open is answered as one that is not there. Behind `cloud.weakness_search`.
 */
import type { OrgTx } from '@nexgile/db'
import type { CODE_SEARCH_ROUTES } from '@nexgile/platform-client'
import { isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { auditActor } from '../../audit/route-hook.ts'
import { actsAsPerson } from '../../http/acting.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { mayOpenRepository, openOf } from '../findings/access.ts'
import type { FindingActor } from '../findings/types.ts'
import { searchEnv } from './env.ts'
import { type Estimate, estimateSearch } from './estimate.ts'
import { continueSearch, saySettings, searchedRepository, searchesOf, searchHeld, startSearch, stopSearch } from './service.ts'
import { listSearches, readSearch, searchedRepositories, type SearchRow } from './store.ts'
import { type Looker, numbersOf, rowOf, searchJson } from './view.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each of them asks the Git host for the files of the repository. */
const HOST_READS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** The start of a search does not wait longer than this for its estimate. */
const ESTIMATE_MS = 8_000

const READ = { action: 'security.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const WRITE = { action: 'security.write', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const MANAGE = { action: 'security.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own code_search.* audit rows in the transaction of the change (none when nothing changed)' } as const

const personOf = ({ principal }: RequestContext): string | null => (isServiceToken(principal) ? null : memberIdOf(principal))
const actorOf = (ctx: RequestContext): FindingActor => {
  const { actorType, actorId } = auditActor(ctx.principal)
  return { userId: personOf(ctx), audit: { type: actorType, id: actorId }, meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null } }
}

interface Cursor {
  at: string
  id: string
}
const cursorOf = (row: SearchRow): string => Buffer.from(JSON.stringify({ at: row.createdAt.toISOString(), id: row.id } satisfies Cursor)).toString('base64url')
function readCursor(cursor: string): { at: Date; id: string } {
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Cursor
    if (isMoment(c.at) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(c.id)) return { at: new Date(c.at), id: c.id }
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that this list gave' }] })
}

export function codeSearchHandlers(deps: AppDeps): Handlers<typeof CODE_SEARCH_ROUTES> {
  const env = searchEnv(deps)
  const looker = (ctx: RequestContext): Looker & { mayManage: boolean } => ({
    mayWrite: memberAllows(ctx.org!.standing, 'security.write'), mayManage: actsAsPerson(ctx) && memberAllows(ctx.org!.standing, 'security.manage'), now: deps.now(),
  })
  const inOrg = <T>(ctx: RequestContext, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const userId = personOf(ctx)
    return deps.db.withOrg(ctx.org!.orgId, work, { ...(userId ? { userId } : {}), name })
  }
  async function mustOpen(ctx: RequestContext, repositoryId: string): Promise<void> {
    if (!(await mayOpenRepository(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, repositoryId))) throw new ApiError('not_found', 'The repository was not found.')
  }
  /** The search, when the person may open its repository. */
  async function open(ctx: RequestContext, id: string): Promise<SearchRow> {
    const row = await inOrg(ctx, 'codeSearches.open', (tx) => readSearch(tx, id))
    const none = new ApiError('not_found', 'The search was not found.')
    if (!row || !(await mayOpenRepository(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, row.repositoryId))) throw none
    return row
  }
  async function change(ctx: RequestContext, id: string, name: string, work: (tx: OrgTx, row: SearchRow) => Promise<void>) {
    await open(ctx, id)
    return inOrg(ctx, name, async (tx) => {
      const row = await searchHeld(tx, id)
      await searchedRepository(tx, row.repositoryId)
      await work(tx, row)
      return searchJson(tx, (await readSearch(tx, id))!, looker(ctx))
    })
  }

  return {
    'codeSearches.list': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { params: { orgId }, query: { limit, cursor, repositoryId, search } }) {
        const before = cursor === undefined ? null : readCursor(cursor)
        const searched = repositoryId ? [repositoryId] : await inOrg(ctx, 'codeSearches.repositories', searchedRepositories)
        const { ids } = await openOf(deps, { orgId, userId: personOf(ctx) }, searched)
        return inOrg(ctx, 'codeSearches.list', async (tx) => {
          const rows = await listSearches(tx, { ...(repositoryId ? { repositoryId } : {}), ...(search ? { search } : {}), open: ids, limit: limit + 1, before })
          const shown = rows.slice(0, limit)
          const numbers = await numbersOf(tx, shown.map((row) => row.id))
          return { items: shown.map((row) => rowOf(row, numbers.get(row.id)!, looker(ctx))), nextCursor: rows.length > limit ? cursorOf(shown.at(-1)!) : null }
        })
      },
    },
    'codeSearches.of': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { params: { repositoryId } }) {
        await mustOpen(ctx, repositoryId)
        return inOrg(ctx, 'codeSearches.of', (tx) => searchesOf(env, tx, repositoryId, looker(ctx)))
      },
    },
    'codeSearches.settings': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { repositoryId, search }, body }) {
        await mustOpen(ctx, repositoryId)
        return inOrg(ctx, 'codeSearches.settings', (tx) => saySettings(env, tx, actorOf(ctx), repositoryId, search, body))
      },
    },
    'codeSearches.estimate': {
      authz: WRITE, rateLimit: HOST_READS, audit: { none: 'changes nothing' },
      async handle(ctx, { params: { orgId }, body: { repositoryId, search, scope, branch } }) {
        await mustOpen(ctx, repositoryId)
        const repository = await inOrg(ctx, 'codeSearches.repository', (tx) => searchedRepository(tx, repositoryId))
        const chosen = branch ?? repository.defaultBranch
        if (!chosen) throw new ApiError('conflict', 'The repository has no branch to search yet.', { details: { reason: 'no_branch' } })
        const { head: _, base: __, ...estimate } = await estimateSearch(env, orgId, { repository, search, scope, branch: chosen })
        return estimate
      },
    },
    'codeSearches.start': {
      authz: WRITE, rateLimit: HOST_READS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body: { repositoryId, search, scope, branch, limitUsd } }) {
        await mustOpen(ctx, repositoryId)
        const repository = await inOrg(ctx, 'codeSearches.repository', (tx) => searchedRepository(tx, repositoryId))
        const chosen = branch ?? repository.defaultBranch
        // a branch that is not there is refused now; a host that is slow does not hold the search up
        const estimate: Estimate | null = chosen ? await Promise.race([estimateSearch(env, orgId, { repository, search, scope, branch: chosen }), Bun.sleep(ESTIMATE_MS).then(() => null)]) : null
        return inOrg(ctx, 'codeSearches.start', async (tx) => {
          const actor = actorOf(ctx)
          const { id } = await startSearch(env, tx, actor, { repositoryId, search, scope, branch: branch ?? null, limitUsd, trigger: actor.userId === null ? 'token' : 'person', estimateUsd: estimate?.usd ?? null })
          return searchJson(tx, (await readSearch(tx, id))!, looker(ctx))
        })
      },
    },
    'codeSearches.get': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { params: { searchId } }) {
        await open(ctx, searchId)
        return inOrg(ctx, 'codeSearches.get', async (tx) => {
          const row = await readSearch(tx, searchId)
          if (!row) throw new ApiError('not_found', 'The search was not found.')
          await searchedRepository(tx, row.repositoryId)
          return searchJson(tx, row, looker(ctx))
        })
      },
    },
    'codeSearches.stop': { authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => change(ctx, params.searchId, 'codeSearches.stop', (tx, row) => stopSearch(env, tx, actorOf(ctx), row)) },
    'codeSearches.continue': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => change(ctx, params.searchId, 'codeSearches.continue', (tx, row) => continueSearch(env, tx, actorOf(ctx), row, body.limitUsd ?? null)),
    },
  }
}
