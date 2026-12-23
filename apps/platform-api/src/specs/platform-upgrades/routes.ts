/**
 * IMP-9: the `specs.platform.*` routes (`packages/platform-client/src/schemas/specs-platform-upgrades.ts`) and their job. Everyone
 * who reads the project reads the inventory and the upgrades; whoever edits its documents changes them. While the kill switch
 * `specs.platform_upgrades` is off, everything can be read, and nothing is read from a repository or changed.
 */
import { PLATFORM_LIMITS, type SPECS_PLATFORM_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import { readerOf } from '../requirement-sources.ts'
import { PLATFORM_READ_ATTEMPTS, PLATFORM_READ_JOB, readPlatform, type PlatformEnv } from './read.ts'
import { changeRisk, compareAgain, createUpgrade, objectsOf, objectsOfUpgrade, overviewOf, PLATFORM_UPGRADES_FLAG, readAgain, removeUpgrade, sayOfOne, updateUpgrade, upgradeOf, type UpgradesEnv, type Viewer } from './service.ts'
import { findUpgrade } from './store.ts'
import { testPlanOf } from './test-plan.ts'

type R = typeof SPECS_PLATFORM_ROUTES
type ProjectParams = { orgId: string; projectId: string }
/** Each reads the project's repositories from their hosts. */
const READINGS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: PLATFORM_LIMITS.readsPerHour, windowSeconds: 3600 }]

export function platformUpgradeHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const reading = { ...edit, rateLimit: READINGS } as const
  const env = (ctx: RequestContext): UpgradesEnv => ({ db: deps.db, specs: specsContext(deps, ctx) })

  async function viewer(ctx: RequestContext, params: ProjectParams): Promise<Viewer> {
    const { tx } = orgScope(ctx)
    const reader = readerOf(ctx.principal)
    const project = await findLiveProject(tx, params.projectId)
    if (!project) throw new ApiError('not_found')
    const enabled = deps.flags.isEnabled(PLATFORM_UPGRADES_FLAG, { orgId: params.orgId, userId: reader.userId })
    const { allowed } = await allowedSpecsActions(tx, { userId: reader.userId, ...(reader.scopes ? { scopes: reader.scopes } : {}) }, project)
    return { reader, enabled, mayEdit: enabled && allowed.includes('document.edit') }
  }
  const overview = async (ctx: RequestContext, params: ProjectParams) => overviewOf(orgScope(ctx).tx, params.projectId, await viewer(ctx, params))
  const upgrade = async (ctx: RequestContext, params: ProjectParams, id: string) => upgradeOf(orgScope(ctx).tx, params.projectId, id, await viewer(ctx, params))

  return {
    'specs.platform.get': { ...read, handle: (ctx, { params }) => overview(ctx, params) },
    'specs.platform.objects': { ...read, handle: async (ctx, { params, query }) => objectsOf(orgScope(ctx).tx, params.projectId, query, await viewer(ctx, params)) },
    'specs.platform.read': {
      ...reading,
      audit: { none: 'reading the repositories again changes nothing that people wrote' },
      async handle(ctx, { params }) {
        await readAgain(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId)
        return overview(ctx, params)
      },
    },
    'specs.platform.risk': {
      ...edit,
      async handle(ctx, { params, body }) {
        await changeRisk(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId, body)
        return overview(ctx, params)
      },
    },
    'specs.platform.upgrades.create': {
      ...reading,
      async handle(ctx, { params, body }) {
        return upgrade(ctx, params, await createUpgrade(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId, body))
      },
    },
    'specs.platform.upgrades.get': { ...read, handle: (ctx, { params }) => upgrade(ctx, params, params.upgradeId) },
    'specs.platform.upgrades.update': {
      ...edit,
      async handle(ctx, { params, body }) {
        await updateUpgrade(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId, params.upgradeId, body)
        return upgrade(ctx, params, params.upgradeId)
      },
    },
    'specs.platform.upgrades.delete': {
      ...edit,
      async handle(ctx, { params }) {
        await removeUpgrade(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId, params.upgradeId)
        return overview(ctx, params)
      },
    },
    'specs.platform.upgrades.compare': {
      ...reading,
      audit: { none: 'comparing again changes nothing that people wrote' },
      async handle(ctx, { params }) {
        await compareAgain(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId, params.upgradeId)
        return upgrade(ctx, params, params.upgradeId)
      },
    },
    'specs.platform.upgrades.say': {
      ...edit,
      handle: async (ctx, { params, body }) => sayOfOne(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId, params.upgradeId, body, await viewer(ctx, params)),
    },
    'specs.platform.upgrades.testPlan': {
      ...read,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await findUpgrade(tx, params.projectId, params.upgradeId)
        if (!row) throw new ApiError('not_found')
        return testPlanOf(tx, params.projectId, await objectsOfUpgrade(tx, params.projectId, row), new Date(deps.now()))
      },
    },
  }
}

export const platformEnv = (deps: AppDeps): PlatformEnv => ({ ...coverageEnv(deps), upgradesEnabled: (orgId) => deps.flags.isEnabled(PLATFORM_UPGRADES_FLAG, { orgId }) })

export function registerPlatformUpgradeJobs(registry: JobRegistry, env: () => PlatformEnv): void {
  if (registry.has(PLATFORM_READ_JOB)) return
  registry.register(PLATFORM_READ_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', inventoryId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: PLATFORM_READ_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId, inventoryId } = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>
      if (typeof orgId !== 'string' || typeof inventoryId !== 'string') throw new Error('The payload has no organisation or inventory.')
      await readPlatform(env(), orgId, inventoryId, ctx)
    },
  })
}
