/**
 * SRC-10 (#913): what is done about relays while nobody looks, every five minutes (`relay.watch`):
 *
 * - A relay that nothing was heard of for an hour: its connection says so, and the person who looks after it and the
 *   organisation's Owners are told, once for each silence. A paused connection is left alone.
 * - Orders that nobody waits for any more, because the process that did ended, and the words of requests that are too old to be
 *   sent again, are deleted. A file that lies in object storage for such an order goes with `storage.sweep`.
 * - Connections to systems (MCH-12) of a process that ended without a word are deleted, and the record of who used which system is kept for
 *   90 days.
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import { recipientsOf } from '../knowledge/connections/care.ts'
import { findConnection } from '../knowledge/connections/store.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Logger } from '../observability/logger.ts'
import { storeRelayFound } from './service.ts'
import { SYSTEM_LIMITS } from './systems/rules.ts'
import { USES_KEPT_MS } from './systems/service.ts'
import { AWAY_MS, isAway, relayOfConnection } from './store.ts'

export const RELAY_WATCH_JOB = 'relay.watch'
const EVERY_SECONDS = 300
const BATCH = 500

export interface RelayWatchDeps {
  notifier: Pick<Notifier, 'notify'>
  logger: Logger
  now(): number
  enabled(orgId: string): boolean
}

export async function watchRelays(deps: RelayWatchDeps, db: Db): Promise<{ told: number; orders: number }> {
  const now = new Date(deps.now())
  const [away, orders] = await db.system(
    'relay',
    async (tx) => {
      const silent = await tx.named('relay.away')<{ orgId: string; connectionId: string }>`
        select r.org_id as "orgId", r.connection_id as "connectionId" from relays r
          join knowledge_connections c on c.org_id = r.org_id and c.id = r.connection_id join organizations o on o.id = r.org_id
        where r.public_key is not null and greatest(r.last_seen_at, r.paired_at) < ${new Date(now.getTime() - AWAY_MS)}
          and (r.told_at is null or r.told_at <= greatest(r.last_seen_at, r.paired_at)) and c.state <> 'paused' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
        order by r.last_seen_at limit ${BATCH}`
      const old = await tx.named('relay.old_orders')`delete from relay_orders where expires_at < ${now} returning 1`
      await tx.named('relay.old_words')`delete from relay_nonces where until < ${now}`
      await tx.named('systems.old_tunnels')`delete from relay_tunnels where seen_at < ${new Date(now.getTime() - 2 * SYSTEM_LIMITS.staleMs)}`
      await tx.named('systems.old_uses')`delete from relay_system_uses where hour < ${new Date(now.getTime() - USES_KEPT_MS)}`
      return [silent, old.length] as const
    },
    { name: 'relay.watch' },
  )
  let told = 0
  for (const { orgId, connectionId } of away) {
    if (!deps.enabled(orgId)) continue
    try {
      told += await db.withOrg(
        orgId,
        async (tx) => {
          const relay = await relayOfConnection(tx, connectionId, { lock: true })
          // it may have come back since
          if (!relay || !isAway(relay, now.getTime())) return 0
          await storeRelayFound(tx, connectionId, relay, now, deps.logger)
          await tx.named('relay.told')`update relays set told_at = ${now} where org_id = ${tx.orgId} and id = ${relay.id}`
          const connection = await findConnection(tx, connectionId)
          if (!connection) return 0
          const since = relay.lastSeenAt && relay.lastSeenAt >= relay.pairedAt! ? relay.lastSeenAt : relay.pairedAt!
          const sent = await deps.notifier.notify(tx, {
            type: 'knowledge.relay_away',
            orgId,
            recipients: await recipientsOf(tx, connection),
            payload: { connectionId, name: connection.name, since: since.toISOString() },
            dedupeKey: `knowledge-relay-away:${connectionId}:${since.getTime()}`,
          })
          return sent.created
        },
        { name: 'relay.tell_away' },
      )
    } catch (err) {
      // one relay never keeps the others from their notice; the next run tries it again
      deps.logger.warn('Nobody could be told that a relay is not heard of', { event: 'relay.tell_failed', org_id: orgId, connection_id: connectionId, err })
    }
  }
  return { told, orders }
}

export function registerRelayJobs(registry: JobRegistry, deps: RelayWatchDeps): void {
  if (registry.has(RELAY_WATCH_JOB)) return
  registry.register(RELAY_WATCH_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { told, orders } = await watchRelays(deps, ctx.db)
      if (told + orders > 0) ctx.log.info('Relays looked after', { event: 'relay.watched', told, orders })
    },
  })
}
