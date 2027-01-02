/**
 * MCH-9 (#2334): the machines that an organisation connects itself, put together for this process (docs/cloud/own-machines.md).
 *
 * `service`: what people and programs do. `hub`: how a machine is reached. `doors`: the connections that this copy holds. `runners`: the workspaces there,
 * for the runners module (./runners.ts, runners/providers/own-machines.ts).
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, Gauge, MetricsRegistry } from '../../observability/metrics.ts'
import type { KeyServices } from '../keys/index.ts'
import { RECONCILE_JOB } from '../runners/reconciler.ts'
import { MachineDoors, type DoorsDeps } from './doors.ts'
import { MachineHub } from './hub.ts'
import { createInward, type InwardApps } from './inward.ts'
import { LoopbackBridge } from './loopback.ts'
import { peerAddress, Peers } from './peers.ts'
import { MachineReleases } from './releases.ts'
import { Placement, type CloudPlace } from './placement.ts'
import { OwnMachineRunners, type Patience } from './runners.ts'
import { OWN_MACHINES_FLAG, OwnMachines, type SignedIn } from './service.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

export { OWN_MACHINES_FLAG }

export interface OwnMachinesOptions {
  config: PlatformConfig
  db: Db
  auditSink: AuditSink
  notifier: Pick<Notifier, 'notify'>
  logger: Logger
  keys: Pick<KeyServices, 'signWithPlatformKey' | 'signing'>
  rateLimitStore: RateLimitStore
  registry: MetricsRegistry
  now(): number
  enabled(orgId: string): boolean
  timing?: DoorsDeps['timing']
  /** How long a machine that says nothing is waited for (tests). */
  patience?: Partial<Patience>
}

export interface OwnMachinesMetrics {
  connected: Gauge
  opened: Counter
  lost: Counter
  refused: Counter
  calls: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, OwnMachinesMetrics>()

/** Once for each registry: tests make several apps with one. */
export function createOwnMachinesMetrics(registry: MetricsRegistry): OwnMachinesMetrics {
  const known = byRegistry.get(registry)
  if (known) return known
  const made: OwnMachinesMetrics = {
    connected: registry.gauge('own_machines_connected', 'Machines of customers whose connection this copy of platform-api holds'),
    opened: registry.counter('own_machine_connections_total', 'Connections that machines of customers opened, by how: first, again, taken_over', ['how']),
    lost: registry.counter('own_machine_connections_lost_total', 'Connections of machines that ended, by reason: closed, silent', ['reason']),
    refused: registry.counter('own_machine_refusals_total', 'Programs on machines that were refused, by reason', ['reason']),
    calls: registry.counter('own_machine_calls_total', 'Work asked of machines of customers, by what and result: ok, failed, away', ['work', 'result']),
  }
  byRegistry.set(registry, made)
  return made
}

export class OwnMachineServices {
  readonly service: OwnMachines
  readonly hub: MachineHub
  readonly peers: Peers
  readonly bridge: LoopbackBridge
  readonly releases: MachineReleases
  readonly doors: MachineDoors
  readonly runners: OwnMachineRunners
  /** Which machine a workspace gets. */
  readonly placement: Placement
  readonly metrics: OwnMachinesMetrics
  private apps: InwardApps | null = null
  private port: number
  /** Our cloud as this organisation finds it; null: workspaces cannot run in it. deps.ts says so once the provider is known. */
  cloudFor: (tx: OrgTx) => Promise<CloudPlace | null> = async () => ({ card: null })

  /** Whether the installation runs workspaces itself. Where it does not, every one is on a machine of its organisation. */
  hasCloud: () => boolean = () => true

  constructor(readonly o: OwnMachinesOptions) {
    const { db, logger, config, now } = o
    this.port = config.internalPort
    this.metrics = createOwnMachinesMetrics(o.registry)
    this.releases = new MachineReleases({ dir: config.ownMachines.dir, logger, now })
    this.service = new OwnMachines({
      db,
      auditSink: o.auditSink,
      notifier: o.notifier,
      logger,
      now,
      enabled: o.enabled,
      publicUrl: config.publicUrl,
      newestVersion: () => this.releases.version,
      reconcile: (tx, workspaceId) => queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: workspaceId }, dedupeKey: `${RECONCILE_JOB}:${workspaceId}:machine:${Bun.randomUUIDv7()}` }, tx).then(() => {}),
      metrics: { refused: (reason) => this.metrics.refused.inc({ reason }) },
    })
    const queue = createJobQueue(db)
    this.hub = new MachineHub({ db, logger, now })
    this.peers = new Peers({ config, keys: o.keys, hub: this.hub, logger, now })
    this.hub.peers = this.peers
    this.bridge = new LoopbackBridge(this.hub)
    const requireOn = (orgId: string) => this.service.requireOn(orgId)
    const hasCloud = () => this.hasCloud()
    this.placement = new Placement({ now, enabled: o.enabled, requireOn, hasCloud })
    this.runners = new OwnMachineRunners({
      placement: this.placement,
      hasCloud,
      enabled: o.enabled,
      requireOn,
      db,
      logger,
      now,
      hub: this.hub,
      bridge: this.bridge,
      serviceUrl: config.specsAgent.mcpUrl,
      isLocal: config.env === 'development' || config.env === 'test',
      counted: (work, result) => this.metrics.calls.inc({ work, result }),
      ...(o.patience ? { patience: o.patience } : {}),
    })
    this.doors = new MachineDoors({
      service: this.service,
      hub: this.hub,
      logger,
      now,
      address: () => peerAddress(config, this.port),
      inward: createInward({
        apps: () => {
          if (!this.apps) throw new Error('the listeners did not start yet')
          return this.apps
        },
        logger,
      }),
      onBack: (me) => this.back(me),
      mayKnock: async (clientIp, perMinute) => (await o.rateLimitStore.hit(`machines.line:${networkOf(clientIp)}`, perMinute, 60)).allowed,
      metrics: { connected: (n) => this.metrics.connected.set(n), opened: (how) => this.metrics.opened.inc({ how }), lost: (reason) => this.metrics.lost.inc({ reason }) },
      ...(o.timing ? { timing: o.timing } : {}),
    })
  }

  isOn(orgId: string): boolean {
    return this.o.enabled(orgId)
  }

  /** The applications of the two listeners; server.ts gives them, with the port of the internal one. */
  serve(apps: InwardApps, internalPort: number): void {
    this.apps = apps
    this.port = internalPort
  }

  /** What waited for the machine goes on, and not at the next round. */
  private async back(me: SignedIn): Promise<void> {
    try {
      await this.runners.tidy(me)
      await this.service.lookAtWorkspaces(me.orgId, me.machineId)
    } catch (err) {
      this.o.logger.warn('What waited for a machine could not go on', { event: 'machines.back_failed', machine_id: me.machineId, error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
    }
  }

  /** This copy stops taking new work. */
  drain(): void {
    this.doors.moving()
  }

  close(): void {
    this.doors.close()
    this.peers.close()
    this.bridge.close()
  }
}
