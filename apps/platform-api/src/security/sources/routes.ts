/**
 * The routes of the other scanners and of "Repair in groups" (SCN-3, `FINDING_SOURCE_ROUTES`; docs/cloud/other-scanners.md). Every member reads, Editors and
 * above let one be read now and start a repair, Owners and Admins say which scanners there are. Behind `cloud.findings`, as the list itself; an agent repairs
 * only where threads may start from outside (`cloud.start_outside`) too. What somebody sees is about the repositories that are open to them.
 */
import type { OrgTx } from '@nexgile/db'
import type { FINDING_SOURCE_ROUTES, FindingSource, FindingSourceProject, RepairBatch } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { batchesEnv, startsOutside } from '../batches/env.ts'
import { offer, startBatch, stopBatch } from '../batches/run.ts'
import { shownBatches } from '../batches/store.ts'
import { mayOpenRepository, type OpenRepositories, openOf, openRepositories } from '../findings/access.ts'
import { actorOf, personOf } from '../findings/who.ts'
import { sourcesEnv } from './readers.ts'
import { addSource, changeSource, readNow, removeSource, setProject, shownProjects, shownSources, type SourceServiceEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each asks a server with a key that somebody typed. */
const KEYS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 600 }
const READINGS: RateLimitRule[] = [{ key: 'user', limit: 30, windowSeconds: 600 }, { key: 'org', limit: 60, windowSeconds: 3600 }]
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }

const READ = { action: 'security.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const WRITE = { action: 'security.write', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const MANAGE = { action: 'security.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own security.* audit rows in the transaction of the change (none when nothing changed)' } as const

export function findingSourceHandlers(deps: AppDeps): Handlers<typeof FINDING_SOURCE_ROUTES> {
  const env: SourceServiceEnv = { ...sourcesEnv(deps), encrypt: (tx, context, value) => deps.keys.encryptForOrg(tx, context, value) }
  const batches = batchesEnv(deps)
  const may = (ctx: RequestContext, action: 'security.write' | 'security.manage') => memberAllows(ctx.org!.standing, action)

  /** The projects of repositories that are open to whoever asks: also of those in which nothing was found yet. */
  async function openHere(ctx: RequestContext, sourceId?: string): Promise<OpenRepositories> {
    const [orgId, userId] = [ctx.org!.orgId, personOf(ctx)]
    const ids = await deps.db.withOrg(
      orgId,
      (tx) => tx.named('security.source_repositories')<{ id: string }>`
        select distinct repository_id as id from security_source_projects where org_id = ${tx.orgId} and repository_id is not null ${sourceId ? tx.fragment`and source_id = ${sourceId}` : tx.fragment``}`,
      { name: 'security.source_repositories' },
    )
    return openOf(deps, { orgId, userId }, ids.map(({ id }) => id))
  }
  async function inOrg<T>(ctx: RequestContext, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> {
    const userId = personOf(ctx)
    return deps.db.withOrg(ctx.org!.orgId, work, { ...(userId ? { userId } : {}), name })
  }
  async function sources(ctx: RequestContext, id?: string): Promise<FindingSource[]> {
    const open = await openHere(ctx, id)
    return inOrg(ctx, 'security.sources', (tx) => shownSources(tx, new Date(deps.now()), { open, mayManage: may(ctx, 'security.manage') }, id))
  }
  async function source(ctx: RequestContext, id: string): Promise<FindingSource> {
    const [one] = await sources(ctx, id)
    if (!one) throw new ApiError('not_found')
    return one
  }
  const mayStart = (ctx: RequestContext): boolean => ctx.principal.kind === 'user' && may(ctx, 'security.write') && startsOutside(deps, ctx.org!.orgId, personOf(ctx)!)
  async function shown(ctx: RequestContext, which: Parameters<typeof shownBatches>[3]): Promise<RepairBatch[]> {
    const [orgId, userId] = [ctx.org!.orgId, personOf(ctx)]
    const open = await openRepositories(deps, { orgId, userId })
    return inOrg(ctx, 'security.batches', (tx) => shownBatches(tx, open, { userId, publicUrl: deps.config.publicOrigin, mayStop: may(ctx, 'security.write') }, which))
  }
  async function batch(ctx: RequestContext, id: string): Promise<RepairBatch> {
    const [one] = await shown(ctx, { id })
    if (!one) throw new ApiError('not_found')
    return one
  }

  return {
    'security.sources.list': { authz: READ, rateLimit: READS, audit: null, handle: async (ctx) => ({ items: await sources(ctx), mayManage: may(ctx, 'security.manage'), mayRead: may(ctx, 'security.write') }) },
    'security.sources.add': { authz: MANAGE, rateLimit: KEYS, audit: OWN_ROWS, handle: async (ctx, { params, body }) => source(ctx, await addSource(env, params.orgId, actorOf(ctx), body)) },
    'security.sources.change': {
      authz: MANAGE, rateLimit: KEYS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, sourceId }, body }) {
        await changeSource(env, orgId, actorOf(ctx), sourceId, body)
        return source(ctx, sourceId)
      },
    },
    'security.sources.remove': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params }) => void (await removeSource(env, params.orgId, actorOf(ctx), params.sourceId)) },
    'security.sources.read': {
      authz: WRITE, rateLimit: READINGS, audit: { none: 'reads what the scanner has, as every hour; what it changes in the list has its own rows' },
      async handle(ctx, { params: { orgId, sourceId } }) {
        await readNow(env, orgId, sourceId)
        return source(ctx, sourceId)
      },
    },
    'security.sources.projects': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { params: { sourceId }, query }) {
        const open = await openHere(ctx, sourceId)
        return inOrg(ctx, 'security.source_projects', (tx) => shownProjects(tx, { open, mayManage: may(ctx, 'security.manage') }, sourceId, query))
      },
    },
    'security.sources.project': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, sourceId, projectId }, body }): Promise<FindingSourceProject> {
        const person = { orgId, userId: personOf(ctx) }
        const see = async () => (await inOrg(ctx, 'security.source_project', async (tx) => shownProjects(tx, { open, mayManage: true }, sourceId, { limit: 1, id: projectId }))).items[0]
        let open = await openHere(ctx, sourceId)
        // a project of a repository that is not open to them is not there for them, and none is given such a repository
        if (!(await see())) throw new ApiError('not_found')
        if (body.repositoryId && !(await mayOpenRepository(deps, person, body.repositoryId))) {
          throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.repositoryId', message: 'is not a repository that is open to you' }] })
        }
        await setProject(env, orgId, actorOf(ctx), sourceId, projectId, body)
        open = await openHere(ctx, sourceId)
        const now = await see()
        if (!now) throw new ApiError('not_found')
        return now
      },
    },
    'security.batches.offer': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const open = await openRepositories(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) })
        return inOrg(ctx, 'security.batches.offer', (tx) => offer(tx, open, query, mayStart(ctx)))
      },
    },
    'security.batches.list': { authz: READ, rateLimit: READS, audit: null, handle: async (ctx, { query }) => ({ items: await shown(ctx, { area: query.area }) }) },
    'security.batches.start': {
      authz: WRITE, rateLimit: STARTS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body }) {
        if (!mayStart(ctx)) throw new ApiError('feature_disabled', 'Agents do not start from here in this organisation.', { details: { flag: 'cloud.start_outside' } })
        const open = await openRepositories(deps, { orgId, userId: personOf(ctx) })
        return batch(ctx, await startBatch(batches, orgId, actorOf(ctx), open, body))
      },
    },
    'security.batches.stop': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, batchId } }) {
        await batch(ctx, batchId)
        await stopBatch(batches, orgId, actorOf(ctx), batchId)
        return batch(ctx, batchId)
      },
    },
  }
}
