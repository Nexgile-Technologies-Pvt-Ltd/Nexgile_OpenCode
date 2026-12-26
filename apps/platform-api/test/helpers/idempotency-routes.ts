/**
 * Test routes and handlers for the Idempotency-Key tests (unit tests with the memory store, and
 * test/idempotency.integration.ts with PostgreSQL). A test authenticator turns `X-Test-User: <uuid>` into a signed-in
 * person; organisation membership is a set the test changes, checked by the world's authorizer (pass it as
 * `deps.authorizer`; a non-member gets 404).
 */
import type { Db } from '@nexgile/db'
import { defineRoute, type RouteTable } from '@nexgile/platform-client'
import { z } from 'zod'
import { memberIdOf, type Authorizer } from '../../src/authz/authorize.ts'
import type { HandlerDef } from '../../src/http/bind-routes.ts'
import type { Principal } from '../../src/http/context.ts'
import { ApiError } from '../../src/http/errors.ts'
import type { Authenticator } from '../../src/http/middleware/authenticate.ts'
import { memoryAuthorizer, type MemoryAuthorizer } from './memory-authorizer.ts'

export const ORG_A = '01934f5e-7a1b-7c3d-8e9f-00000000000a'
export const ORG_B = '01934f5e-7a1b-7c3d-8e9f-00000000000b'
export const ALICE = '01934f5e-7a1b-7c3d-8e9f-0000000a11ce'
export const BOB = '01934f5e-7a1b-7c3d-8e9f-000000000b0b'

const Item = z.strictObject({ id: z.uuid(), orgId: z.uuid(), name: z.string().max(40), n: z.number().int(), tags: z.array(z.string().max(10)).max(5) })

export const IDEMPOTENCY_ROUTES = {
  'items.create': defineRoute({
    id: 'items.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/items',
    params: z.strictObject({ orgId: z.uuid() }),
    body: z.strictObject({
      name: z.string().min(1).max(40),
      tags: z.array(z.string().max(10)).max(5).default([]),
      /** Test switches: answer with this error, or wait this long first. */
      fail: z.enum(['internal', 'conflict', 'not_found']).optional(),
      delayMs: z.number().int().min(0).max(5000).optional(),
    }),
    response: Item,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'items.clear': defineRoute({
    id: 'items.clear',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/items/clear',
    params: z.strictObject({ orgId: z.uuid() }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'secrets.create': defineRoute({
    id: 'secrets.create',
    method: 'POST',
    path: '/api/v1/me/secrets',
    body: z.strictObject({ name: z.string().max(40) }),
    response: z.strictObject({ secret: z.string().max(100) }),
    status: 201,
    auth: 'session',
    scope: 'user',
    idempotency: { refuse: 'the answer holds the new secret, which is never stored' },
  }),
  'waitlist.join': defineRoute({
    id: 'waitlist.join',
    method: 'POST',
    path: '/api/v1/waitlist',
    body: z.strictObject({ name: z.string().max(40) }),
    response: z.strictObject({ ok: z.boolean() }),
    status: 201,
    auth: 'public',
    scope: 'none',
    idempotency: 'supported',
  }),
  'items.touch': defineRoute({
    id: 'items.touch',
    method: 'POST',
    path: '/api/v1/me/touch',
    response: z.strictObject({ ok: z.boolean() }),
    auth: 'session',
    scope: 'user',
  }),
} as const satisfies RouteTable

/** `X-Test-User: <uuid>` signs that person in; anything else is anonymous. */
export const testUserAuthenticator: Authenticator = {
  async authenticate({ request }) {
    const id = request.headers.get('x-test-user')
    return id ? ({ kind: 'user', userId: id, sessionId: `session-${id}` } satisfies Principal) : { kind: 'anonymous' }
  },
}

export interface ItemsWorld {
  /** `<orgId>:<userId>` of each membership. */
  members: Set<string>
  /** Every creation the handler made, in order. */
  created: Array<{ id: string; orgId: string; name: string; userId: string }>
  /** The next this many `items.create` calls throw (a 500), then it works again. */
  failNext: { count: number }
  handlers: Record<string, HandlerDef>
  /** `deps.authorizer` of the app: members of `members` are editors. */
  authorizer: MemoryAuthorizer
}

export function itemsWorld(): ItemsWorld {
  const members = new Set([`${ORG_A}:${ALICE}`, `${ORG_B}:${ALICE}`, `${ORG_A}:${BOB}`])
  const created: ItemsWorld['created'] = []
  const failNext = { count: 0 }
  const userOf = (p: Principal) => (p.kind === 'user' ? p.userId : '')
  const authorizer = memoryAuthorizer((orgId, userId) => (members.has(`${orgId}:${userId}`) ? 'editor' : null))
  const memberRule = { action: 'org.read', orgFrom: 'params.orgId' } as const
  const rateLimit = { key: 'user', limit: 10_000, windowSeconds: 60 } as const
  const handlers: Record<string, HandlerDef> = {
    'items.create': {
      authz: memberRule as never,
      rateLimit,
      audit: 'org.created',
      async handle(ctx, input) {
        const { params, body } = input as { params: { orgId: string }; body: { name: string; tags: string[]; fail?: string; delayMs?: number } }
        if (body.delayMs) await Bun.sleep(body.delayMs)
        if (failNext.count > 0) {
          failNext.count--
          throw new Error('handler failed on purpose (failNext)')
        }
        if (body.fail === 'internal') throw new Error('handler failed on purpose')
        if (body.fail === 'conflict') throw new ApiError('conflict', 'An item with this name exists.')
        if (body.fail === 'not_found') throw new ApiError('not_found')
        const item = { id: crypto.randomUUID(), orgId: params.orgId, name: body.name, userId: userOf(ctx.principal) }
        created.push(item)
        return { id: item.id, orgId: item.orgId, name: item.name, n: created.length, tags: body.tags }
      },
    } as HandlerDef,
    'items.clear': {
      authz: memberRule as never,
      rateLimit,
      audit: 'org.deleted',
      async handle() {
        created.length = 0
        return undefined
      },
    } as HandlerDef,
    'secrets.create': {
      authz: async () => 'allow',
      rateLimit,
      audit: 'invitation.created',
      handle: async () => ({ secret: `s-${crypto.randomUUID()}` }),
    } as HandlerDef,
    'waitlist.join': {
      authz: { public: 'anyone may join the waitlist (test route)' },
      rateLimit: { key: 'ip', limit: 10_000, windowSeconds: 60 },
      audit: 'invitation.accepted',
      handle: async () => ({ ok: true }),
    } as HandlerDef,
    'items.touch': {
      authz: async () => 'allow',
      rateLimit,
      audit: { none: 'test route changes nothing' },
      handle: async () => ({ ok: true }),
    } as HandlerDef,
  }
  return { members, created, failNext, handlers, authorizer }
}

/** The world's decisions with a real transaction for the handler, as the authorizer of the service has it. */
export function onDatabase(authorizer: Authorizer, db: Db): Authorizer {
  return {
    ...authorizer,
    inOrg: (principal, action, target, fn, options) =>
      db.withOrg(target.orgId, (tx) => authorizer.inOrg(principal, action, target, (scope) => fn({ ...scope, tx }), options), { userId: memberIdOf(principal) ?? undefined, name: options?.name }),
  }
}

/** A JSON POST as `user` (none: anonymous) with an optional Idempotency-Key. */
export function post(body: unknown, opts: { user?: string; key?: string } = {}): RequestInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.user) headers['X-Test-User'] = opts.user
  if (opts.key !== undefined) headers['Idempotency-Key'] = opts.key
  return { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers }
}
