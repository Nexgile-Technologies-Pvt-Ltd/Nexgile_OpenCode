/** Health routes of apps/platform-api (PLT-01). Both are public and exempt from rate limits (load balancers probe them). */
import { z } from 'zod'
import { defineRoute } from '../define.ts'

export const HealthLiveResponse = z.strictObject({
  status: z.literal('ok'),
  /** Git SHA from NEXGILE_VERSION, `dev` when unset. */
  version: z.string().max(100),
})

const CheckName = z.string().min(1).max(64)

export const HealthReadyResponse = z.union([
  z.strictObject({
    status: z.literal('ready'),
    /** All of them `ok`, but for one that every instance shares and that was `ok` before, such as the object storage. */
    checks: z.record(CheckName, z.enum(['ok', 'failed', 'timeout'])),
  }),
  z.strictObject({
    status: z.literal('not_ready'),
    checks: z.record(CheckName, z.enum(['ok', 'failed', 'timeout'])),
  }),
])

export type HealthLive = z.infer<typeof HealthLiveResponse>
export type HealthReady = z.infer<typeof HealthReadyResponse>

export const HEALTH_ROUTES = {
  'health.live': defineRoute({
    id: 'health.live',
    method: 'GET',
    path: '/healthz',
    response: HealthLiveResponse,
    auth: 'public',
    scope: 'none',
  }),
  'health.ready': defineRoute({
    id: 'health.ready',
    method: 'GET',
    path: '/readyz',
    response: HealthReadyResponse,
    auth: 'public',
    scope: 'none',
  }),
} as const
