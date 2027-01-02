/**
 * The routes of "Are we affected?" (SCN-4, `PACKAGE_ANSWER_ROUTES`; docs/cloud/are-we-affected.md). Every member asks, Editors and above mark versions, have a
 * repository read now and start a repair. Behind `cloud.findings`; an agent repairs only where threads may start from outside (`cloud.start_outside`) too. What
 * somebody sees is about the repositories that are open to them.
 */
import type { OrgTx } from '@nexgile/db'
import type { PACKAGE_ANSWER_ROUTES, PackageRepository } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { slugForFile } from '../../modules/orgs/file-name.ts'
import { batchesEnv, startsOutside } from '../batches/env.ts'
import { shownBatches } from '../batches/store.ts'
import { mayOpenRepository, type OpenRepositories, openOf } from '../findings/access.ts'
import { byWhom } from '../findings/take.ts'
import { actorOf, personOf } from '../findings/who.ts'
import { answer } from './answer.ts'
import { CYCLONEDX_TYPE } from './cyclonedx.ts'
import { packagesEnv } from './env.ts'
import { placeFile, placesFile, placesToSend } from './files.ts'
import { beginReading } from './jobs.ts'
import { markVersion, overview, placeFor, readNow, repositories, repositoriesRead, repositoryShown, unmarkVersion } from './overview.ts'
import { repairPackages } from './repair.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const QUESTIONS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
/** Each asks the Git host. */
const READINGS: RateLimitRule[] = [{ key: 'user', limit: 30, windowSeconds: 600 }, { key: 'org', limit: 60, windowSeconds: 3600 }]
const FILES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 600 }

const READ = { action: 'security.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const WRITE = { action: 'security.write', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own security.* audit rows in the transaction of the change (none when nothing changed)' } as const
const FILE_ROWS = { none: 'security.packages_exported is recorded with the number of repositories in the file' } as const

export function packageAnswerHandlers(deps: AppDeps): Handlers<typeof PACKAGE_ANSWER_ROUTES> {
  const env = packagesEnv(deps)
  const batches = batchesEnv(deps)
  const may = (ctx: RequestContext, action: 'security.write' | 'security.manage') => memberAllows(ctx.org!.standing, action)
  const mayRepair = (ctx: RequestContext): boolean => ctx.principal.kind === 'user' && may(ctx, 'security.write') && startsOutside(deps, ctx.org!.orgId, personOf(ctx)!)

  async function inOrg<T>(ctx: RequestContext, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> {
    const userId = personOf(ctx)
    return deps.db.withOrg(ctx.org!.orgId, work, { ...(userId ? { userId } : {}), name })
  }
  /** Of every repository whose packages are read, also of those in which nothing was found. */
  async function openHere(ctx: RequestContext): Promise<OpenRepositories> {
    const ids = await inOrg(ctx, 'security.packages_repositories', repositoriesRead)
    return openOf(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, ids)
  }
  const shown = async (ctx: RequestContext, repositoryId: string): Promise<PackageRepository> => {
    const open = await openOf(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, [repositoryId])
    return inOrg(ctx, 'security.packages_repository', (tx) => repositoryShown(tx, open, new Date(deps.now()), repositoryId))
  }
  /** The repository of a place that is open to them. */
  const openPlace = async (ctx: RequestContext, placeId: string) => {
    const every: OpenRepositories = { ids: null, problem: null }
    const place = await inOrg(ctx, 'security.packages_place', (tx) => placeFor(tx, every, placeId))
    if (!(await mayOpenRepository(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, place.repositoryId))) throw new ApiError('not_found')
    return place
  }
  const exported = (ctx: RequestContext, tx: OrgTx, count: number) =>
    env.findings.audit.record({ action: 'security.packages_exported', orgId: tx.orgId, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { repositories: count }, ...byWhom(actorOf(ctx)) }, tx)
  const asFile = (ctx: RequestContext): void => {
    ctx.responseHeaders.set('Cache-Control', 'private, no-store')
    ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
  }

  return {
    'security.packages.get': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx) {
        const open = await openHere(ctx)
        return inOrg(ctx, 'security.packages_overview', async (tx) => {
          const shown = await overview(tx, open, { now: new Date(deps.now()), isOn: deps.config.advisoriesUrl !== null, isManager: may(ctx, 'security.manage'), mayMark: may(ctx, 'security.write'), mayRepair: mayRepair(ctx) })
          if (shown.waiting > 0) await beginReading(env, tx)
          return shown
        })
      },
    },
    'security.packages.ask': {
      authz: READ, rateLimit: QUESTIONS, audit: null,
      async handle(ctx, { query }) {
        const open = await openHere(ctx)
        return inOrg(ctx, 'security.packages_ask', (tx) => answer(tx, query, open, { isManager: may(ctx, 'security.manage'), mayRepair: mayRepair(ctx) }))
      },
    },
    'security.packages.repositories': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const open = await openHere(ctx)
        return inOrg(ctx, 'security.packages_repositories_page', (tx) => repositories(tx, open, new Date(deps.now()), query))
      },
    },
    'security.packages.repair': {
      authz: WRITE, rateLimit: STARTS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body }) {
        if (!mayRepair(ctx)) throw new ApiError('feature_disabled', 'Agents do not start from here in this organisation.', { details: { flag: 'cloud.start_outside' } })
        const open = await openHere(ctx)
        const id = await repairPackages(batches, orgId, actorOf(ctx), open, body)
        const [one] = await inOrg(ctx, 'security.packages_batch', (tx) => shownBatches(tx, open, { userId: personOf(ctx), publicUrl: deps.config.publicOrigin, mayStop: true }, { id }))
        if (!one) throw new ApiError('not_found')
        return one
      },
    },
    'security.packages.mark': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body }) {
        if (!(await mayOpenRepository(deps, { orgId, userId: personOf(ctx) }, body.repositoryId))) throw new ApiError('not_found')
        await inOrg(ctx, 'security.packages_mark', (tx) => markVersion(env, tx, actorOf(ctx), body))
        return shown(ctx, body.repositoryId)
      },
    },
    'security.packages.unmark': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { placeId } }) {
        const place = await openPlace(ctx, placeId)
        // The default branch is always read
        if (place.kind === 'main') throw new ApiError('not_found')
        await inOrg(ctx, 'security.packages_unmark', (tx) => unmarkVersion(env, tx, actorOf(ctx), placeId))
      },
    },
    'security.packages.read': {
      authz: WRITE, rateLimit: READINGS, audit: { none: 'reads what the Git host has, as every day; what it changes in the list of findings has its own rows' },
      async handle(ctx, { params: { placeId } }) {
        const { repositoryId } = await openPlace(ctx, placeId)
        await inOrg(ctx, 'security.packages_read_now', (tx) => readNow(env, tx, placeId))
        return shown(ctx, repositoryId)
      },
    },
    'security.packages.file': {
      authz: READ, rateLimit: FILES, audit: FILE_ROWS,
      async handle(ctx, { params: { orgId, placeId } }) {
        await openPlace(ctx, placeId)
        const { body, fileName } = await placeFile(deps.db, orgId, placeId, new Date(deps.now()))
        await inOrg(ctx, 'security.packages_exported', (tx) => exported(ctx, tx, 1))
        asFile(ctx)
        return { body, contentType: CYCLONEDX_TYPE, fileName }
      },
    },
    'security.packages.files': {
      authz: READ, rateLimit: FILES, audit: FILE_ROWS,
      async handle(ctx, { params: { orgId }, query }) {
        const open = await openHere(ctx)
        const { ids, slug } = await inOrg(ctx, 'security.packages_exported', async (tx) => {
          const places = await placesToSend(tx, open, query.marked === 'true')
          if (places.length === 0) throw new ApiError('conflict', 'No repository was read yet.', { details: { reason: 'not_read' } })
          await exported(ctx, tx, places.length)
          return { ids: places.map(({ id }) => id), slug: await slugForFile(tx) }
        })
        asFile(ctx)
        return { body: placesFile(deps.db, orgId, ids, new Date(deps.now())), contentType: 'application/zip', fileName: `${slug}-packages-${new Date(deps.now()).toISOString().slice(0, 10)}.zip` }
      },
    },
  }
}
