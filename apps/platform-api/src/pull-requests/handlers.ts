/**
 * The routes of the list and the page of pull requests (schemas: `@nexgile/platform-client` schemas/pull-requests.ts; docs/cloud/read-pull-requests.md). Every member
 * reads (`repo.list`), also Viewers. Whoever may not open the repository at its Git host gets the same 404 as for one that is not there (access.ts). Nothing here
 * writes to a Git host.
 *
 * The explanation costs money, so only somebody who may start agents has it written (`cowork.threads.start`); a Viewer reads what is there.
 */
import type { OrgTx } from '@nexgile/db'
import { PULL_REQUEST_LIMITS, type ROUTES } from '@nexgile/platform-client'
import { isServiceToken, memberIdOf } from '../authz/authorize.ts'
import { memberAllows } from '../authz/policy.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { filesSwitchOf } from '../specs/repo-sync/hosts.ts'
import { mayRead, openRepositories } from './access.ts'
import { pullRequestAt } from './address.ts'
import { pullRequestsEnv, type PullRequestsEnv } from './env.ts'
import { explanationView, isForgotten, NOTHING_YET, orderExplanation } from './explain/run.ts'
import { askFor, explanationsOf } from './explain/store.ts'
import { orderLook, providersOf } from './jobs.ts'
import { ownAccounts, type OwnAccounts } from './people.ts'
import { headMoved, notThere, PullRequestReader, type Change } from './read.ts'
import * as store from './store.ts'
import { entryView, fileView, knownView, lookView, pageView, searchIn } from './views.ts'

type Routes = typeof ROUTES
type PullRequestRouteId = Extract<keyof Routes, `pullRequests.${string}`>
type One = { orgId: string; repositoryId: string; number: number }

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each may ask the Git host for a whole difference. */
const CHANGES: RateLimitRule = { key: 'user', limit: 180, windowSeconds: 60 }
const LOOKS: RateLimitRule = { key: 'user', limit: 12, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each asks a model. */
const EXPLAINS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const encodeCursor = (sort: string, row: store.EntryRow): string => Buffer.from(JSON.stringify([sort, row.sortValue, row.id]), 'utf8').toString('base64url')
function decodeCursor(sort: string, cursor: string | undefined): store.Wanted['after'] {
  if (cursor === undefined) return undefined
  try {
    const [of, value, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (of === sort && typeof value === 'string' && /^-?[\d.]{1,30}(?:e[+-]?\d{1,3})?$/.test(value) && typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return { value, id }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

export function pullRequestHandlers(deps: AppDeps, env: PullRequestsEnv = pullRequestsEnv(deps)): { [Id in PullRequestRouteId]: HandlerDef<Routes[Id]> } {
  const reader = new PullRequestReader(env)
  /** The person who asks; null: a service token. */
  const asker = (ctx: RequestContext): string | null => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal)
  }
  const inOrg = <T>(orgId: string, userId: string | null, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> =>
    deps.db.withOrg(orgId, run, { name: `pull_requests.${name}`, ...(userId ? { userId } : {}) })
  const accountsOf = (tx: OrgTx, userId: string | null): Promise<OwnAccounts> => (userId ? ownAccounts(tx, userId, env.gitHubUrl) : Promise.resolve({ accounts: [], unknownAt: [] }))

  /** The repository, when the person may open it; else 404. */
  const repositoryOf = async (ctx: RequestContext, params: { orgId: string; repositoryId: string }): Promise<store.RepositoryRow> => {
    const userId = asker(ctx)
    if (!(await mayRead(env, { orgId: params.orgId, userId }, params.repositoryId))) throw notThere()
    const repository = await inOrg(params.orgId, userId, 'repository', (tx) => store.repositoryById(tx, params.repositoryId, env.gitHubUrl))
    if (!repository) throw notThere()
    const flag = filesSwitchOf(repository.provider)
    if (flag && !env.isHostOn(params.orgId, repository.provider)) throw new ApiError('feature_disabled', 'Reading repositories of this Git host is switched off for now.', { details: { flag } })
    return repository
  }
  const lookNow = async (orgId: string, userId: string | null, open: readonly string[] | null) =>
    lookView(await inOrg(orgId, userId, 'look', (tx) => store.lookOf(tx, providersOf(env, orgId), new Date(env.now()))), open)

  const mayExplain = (ctx: RequestContext): boolean => ctx.principal.kind === 'user' && ctx.org !== undefined && memberAllows(ctx.org.standing, 'cowork.threads.start')

  const read = { authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const changes = { ...read, rateLimit: CHANGES } as const

  return {
    'pullRequests.list': {
      ...read,
      async handle(ctx, { params: { orgId }, query }) {
        const userId = asker(ctx)
        const after = decodeCursor(query.sort, query.cursor)
        // the first page has the host asked when what is known is old; the next ones belong to it
        if (!after) await inOrg(orgId, userId, 'order', (tx) => orderLook(env, tx, false))
        const open = await openRepositories(env, { orgId, userId }, () => inOrg(orgId, userId, 'in_list', store.repositoriesInList))
        const { rows, counted, own } = await inOrg(orgId, userId, 'list', async (tx) => {
          const own = await accountsOf(tx, userId)
          const who: store.Whose = { accounts: own.accounts, userId, open: open.ids, providers: providersOf(env, orgId), gitHubUrl: env.gitHubUrl, botLogin: env.botLogin }
          const { view, repositoryId, query: words, checks, review, sort } = query
          const filter = { ...(repositoryId ? { repositoryId } : {}), ...(words ? { query: words } : {}), ...(checks ? { checks } : {}), ...(review ? { review } : {}) }
          return { own, rows: await store.listOpen(tx, who, { view, sort, ...filter, ...(after ? { after } : {}), limit: PULL_REQUEST_LIMITS.perPage + 1 }), counted: await store.countOpen(tx, who, filter) }
        })
        const page = rows.slice(0, PULL_REQUEST_LIMITS.perPage)
        return {
          items: page.map(entryView), nextCursor: rows.length > page.length ? encodeCursor(query.sort, page.at(-1)!) : null, counts: counted.counts,
          repositories: counted.repositories, look: await lookNow(orgId, userId, open.ids), unknownAt: own.unknownAt, hidden: open.hidden,
        }
      },
    },

    'pullRequests.look': {
      ...read, rateLimit: LOOKS, audit: { none: 'it reads the Git hosts once more, and changes nothing that a person made' },
      async handle(ctx, { params: { orgId } }) {
        const userId = asker(ctx)
        await inOrg(orgId, userId, 'order', (tx) => orderLook(env, tx, true))
        const open = await openRepositories(env, { orgId, userId }, () => inOrg(orgId, userId, 'in_list', store.repositoriesInList))
        return { look: await lookNow(orgId, userId, open.ids) }
      },
    },

    'pullRequests.find': {
      ...read,
      async handle(ctx, { params: { orgId }, query }) {
        const userId = asker(ctx)
        const said = pullRequestAt(query.url)
        if (!said) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.url', message: 'is not the address of a pull request' }] })
        const found = await inOrg(orgId, userId, 'by_address', (tx) => store.repositoriesAt(tx, said.repositories, env.gitHubUrl))
        for (const repository of found) if (await mayRead(env, { orgId, userId }, repository.id)) return { repositoryId: repository.id, number: said.number }
        throw notThere()
      },
    },

    'pullRequests.get': {
      ...read,
      async handle(ctx, { params }: { params: One }) {
        const userId = asker(ctx)
        const repository = await repositoryOf(ctx, params)
        const shown = await reader.request(params.orgId, repository, params.number)
        return inOrg(params.orgId, userId, 'get', async (tx) => {
          const { accounts } = await accountsOf(tx, userId)
          return { ...pageView(repository, shown, { accounts, agent: await store.agentOf(tx, shown.row.id, env.botLogin) }), may: { explain: mayExplain(ctx) && env.isAiOn(params.orgId) } }
        })
      },
    },

    'pullRequests.commits': {
      ...changes,
      async handle(ctx, { params, query }) {
        const { commits, isMore, known } = await reader.commits(params.orgId, await repositoryOf(ctx, params), params.number, query.head)
        return { isMore, known: knownView(known), commits: commits.map((c) => ({ sha: c.sha, title: store.kept(c.title, 1_000), author: c.author && store.kept(c.author, 320), at: c.at !== null && Number.isFinite(Date.parse(c.at)) ? new Date(c.at).toISOString() : null })) }
      },
    },

    'pullRequests.files': {
      ...changes,
      async handle(ctx, { params, query }) {
        const userId = asker(ctx)
        const { files, groups, isMore, known, row } = await reader.files(params.orgId, await repositoryOf(ctx, params), params.number, query.head)
        const mine = userId ? await inOrg(params.orgId, userId, 'read_files', (tx) => store.readDigests(tx, row.id, userId)) : new Map<string, string>()
        return { head: query.head, isMore, groups, known: knownView(known), files: files.map((f) => fileView(f, mine)) }
      },
    },

    'pullRequests.differences': {
      ...changes,
      async handle(ctx, { params, query }) {
        const { files } = await reader.differences(params.orgId, await repositoryOf(ctx, params), params.number, query.head)
        return { head: query.head, files: query.files.flatMap((file) => (files[file] ? [{ file, path: files[file].path, difference: files[file].patch, isCut: files[file].isCut }] : [])) }
      },
    },

    'pullRequests.search': {
      ...changes,
      async handle(ctx, { params, query }) {
        const { files } = await reader.differences(params.orgId, await repositoryOf(ctx, params), params.number, query.head)
        return { head: query.head, ...searchIn(files, query.q) }
      },
    },

    'pullRequests.picture': {
      ...changes,
      async handle(ctx, { params, query }) {
        const { bytes, type } = await reader.picture(params.orgId, await repositoryOf(ctx, params), params.number, query.head, query.file, query.side)
        return { contentType: type, body: bytes }
      },
    },

    'pullRequests.explanation': {
      ...changes, rateLimit: READS,
      async handle(ctx, { params, query }) {
        const repository = await repositoryOf(ctx, params)
        const { row } = await reader.at(params.orgId, repository, params.number, query.head)
        const rows = await inOrg(params.orgId, asker(ctx), 'explanation', async (tx) => {
          const found = await explanationsOf(tx, row.id, query.head)
          // the program that wrote it is gone: whoever looks has another one go on
          if (found.here && isForgotten(found.here, env.now())) await orderExplanation(env, params.orgId, found.here.id, new Date(env.now()), tx)
          return found
        })
        let files: Change[] | null = null
        // where the lines of an older one stand now; while the host is away nobody knows
        if (!rows.here?.content && rows.before) files = await reader.differences(params.orgId, repository, params.number, query.head).then((c) => c.files, () => null)
        return { explanation: explanationView(rows, files) }
      },
    },

    'pullRequests.explain': {
      ...read, authz: { action: 'cowork.threads.start', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: EXPLAINS,
      audit: { none: 'the handler writes the audit row in the transaction that orders the explanation; whoever comes second orders nothing' },
      async handle(ctx, { params, body }) {
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        const { orgId } = params
        const { userId } = ctx.principal
        const repository = await repositoryOf(ctx, params)
        if (!env.isAiOn(orgId)) throw new ApiError('feature_disabled', 'This organisation does not use AI.', { details: { flag: 'cloud.ai' } })
        const { row, request } = await reader.at(orgId, repository, params.number, body.head)
        if (request.headSha !== body.head) throw headMoved(request.headSha)
        // nothing is kept of it: with a model it is written the next time somebody opens the page
        if (!(await env.models.of(orgId, null, userId))) return { explanation: { ...NOTHING_YET, state: 'failed' as const, problem: 'no_model' as const } }
        const rows = await inOrg(orgId, userId, 'explain', async (tx) => {
          const { id, isAsked } = await askFor(tx, row.id, body.head, { userId, isAgain: body.isAgain, at: new Date(env.now()) })
          if (isAsked) {
            await orderExplanation(env, orgId, id, new Date(env.now()), tx)
            await deps.auditSink.record({
              action: 'review.explanation_requested', orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: repository.id }, outcome: 'success',
              details: { pr_number: params.number, again: body.isAgain }, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512).toWellFormed() ?? null, requestId: ctx.requestId,
            }, tx)
          }
          return explanationsOf(tx, row.id, body.head)
        })
        return { explanation: explanationView(rows, null) }
      },
    },

    'pullRequests.readFiles': {
      ...read, rateLimit: WRITES, audit: { none: 'which files somebody has read is their own note, and nobody else sees it' },
      async handle(ctx, { params, body }) {
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        const { userId } = ctx.principal
        const { files, row } = await reader.files(params.orgId, await repositoryOf(ctx, params), params.number, body.head)
        const known = new Map(files.map((f) => [f.path, f.digest]))
        const wrong = body.files.findIndex((f) => known.get(f.path) !== f.digest)
        if (wrong >= 0) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.files.${wrong}`, message: 'is not a changed file of this commit' }] })
        const mine = await inOrg(params.orgId, userId, 'mark_files', async (tx) => {
          await store.markFiles(tx, row.id, userId, body.files, body.isRead, new Date(env.now()))
          return store.readDigests(tx, row.id, userId)
        })
        return { read: files.filter((f) => mine.get(f.path) === f.digest).length }
      },
    },
  }
}
