/**
 * SRC-9 (#912): looks after the connections to document systems when nobody does.
 *
 * - **Each is checked once a day** (`knowledge.connection_check`), as a person would with "Check now", so that its page says
 *   the truth also when nothing is copied through it. One that was refused since its last check is checked within the hour.
 *   A paused one is left alone, and so is a system with an MCP server while no agent may ask it (`specs.connected_systems`, which
 *   is off too where the organisation uses no AI): nobody has to make a credential that nothing uses.
 * - **Before its credential ends**, 30, 14, 7 and 1 day before and on the day, the person who looks after it and the
 *   organisation's Owners are told, in the inbox and by email. When a credential is refused before its end, or has none that
 *   we know of, they are told once that the access ended, after a check found the same.
 * - **Each is told once**: the key of a notice has the connection, the end and the number of days, for each person. Someone who
 *   looks after it since yesterday is told of the days that are reached; a new credential with another end starts anew.
 *
 * The end is the certificate's own, or what the person typed: Microsoft tells an app nothing about its secret, and neither
 * Atlassian, Google nor Figma has a documented way for a token to ask about itself.
 *
 * Kill switch `specs.knowledge_connection_care`, and `specs.knowledge_connections`, without which nothing is called.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { KnowledgeConnectionKind } from '@nexgile/platform-client'
import { isOwnerRow } from '../../authz/own-roles.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { CONNECTION_CHECK_JOB, CONNECTIONS_DUE_JOB, enqueueConnectionCheck } from '../queue.ts'
import { careOn, READABLE_AFTER_END_DAYS } from './access.ts'
import { lookAgain, type ConnectionDeps } from './service.ts'
import { filesCloseAt, findConnection, type ConnectionRow } from './store.ts'

/** Days before the end on which it is said. */
export const WARN_DAYS = [30, 14, 7, 1, 0] as const
/** Less than a day, so that a check does not slip a little further every day. */
const CHECK_AFTER_HOURS = 20
/** One that did not answer may answer now. */
const AGAIN_MINUTES = 50
const EVERY_SECONDS = 3600
const BATCH = 1000
const DAY_MS = 86_400_000

export interface CareDeps {
  connections: ConnectionDeps
  notifier: Pick<Notifier, 'notify'>
}

const dayOf = (at: Date): number => Math.floor(at.getTime() / DAY_MS)

/** The last of the days that is reached at `now`, by the calendar (UTC); null: the end is further away, or long gone. */
export function warningDue(end: Date, now: Date): (typeof WARN_DAYS)[number] | null {
  const left = dayOf(end) - dayOf(now)
  if (left < -READABLE_AFTER_END_DAYS) return null
  return WARN_DAYS.findLast((days) => left <= days) ?? null
}

/** The person who looks after the connection, and the Owners. */
export async function recipientsOf(tx: OrgTx, connection: Pick<ConnectionRow, 'responsibleId'>): Promise<string[]> {
  const rows = await tx.named('knowledge.connections.owners')<{ userId: string }>`
    select m.user_id::text as "userId" from memberships m where m.org_id = ${tx.orgId} and (${isOwnerRow(tx)} or m.user_id = ${connection.responsibleId}::uuid) order by m.user_id`
  return rows.map((r) => r.userId)
}

/** Tells who has to know that the access of this connection ends, or ended. Answers how many people were told now. */
export async function tellOfEnd(deps: Pick<CareDeps, 'notifier'>, tx: OrgTx, connection: ConnectionRow, now: Date): Promise<number> {
  if (connection.state === 'paused') return 0
  const known = connection.credentialExpiresAt
  // refused once is no end yet: a check has to find the same
  const isConfirmed = connection.accessEndedAt && connection.lastCheckedAt && connection.accessEndedAt <= connection.lastCheckedAt
  const refused = isConfirmed && connection.lastErrorCode !== 'credential_expired' && (!known || known > now) ? connection.accessEndedAt : null
  const end = refused ?? known
  const due = end && (refused ? 0 : warningDue(end, now))
  if (!end || due === null) return 0
  const ended = end <= now
  const sent = await deps.notifier.notify(tx, {
    type: 'knowledge.connection_ending',
    orgId: tx.orgId,
    recipients: await recipientsOf(tx, connection),
    payload: {
      connectionId: connection.id,
      name: connection.name,
      system: connection.kind,
      kind: ended ? 'ended' : 'ends',
      ...(connection.config.relay ? { relay: true as const } : {}),
      on: end.toISOString(),
      closesOn: filesCloseAt(connection, end)?.toISOString() ?? null,
    },
    dedupeKey: `knowledge-connection-end:${connection.id}:${refused ? 'refused' : due}:${end.getTime()}`,
  })
  return sent.created
}

interface Due {
  orgId: string
  id: string
  kind: KnowledgeConnectionKind
}

/** `knowledge.connections_due`, every hour: queues the checks that are due, and tells of what ends. */
export async function careForConnections(deps: CareDeps, db: Db): Promise<{ checks: number; told: number }> {
  const { connections } = deps
  const now = new Date(connections.now())
  const cares = (orgId: string) => careOn(orgId) && connections.enabled(orgId)
  const isAsked = ({ orgId, kind }: Due) => kind !== 'mcp' || connections.systems?.(orgId) !== false
  const live = (tx: Parameters<Parameters<Db['system']>[1]>[0]) => tx.fragment`knowledge_connections c join organizations o on o.id = c.org_id where c.state <> 'paused' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`
  const [toCheck, toTell] = await db.system(
    'knowledge.connections',
    async (tx) => [
      await tx.named('knowledge.connections.due_checks')<Due>`
        select c.org_id as "orgId", c.id, c.kind from ${live(tx)}
          and (c.last_checked_at is null or c.last_checked_at < ${now}::timestamptz - make_interval(hours => ${CHECK_AFTER_HOURS}) or c.access_ended_at > c.last_checked_at
            or ((c.last_error_code in ('unreachable', 'too_many_requests') or (c.last_error_code = 'relay_away' and c.kind <> 'relay')) and c.last_checked_at < ${now}::timestamptz - make_interval(mins => ${AGAIN_MINUTES})))
        order by c.last_checked_at nulls first limit ${BATCH}`,
      await tx.named('knowledge.connections.due_ends')<Due>`
        select c.org_id as "orgId", c.id, c.kind from ${live(tx)}
          and (c.credential_expires_at between ${now}::timestamptz - make_interval(days => ${READABLE_AFTER_END_DAYS + 1}) and ${now}::timestamptz + make_interval(days => ${WARN_DAYS[0] + 1})
            or (c.access_ended_at <= c.last_checked_at and c.access_ended_at > ${now}::timestamptz - make_interval(days => ${READABLE_AFTER_END_DAYS + 1})))
        order by c.credential_expires_at limit ${BATCH}`,
    ],
    { name: 'knowledge.connections.due' },
  )
  let checks = 0
  for (const due of toCheck!) {
    const { orgId, id } = due
    if (!cares(orgId) || !isAsked(due)) continue
    await db.withOrg(orgId, (tx) => enqueueConnectionCheck(tx, id, now), { name: 'knowledge.connections.queue_check' })
    checks++
  }
  let told = 0
  for (const due of toTell!) {
    const { orgId, id } = due
    if (!cares(orgId) || !isAsked(due)) continue
    try {
      told += await db.withOrg(
        orgId,
        async (tx) => {
          const connection = await findConnection(tx, id)
          return connection ? tellOfEnd(deps, tx, connection, now) : 0
        },
        { name: 'knowledge.connections.tell_end' },
      )
    } catch (err) {
      // one connection never keeps the others from their notice; the next hour tries it again
      connections.logger.warn('Nobody could be told that the access of a connection ends', { event: 'knowledge.connection_tell_failed', org_id: orgId, connection_id: id, err })
    }
  }
  return { checks, told }
}

export function registerConnectionCareJobs(registry: JobRegistry, deps: CareDeps): void {
  if (registry.has(CONNECTION_CHECK_JOB)) return
  registry.register(CONNECTION_CHECK_JOB, {
    samplePayload: { connectionId: '0195d8a4-6c1e-7a00-8000-000000000001' },
    maxAttempts: 2,
    async handler({ connectionId }, ctx) {
      if (!ctx.orgId || typeof connectionId !== 'string') throw new TypeError(`${CONNECTION_CHECK_JOB}: payload needs connectionId`)
      if (careOn(ctx.orgId)) await lookAgain({ ...deps.connections, db: ctx.db }, ctx.orgId, connectionId)
    },
  })
  registry.register(CONNECTIONS_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { checks, told } = await careForConnections(deps, ctx.db)
      if (checks + told > 0) ctx.log.info('Connections looked after', { event: 'knowledge.connections_cared', checks, told })
    },
  })
}
