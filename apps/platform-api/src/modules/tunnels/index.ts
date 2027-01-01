/**
 * CLI-4 (#2373): SSH into a workspace, and its ports, from a person's own computer, put together for this process (docs/cloud/ssh.md).
 *
 * `service`: who may, the tickets and the rule of the organisation. `lines`: the connections that programs open to this copy.
 */
import type { MetricsRegistry } from '../../observability/metrics.ts'
import type { Counter, Gauge } from '../../observability/metrics.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { type LinesDeps, TunnelLines } from './line.ts'
import { TunnelService, type TunnelsDeps, TUNNELS_FLAG } from './service.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

export { TUNNELS_FLAG }
export { tunnelHandlers, tunnelRunnerHandlers } from './handlers.ts'

export interface TunnelsOptions extends TunnelsDeps, Pick<LinesDeps, 'logger' | 'runners' | 'timing'> {
  rateLimitStore: RateLimitStore
  registry: MetricsRegistry
}

interface TunnelsMetrics { open: Gauge; ended: Counter; bytes: Counter }
const byRegistry = new WeakMap<MetricsRegistry, TunnelsMetrics>()

/** Once for each registry: tests make several apps with one. */
function metricsOf(registry: MetricsRegistry): TunnelsMetrics {
  const known = byRegistry.get(registry)
  if (known) return known
  const made: TunnelsMetrics = {
    open: registry.gauge('tunnel_lines_open', 'Connections of people\'s own computers into workspaces that this copy of platform-api holds (CLI-4)'),
    ended: registry.counter('tunnel_lines_ended_total', 'Connections into workspaces that ended, by kind and reason (CLI-4)', ['kind', 'reason']),
    bytes: registry.counter('tunnel_bytes_total', 'What went through connections into workspaces, by direction, counted when each one ends (CLI-4)', ['direction']),
  }
  byRegistry.set(registry, made)
  return made
}

export class Tunnels {
  readonly service: TunnelService
  readonly lines: TunnelLines

  constructor({ rateLimitStore, registry, logger, runners, timing, ...o }: TunnelsOptions) {
    const metrics = metricsOf(registry)
    this.service = new TunnelService(o)
    this.lines = new TunnelLines({
      config: o.config, service: this.service, runners, keys: o.keys, logger, now: o.now, ...(timing ? { timing } : {}),
      mayKnock: async (clientIp, perMinute) => (await rateLimitStore.hit(`tunnels.line:${networkOf(clientIp)}`, perMinute, 60)).allowed,
      metrics: { open: (n) => metrics.open.set(n), ended: (kind, reason) => metrics.ended.inc({ kind, reason }), bytes: (direction, n) => metrics.bytes.inc({ direction }, n) },
    })
  }

  close(): void {
    this.lines.close()
  }
}
