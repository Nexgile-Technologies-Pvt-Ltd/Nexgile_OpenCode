/**
 * MCH-9 (#2334): the routes of the machines that an organisation connects itself (`packages/platform-client/src/schemas/own-machines.ts`).
 *
 * Owners and admins see, pair, pause and remove them (`machine.read`, `machine.manage`). Everybody who may make a workspace learns where one can run, and
 * no name, address or number of a machine. What a program on a machine calls has no session: the one-time key is its right to pair, and the
 * connection itself is ./doors.ts's. The program and its description are public files, signed by whoever released them.
 */
import type { OWN_MACHINE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { GPU_SIZE_FLAG } from '../runners/index.ts'
import { workspaceView } from '../runners/store.ts'
import type { Asker } from './service.ts'

const OWN_ROWS = 'modules/own-machines/service.ts writes machine.* in the transaction of the change'
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const KEYS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
/** Keys tried from one address, and from all together. A key has 80 bits and lives an hour, so this is about noise. */
export const PAIRS_PER_ADDRESS_MINUTE = 10
export const PAIRS_PER_MINUTE = 300
/** A company's machines look for a new version from one address. */
const RELEASES: RateLimitRule[] = [{ key: 'ip', limit: 600, windowSeconds: 60 }]
const PROGRAMS: RateLimitRule[] = [{ key: 'ip', limit: 60, windowSeconds: 60 }]

function askerOf(ctx: RequestContext, orgId: string): Asker {
  const from = { orgId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
  if (ctx.principal.kind === 'api_token') return { ...from, userId: ctx.principal.userId, tokenId: ctx.principal.tokenId }
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { ...from, userId: ctx.principal.userId, tokenId: null }
}

export function ownMachineHandlers(deps: AppDeps): Handlers<typeof OWN_MACHINE_ROUTES> {
  const { ownMachines: machines } = deps
  const read = { authz: { action: 'machine.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
  const manage = { authz: { action: 'machine.manage', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: { none: OWN_ROWS } } as const

  return {
    'machines.list': {
      ...read,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        await machines.releases.newest()
        return machines.service.list(orgScope(ctx).tx)
      },
    },
    'machines.get': {
      ...read,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return machines.service.get(orgScope(ctx).tx, params.machineId)
      },
    },
    'machines.keys.create': {
      ...manage,
      rateLimit: KEYS,
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return machines.service.newKey(orgScope(ctx).tx, askerOf(ctx, params.orgId), body.machineId ?? null)
      },
    },
    'machines.keys.withdraw': {
      ...manage,
      async handle(ctx, { params }) {
        await machines.service.withdrawKey(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.keyId)
        return undefined
      },
    },
    'machines.update': {
      ...manage,
      async handle(ctx, { params, body }) {
        return { machine: await machines.service.update(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.machineId, body) }
      },
    },
    'machines.remove': {
      ...manage,
      async handle(ctx, { params, body }) {
        await machines.service.remove(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.machineId, body.confirmName)
        return undefined
      },
    },
    'machines.empty': {
      ...manage,
      handle: (ctx, { params, body }) => machines.service.empty(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.machineId, body?.inMinutes),
    },
    'machines.pools.create': {
      ...manage,
      async handle(ctx, { params, body }) {
        return { pool: await machines.service.createPool(orgScope(ctx).tx, askerOf(ctx, params.orgId), body) }
      },
    },
    'machines.pools.update': {
      ...manage,
      async handle(ctx, { params, body }) {
        return { pool: await machines.service.updatePool(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.poolId, body) }
      },
    },
    'machines.pools.remove': {
      ...manage,
      async handle(ctx, { params, body }) {
        await machines.service.removePool(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.poolId, body.accepted)
        return undefined
      },
    },
    'machines.people.add': {
      ...manage,
      async handle(ctx, { params }) {
        await machines.service.addPerson(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.machineId, params.userId)
        return undefined
      },
    },
    'machines.people.remove': {
      ...manage,
      async handle(ctx, { params }) {
        await machines.service.removePerson(orgScope(ctx).tx, askerOf(ctx, params.orgId), params.machineId, params.userId)
        return undefined
      },
    },
    'workspaces.places': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        // our cloud has a choice of its own once it has graphics cards, so either switch is enough
        if (!deps.flags.isEnabled(GPU_SIZE_FLAG, { orgId: tx.orgId })) machines.service.requireOn(tx.orgId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { userId } = askerOf(ctx, tx.orgId)
        const cloud = await machines.cloudFor(tx)
        if (query.workspaceId) {
          const view = await workspaceView(tx, query.workspaceId, userId, standing)
          if (!view?.myAccess) throw new ApiError('not_found')
          return machines.placement.placeOf(tx, view.id, query.size, cloud)
        }
        return machines.placement.places(tx, query.repositoryIds ?? [], { userId, isAdmin: memberAllows(standing, 'machine.manage'), size: query.size, system: query.system }, cloud)
      },
    },

    'machines.pair': {
      authz: { public: 'the program on a customer\'s machine has no account: the one-time key that an owner or admin made is its right' },
      rateLimit: [
        { key: 'ip', limit: PAIRS_PER_ADDRESS_MINUTE, windowSeconds: 60 },
        { key: 'global', limit: PAIRS_PER_MINUTE, windowSeconds: 60 },
      ],
      audit: { none: OWN_ROWS },
      handle: (ctx, { body }) => machines.service.pair(body, ctx.clientIp),
    },
    'machines.release': {
      authz: { public: 'which version is the newest, signed by whoever released it: the same for everybody' },
      rateLimit: RELEASES,
      audit: null,
      async handle() {
        const release = await machines.releases.newest()
        if (!release) throw new ApiError('not_found', 'This installation serves no program for machines.')
        return { release: release.text, signature: release.signature }
      },
    },
    'machines.program': {
      authz: { public: 'the program itself, a public file whose checksum stands in the signed release' },
      rateLimit: PROGRAMS,
      audit: null,
      async handle(ctx, { params, query }) {
        const file = await machines.releases.program(params.name, query.from)
        if (!file) throw new ApiError('not_found', 'This installation serves no such program.')
        ctx.responseHeaders.set('Content-Length', String(file.bytes))
        ctx.responseHeaders.set('Content-Disposition', `attachment; filename="${file.name}"`)
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: file.stream, contentType: 'application/octet-stream' }
      },
    },
  }
}
