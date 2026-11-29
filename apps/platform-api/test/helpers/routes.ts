/**
 * Small route tables for tests of the binder and the middleware.
 */
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import type { HandlerDef } from '../../src/http/bind-routes.ts'

export const allow = async () => 'allow' as const

export const ThingBody = z.strictObject({
  name: z.string().min(1).max(10),
  count: z.number().int().max(100).optional(),
  tags: z.array(z.string().max(20)).max(5).optional(),
})

export const thingsCreate = defineRoute({
  id: 'things.create',
  method: 'POST',
  path: '/api/v1/things',
  body: ThingBody,
  response: z.strictObject({ ok: z.literal(true), name: z.string().max(10) }),
  status: 201,
  auth: 'public',
  scope: 'none',
  idempotency: 'supported',
})

export const orgThingsList = defineRoute({
  id: 'things.list',
  method: 'GET',
  path: '/api/v1/orgs/:orgId/things',
  params: z.strictObject({ orgId: z.uuid() }),
  query: z.strictObject({ limit: z.coerce.number().int().min(1).max(50).optional() }).optional(),
  response: z.strictObject({ items: z.array(z.string().max(10)).max(50) }),
  auth: 'public',
  scope: 'org',
})

export const sessionWrite = defineRoute({
  id: 'things.update',
  method: 'POST',
  path: '/api/v1/session-things',
  body: z.strictObject({ value: z.string().max(10) }),
  response: z.strictObject({ ok: z.boolean() }),
  auth: 'session',
  scope: 'user',
})

export const publicHandler = (overrides: Partial<HandlerDef> = {}): HandlerDef =>
  ({
    authz: { public: 'test route' },
    rateLimit: { key: 'ip', limit: 1000, windowSeconds: 60 },
    audit: { none: 'test route changes nothing' },
    handle: async () => ({ ok: true }),
    ...overrides,
  }) as HandlerDef
