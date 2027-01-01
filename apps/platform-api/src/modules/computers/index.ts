/**
 * CLI-7 (#2376): folders of people's own computers for their chats in the cloud, put together for this process (docs/desktop/share-a-folder.md).
 *
 * `service`: what people and workspaces may do. `lines`: the connections that computers open to this copy. `hub`: how a computer is reached, wherever its line is.
 */
import type { Db } from '@nexgile/db'
import { COMPUTER_LINE_CLOSED } from '@nexgile/platform-client/computer-line'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, Gauge, MetricsRegistry } from '../../observability/metrics.ts'
import type { CameFrom } from '../address-lists/came-from.ts'
import type { KeyServices } from '../keys/index.ts'
import { ComputerHub } from './hub.ts'
import { CLOSES, ComputerLines, type LinesDeps } from './line.ts'
import { ComputerService, COMPUTERS_FLAG } from './service.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

export { COMPUTERS_FLAG }
export { computerHandlers } from './handlers.ts'
export { COMPUTER_PEER_PATH } from './hub.ts'
export { registerComputerJobs, sweepComputers } from './jobs.ts'
export { registerComputersExportPart } from './privacy.ts'

export interface ComputersOptions {
  config: PlatformConfig
  db: Db
  auditSink: AuditSink
  logger: Logger
  keys: Pick<KeyServices, 'signWithPlatformKey' | 'signing'>
  rateLimitStore: RateLimitStore
  registry: MetricsRegistry
  now(): number
  enabled(orgId: string): boolean
  isOutside(from: CameFrom, orgId: string): boolean
  timing?: LinesDeps['timing'] & { quietMs?: number }
}

interface ComputersMetrics { open: Gauge; ended: Counter; calls: Counter }
const byRegistry = new WeakMap<MetricsRegistry, ComputersMetrics>()

/** Once for each registry: tests make several apps with one. */
function metricsOf(registry: MetricsRegistry): ComputersMetrics {
  const known = byRegistry.get(registry)
  if (known) return known
  const made: ComputersMetrics = {
    open: registry.gauge('computer_lines_open', 'Computers of people whose line this copy of platform-api holds (CLI-7)'),
    ended: registry.counter('computer_lines_ended_total', 'Lines of computers that ended, by reason (CLI-7)', ['reason']),
    calls: registry.counter('computer_calls_total', 'What chats asked of computers of their people, by what and result (CLI-7)', ['what', 'result']),
  }
  byRegistry.set(registry, made)
  return made
}

export class Computers {
  readonly service: ComputerService
  readonly hub: ComputerHub
  readonly lines: ComputerLines
  readonly metrics: ComputersMetrics

  constructor(o: ComputersOptions) {
    const { config, db, auditSink, logger, keys, now, enabled, timing } = o
    this.metrics = metricsOf(o.registry)
    this.service = new ComputerService({ db, auditSink, logger, now, enabled, ssoEnforcementOff: config.sso.enforcementOff })
    this.hub = new ComputerHub({ config, keys, logger, now, ...(timing?.quietMs ? { quietMs: timing.quietMs } : {}) })
    this.lines = new ComputerLines({
      db, service: this.service, hub: this.hub, logger, now, trustProxyHops: config.trustProxyHops, isOutside: o.isOutside, ...(timing ? { timing } : {}),
      mayKnock: async (clientIp, perMinute) => (await o.rateLimitStore.hit(`computers.line:${networkOf(clientIp)}`, perMinute, 60)).allowed,
      metrics: { open: (n) => this.metrics.open.set(n), ended: (reason) => this.metrics.ended.inc({ reason }) },
    })
    this.service.closeLine = (row, why) => void this.hub.close(row, COMPUTER_LINE_CLOSED[CLOSES[why]], CLOSES[why])
  }

  close(): void {
    this.lines.close()
  }
}
