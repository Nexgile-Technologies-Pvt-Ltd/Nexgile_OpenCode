/**
 * The addresses of environments (MCH-3, docs/cloud/environments.md, packages/platform-client `schemas/environments.ts`).
 *
 * Every member sees which environments there are, how old their builds are, how long they took and how large they are (`environment.read`). Adding,
 * changing, building and stopping need `environment.manage`. What a build printed, what the files say and why a step failed is code of the
 * repositories: it needs `environment.manage` too, and, where the Git host decides who may read a repository, that all of the environment's are
 * open to the person. So these two routes ask before they open their transaction.
 * What changed between two builds is the same: `environments.compare` asks both too.
 *
 * Each change writes its audit row in its own transaction (service.ts). A running build is looked after by the jobs (jobs.ts), never by a request.
 */
import type { OrgTx } from '@nexgile/db'
import type { ROUTES } from '@nexgile/platform-client'
import { auditActor } from '../audit/route-hook.ts'
import { memberIdOf, isServiceToken } from '../authz/authorize.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { mayOpenRepositories } from '../security/findings/access.ts'
import { compareBuilds } from './compare.ts'
import { environmentsEnvOf } from './env.ts'
import { buildNow, createEnvironment, deleteEnvironment, pinBuild, stopBuild, unpinBuild, updateEnvironment, type EnvironmentActor } from './service.ts'
import { listBuildRows, listEnvironmentRows, readBuildOfNumber, readEnvironmentRow, readLog, repositoriesOfEnvironments, type BuildRow, type EnvironmentRow } from './store.ts'
import { buildJson, detailsJson, environmentsJson, namesOf } from './view.ts'

type Routes = typeof ROUTES
type EnvironmentRouteId = Extract<keyof Routes, `environments.${string}`>

const OWN_AUDIT = 'environments/service.ts writes environment.created, .updated, .deleted, .build_started, .build_stopped, .version_pinned and .version_unpinned in the transaction of the change'

/** The page asks again every few seconds while something is built. */
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const LOG_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A build takes a machine for minutes. */
const BUILDS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3_600 }

function byOf(ctx: RequestContext): EnvironmentActor {
  const userId = memberIdOf(ctx.principal)
  if (!userId) throw new ApiError('unauthenticated')
  const { actorType: type, actorId: id } = auditActor(ctx.principal)
  return { userId, actor: { type, id }, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null }
}

function txOf(ctx: RequestContext): OrgTx {
  if (!ctx.org?.tx) throw new Error(`route ${ctx.route.id} has no transaction`)
  return ctx.org.tx
}

const notOpen = (message: string) => new ApiError('forbidden', message, { details: { reason: 'repository_not_open' } })

/** The position of a list of builds: the number of the last one that was shown. */
const cursorOf = (number: number): string => Buffer.from(`b${number}`, 'utf8').toString('base64url')
function numberOf(cursor: string | undefined): number | null {
  if (cursor === undefined) return null
  const m = /^b([1-9]\d{0,9})$/.exec(/^[A-Za-z0-9_-]{1,40}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : '')
  if (!m || Number(m[1]) > 2_147_483_647) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return Number(m[1])
}

export function environmentHandlers(deps: AppDeps): { [K in EnvironmentRouteId]: HandlerDef<Routes[K]> } {
  const env = environmentsEnvOf(deps)
  const access = { db: deps.db, git: deps.git, now: deps.now }

  const mayManage = async (ctx: RequestContext, tx: OrgTx): Promise<boolean> => (await deps.authorizer.check(tx, ctx.principal, 'environment.manage', { orgId: tx.orgId })).allow
  const answer = async (tx: OrgTx, row: EnvironmentRow) => ({ environment: (await environmentsJson(tx, [row], true))[0]!, mayManage: true })
  const buildAnswer = async (tx: OrgTx, build: BuildRow, details: boolean) => ({ build: buildJson(build, await namesOf(tx, [build])), details: details ? detailsJson(build) : null })

  const environmentOf = async (tx: OrgTx, id: string): Promise<EnvironmentRow> => {
    const row = await readEnvironmentRow(tx, id)
    if (!row) throw new ApiError('not_found')
    return row
  }

  /** Whether everything that the environment is made of is open to the caller. A service token is the organisation's own. */
  const mayReadCode = async (ctx: RequestContext, orgId: string, environmentId: string): Promise<boolean> => {
    const repositories = await deps.db.withOrg(orgId, async (tx) => (await repositoriesOfEnvironments(tx, [environmentId])).get(environmentId) ?? [], { name: 'environments.access' })
    return mayOpenRepositories(access, { orgId, userId: isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal) }, repositories.map(({ id }) => id))
  }

  return {
    'environments.list': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const tx = txOf(ctx)
        const manages = await mayManage(ctx, tx)
        return { items: await environmentsJson(tx, await listEnvironmentRows(tx), manages), mayManage: manages, supported: env.machines !== null }
      },
    },
    'environments.create': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const tx = txOf(ctx)
        return answer(tx, await createEnvironment(env, tx, byOf(ctx), body))
      },
    },
    'environments.get': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        const row = await environmentOf(tx, params.environmentId)
        const manages = await mayManage(ctx, tx)
        return { environment: (await environmentsJson(tx, [row], manages))[0]!, mayManage: manages }
      },
    },
    'environments.update': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const tx = txOf(ctx)
        return answer(tx, await updateEnvironment(env, tx, byOf(ctx), params.environmentId, body))
      },
    },
    'environments.delete': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteEnvironment(env, txOf(ctx), byOf(ctx), params.environmentId)
        return undefined
      },
    },
    'environments.build': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: BUILDS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        return buildAnswer(tx, await buildNow(env, tx, byOf(ctx), params.environmentId), false)
      },
    },
    'environments.builds.list': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const tx = txOf(ctx)
        const before = numberOf(query.cursor)
        const row = await environmentOf(tx, params.environmentId)
        const found = await listBuildRows(tx, row.id, { before, limit: query.limit + 1 })
        const page = found.slice(0, query.limit)
        const names = await namesOf(tx, page)
        return { items: page.map((b) => buildJson(b, names)), nextCursor: found.length > page.length ? cursorOf(page.at(-1)!.number) : null }
      },
    },
    'environments.builds.get': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const manages = await deps.db.withOrg(params.orgId, (tx) => mayManage(ctx, tx), { name: 'environments.may_manage' })
        const details = manages && (await mayReadCode(ctx, params.orgId, params.environmentId))
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await environmentOf(tx, params.environmentId)
            const build = await readBuildOfNumber(tx, row.id, params.number, { whole: true })
            if (!build) throw new ApiError('not_found')
            return buildAnswer(tx, build, details)
          },
          { name: 'environments.build' },
        )
      },
    },
    'environments.builds.stop': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        return buildAnswer(tx, await stopBuild(env, tx, byOf(ctx), params.environmentId, params.number), false)
      },
    },
    'environments.pin': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const tx = txOf(ctx)
        return answer(tx, await pinBuild(env, tx, byOf(ctx), params.environmentId, body.number))
      },
    },
    'environments.unpin': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        return answer(tx, await unpinBuild(env, tx, byOf(ctx), params.environmentId))
      },
    },
    'environments.compare': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: LOG_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const open = await mayReadCode(ctx, params.orgId, params.environmentId)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await environmentOf(tx, params.environmentId)
            if (!open) throw notOpen('What changed between two versions is for people who may read the repositories.')
            return compareBuilds(tx, row.id, query)
          },
          { name: 'environments.compare' },
        )
      },
    },
    'environments.builds.log': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: LOG_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const open = await mayReadCode(ctx, params.orgId, params.environmentId)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await environmentOf(tx, params.environmentId)
            const build = await readBuildOfNumber(tx, row.id, params.number)
            if (!build) throw new ApiError('not_found')
            if (!open) throw notOpen('What this build printed is for people who may read its repositories.')
            const lines = await readLog(tx, build.id, query.after, query.limit)
            const after = lines.at(-1)?.seq ?? query.after
            return { lines, after, more: after < build.logSeq, ended: build.endedAt !== null }
          },
          { name: 'environments.log' },
        )
      },
    },
  }
}
