/** The gateway's daily clean-up job (PLT-08 step 11), run by the worker role: who was connected, with the browser and from their own computer (CLI-4). */
import type { JobRegistry } from '../../jobs/registry.ts'
import { forgetVisits } from '../tunnels/store.ts'
import { cleanupGatewayConnections } from './registry.ts'

export const GATEWAY_CLEANUP_JOB = 'gateway.connections.cleanup'

export function registerGatewayJobs(registry: JobRegistry): void {
  if (registry.has(GATEWAY_CLEANUP_JOB)) return
  registry.register(GATEWAY_CLEANUP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const r = await cleanupGatewayConnections(ctx.db, ctx.now())
      const visits = await forgetVisits(ctx.db, ctx.now())
      ctx.log.info('Gateway connections cleaned up', { event: 'gateway_connections_cleanup', rows_deleted: r.deleted, stale_rows_closed: r.closedStale, visits_deleted: visits })
    },
  })
}
