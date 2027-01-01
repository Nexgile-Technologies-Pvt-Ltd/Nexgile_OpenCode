/** What the database tests of the relay share (SRC-10): the sync's world with the switches on, and a relay that is paired. */
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { AppDeps } from '../../http/deps.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { ConnectionDeps } from '../../knowledge/connections/service.ts'
import { A, log, openSyncWorld, P, w } from '../../knowledge/__tests__/sync-world.ts'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { RelayService, type RelayDeps } from '../service.ts'
import { takenHosts } from '../systems/rules.ts'
import { MadeUpRelay } from './made-up-relay.ts'
import type { KnowledgeConnection } from '@nexgile/platform-client'

export let app: WorldApp
export let relays: RelayService
export let connections: ConnectionDeps
let flags: FlagService
const switches = staticFlagSource()
let parts: Partial<AppDeps>
let n = 0

export type Reply = { status: number; text: string; body: any }

/** `more`: what else the service of the world is made of, for the tests of Git (git-world.ts). */
export async function openRelayWorld(slug: string, more: { relay?: Partial<RelayDeps>; deps?: () => Partial<AppDeps> } = {}): Promise<void> {
  await openSyncWorld(slug)
  turn('specs.knowledge_relay', true)
  turn('specs.knowledge_connected_sources', true)
  flags = new FlagService({ env: 'test', source: switches, logger: log.logger })
  await flags.start()
  relays = new RelayService({
    db: w.t.db,
    auditSink: w.deps.auditSink,
    logger: log.logger,
    encryptForOrg: (tx, c, plain) => w.deps.keys.encryptForOrg(tx, c, plain),
    decryptForOrg: (tx, c, value) => w.deps.keys.decryptForOrg(tx, c, value),
    objects: () => w.deps.objects,
    now: () => w.clock.now,
    enabled: (orgId) => flags.isEnabled('specs.knowledge_relay', { orgId }),
    gitEnabled: (orgId) => flags.isEnabled('cloud.git_relay', { orgId }),
    systems: { enabled: (orgId) => flags.isEnabled('cloud.private_network', { orgId }), isTaken: takenHosts(w.config), rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) },
    ...more.relay,
  })
  connections = { ...w.deps.knowledgeConnections, logger: log.logger, relays }
  parts = { flags, relays, knowledgeConnections: connections, logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }), ...more.deps?.() }
  app = await w.app({ deps: parts })
}
/** A second copy of the service, over the same rows. */
export const besides = async (over: Partial<AppDeps>): Promise<typeof app> => w.app({ deps: { ...parts, metrics: createHttpMetrics(), ...over } })

export async function closeRelayWorld(): Promise<void> {
  flags?.stop()
  await relays?.close()
  await w?.close()
}

/** MCH-12: the switch `cloud.private_network`, for a service that is made of other parts (../systems/__tests__/systems-world.ts). */
export const isSystemsOn = (orgId: string): boolean => flags.isEnabled('cloud.private_network', { orgId })
/** The switches of this world, for another service that is made of other parts. */
export const switchboard = { isEnabled: (...of: Parameters<FlagService['isEnabled']>): boolean => flags.isEnabled(...of) }

const turn = (key: string, enabled: boolean) => switches.rows.set(key, { enabled, percent: 100 })
export async function flip(key: string, enabled: boolean): Promise<void> {
  turn(key, enabled)
  await flags.refresh()
}

export const call = (method: string, path: string, body?: unknown, who: Person | null = P.admin, orgId = A): Promise<Reply> =>
  app.call(who, method, `/api/v1/orgs/${orgId}${path}`, body, method === 'POST' && /(-connections|\/sources)$/.test(path) ? { 'Idempotency-Key': crypto.randomUUID() } : undefined)
export const ok = (r: Reply, status = 200): any => {
  if (r.status !== status) throw new Error(`answered ${r.status} ${r.text}`)
  return r.body
}

export const create = async (name = `Plant ${++n}`): Promise<KnowledgeConnection> => ok(await call('POST', '/knowledge-connections', { kind: 'relay', name }), 201).connection
export const codeOf = async (id: string): Promise<string> => ok(await call('POST', `/knowledge-connections/${id}/pairing-code`)).code
export const shown = async (id: string): Promise<KnowledgeConnection> => ok(await call('GET', `/knowledge-connections/${id}`)).connection

/** A connection with a relay that has been heard of. */
export async function paired(): Promise<{ id: string; relay: MadeUpRelay }> {
  const { id } = await create()
  const relay = new MadeUpRelay(app, w.clock)
  const sent = await relay.pair(await codeOf(id))
  if (sent.status !== 200) throw new Error(`pairing answered ${sent.status} ${JSON.stringify(sent.body)}`)
  await relay.work({ free: 0 })
  return { id, relay }
}
