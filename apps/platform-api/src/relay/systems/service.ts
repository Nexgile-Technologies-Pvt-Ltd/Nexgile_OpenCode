/**
 * MCH-12 (#2337): the systems of the companies' networks (docs/cloud/inner-systems.md): what a relay offers is written down, an Owner or
 * Admin says for whom each one is open, and a workspace's runner hears of those that are open for it. The connections are tunnels.ts's.
 *
 * Nothing is open until somebody opens it, and only as what it was then: when the relay's file changes a system's address, names or port, it
 * is closed again until somebody looked at it.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import {
  NETWORK_LIMITS,
  RELAY_LIMITS,
  type NetworkRelay,
  type NetworkSystem,
  type NetworkSystemList,
  type NetworkSystemUse,
  type RelaySystemsBody,
  type SetSystemAccessBody,
} from '@nexgile/platform-client'
import type { RunnerSystems } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { RULE_SETS_FLAG, ruleSetsOn } from '../../modules/rule-sets/switch.ts'
import type { SignedIn } from '../service.ts'
import { isSilent } from '../store.ts'
import { compareVersions, isServed, standingOf } from '../versions.ts'
import { authorityProblem } from './authority.ts'
import { PRIVATE_NETWORK_FLAG, SYSTEMS_CHANNEL } from './rules.ts'
import {
  countSystems,
  findSystem,
  knownRepositories,
  knownRuleSets,
  knownWorkspaces,
  listSystems,
  lockSystem,
  relaysOfPage,
  setOpenings,
  storeOffer,
  systemJson,
  systemOffered,
  systemsFor,
  usesOf,
  whoOpens,
  type RelayOfPage,
  type SystemFor,
} from './store.ts'
import { SystemTunnels, type TunnelDeps } from './tunnels.ts'

/** The first version that knows systems. */
const SINCE = '1.4.0'

export interface RelaySystemsDeps extends TunnelDeps {
  auditSink: AuditSink
}

export interface Changer {
  userId: string
  requestId: string | null
  ip: string | null
  userAgent: string | null
}

const encoded = (parts: unknown[]): string => Buffer.from(JSON.stringify(parts)).toString('base64url')
const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'cursor', message: 'is not a cursor of this list' }] })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function decoded(cursor: string): unknown[] {
  try {
    const parts: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(parts)) return parts
  } catch {
    // said below
  }
  throw badCursor()
}
const dateOf = (value: unknown): Date => {
  const at = new Date(typeof value === 'number' ? value : NaN)
  if (Number.isNaN(at.getTime())) throw badCursor()
  return at
}
const idOf = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw badCursor()
  return value
}

export class RelaySystems {
  readonly tunnels: SystemTunnels

  constructor(private readonly deps: RelaySystemsDeps) {
    this.tunnels = new SystemTunnels(deps)
  }

  enabled(orgId: string): boolean {
    return this.deps.enabled(orgId)
  }
  requireOn(orgId: string): void {
    if (!this.enabled(orgId)) throw new ApiError('feature_disabled', 'Systems in the network of the organisation are turned off for now.', { details: { flag: PRIVATE_NETWORK_FLAG } })
  }

  // ── a relay's file ─────────────────────────────────────────────────────────

  /** What the relay offers now. Whatever it does not name any more is closed. */
  async offered(me: SignedIn, body: RelaySystemsBody): Promise<void> {
    this.requireOn(me.orgId)
    const at = new Date(this.deps.now())
    if (body.authority !== null) {
      const problem = authorityProblem(body.authority, body.systems.flatMap((s) => s.hosts), at.getTime())
      // one that is good for other names could stand in for any address of the internet
      if (problem) throw new ApiError('validation_failed', 'This certificate is not one for the names of these systems alone.', { details: [{ path: 'authority', message: 'is not a certificate for these names alone', reason: problem }] })
    }
    const { closed } = await this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        await tx.named('systems.told')`update relays set systems_authority = ${body.authority}, systems_told_at = ${at}, version = ${body.version} where org_id = ${tx.orgId} and id = ${me.relayId}`
        const stored = await storeOffer(tx, me.relayId, body.systems, at)
        if (stored.changed) await this.changed(tx)
        return stored
      },
      { name: 'systems.offered' },
    )
    this.deps.logger.info('A relay said what systems it offers', { event: 'systems.offered', org_id: me.orgId, connection_id: me.connectionId, systems: body.systems.length, closed: closed.length })
  }

  /** Runners and connections look again. */
  private async changed(tx: OrgTx): Promise<void> {
    await tx.named('systems.changed')`select pg_notify(${SYSTEMS_CHANNEL}, ${tx.orgId})`
  }

  // ── a workspace's runner ───────────────────────────────────────────────────

  /** What a runner has to know. Null: the switch is off, and there is nothing. */
  async forRunner(tx: OrgTx, workspaceId: string): Promise<RunnerSystems | null> {
    if (!this.enabled(tx.orgId)) return null
    const all = (await systemsFor(tx, workspaceId)).filter((s) => !s.hosts.some(this.deps.isTaken))
    const open = all.filter((s) => s.isOpen)
    const said = (systems: readonly SystemFor[]) => {
      const seen = new Map(systems.map((s) => [`${s.port} ${[...s.hosts].sort().join(' ')}`, { hosts: s.hosts, port: Number(s.port), kind: s.kind }]))
      return [...seen.values()]
    }
    // the relay answers with its own certificate where it reads what goes through
    const authorities = [...new Set(open.flatMap((s) => (s.authority && s.kind !== 'http' && s.kind !== 'tcp' ? [s.authority] : [])))]
    const list = { open: said(open), closed: said(all.filter((s) => !s.isOpen)), authorities, openers: all.length > 0 ? await whoOpens(tx) : [] }
    return { version: versionOf(list), ...list }
  }

  /** What somebody chooses as the place of a database that chats ask (WIS-4), which opens it for that database. Null: no relay offers it, or not under this name. */
  async forDatabase(tx: OrgTx, systemId: string): Promise<SystemFor | null> {
    this.requireOn(tx.orgId)
    const system = await systemOffered(tx, systemId)
    return system && !system.hosts.some(this.deps.isTaken) ? system : null
  }

  // ── the page ───────────────────────────────────────────────────────────────

  private stateOf(r: RelayOfPage): NetworkRelay['state'] {
    const now = this.deps.now()
    if (!r.publicKey) return 'unpaired'
    if (r.version && !isServed(standingOf(r.version), now)) return 'outdated'
    if (isSilent(r, now)) return 'away'
    return r.version && compareVersions(r.version, SINCE) < 0 ? 'old' : 'connected'
  }

  async list(tx: OrgTx, { q, limit, cursor }: { q?: string | undefined; limit: number; cursor?: string | undefined }): Promise<NetworkSystemList> {
    const now = this.deps.now()
    const parts = cursor ? decoded(cursor) : null
    const place = parts?.[2]
    if (parts && (typeof place !== 'number' || !Number.isSafeInteger(place) || place < 0 || place > RELAY_LIMITS.systems * 10)) throw badCursor()
    const after = parts ? { relayAt: dateOf(parts[0]), relayId: idOf(parts[1]), place: place as number, id: idOf(parts[3]) } : null
    const rows = await listSystems(tx, { q: q || null, limit: limit + 1, after, now })
    const items = rows.slice(0, limit)
    const last = items.at(-1)
    return {
      relays: (await relaysOfPage(tx)).map((r) => ({ id: r.id, name: r.name, state: this.stateOf(r), lastSeenAt: r.lastSeenAt?.toISOString() ?? null, systems: Number(r.systems) })),
      items: items.map((s) => systemJson(s, this.deps.isTaken)),
      nextCursor: rows.length > limit && last ? encoded([last.relayAt.getTime(), last.relayId, Number(last.place), last.id]) : null,
      total: await countSystems(tx, q || null),
    }
  }

  async setAccess(tx: OrgTx, by: Changer, systemId: string, body: SetSystemAccessBody): Promise<NetworkSystem> {
    const now = this.deps.now()
    const before = await lockSystem(tx, systemId)
    if (!before) throw new ApiError('not_found')
    const seen = async () => systemJson((await findSystem(tx, systemId, now))!, this.deps.isTaken)
    if (Number(before.version) !== body.version) throw new ApiError('conflict', 'This system was changed meanwhile. Look at it again.', { details: { reason: 'changed_meanwhile', system: await seen() } })
    const [workspaceIds, repositoryIds, ruleSetIds] = [body.workspaceIds, body.repositoryIds, body.ruleSetIds].map((ids) => [...new Set(ids)]) as [string[], string[], string[]]
    const unknown = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message, reason: 'unknown' }] })
    if ((await knownWorkspaces(tx, workspaceIds)).length < workspaceIds.length) throw unknown('workspaceIds', 'names a workspace that does not exist')
    if ((await knownRepositories(tx, repositoryIds)).length < repositoryIds.length) throw unknown('repositoryIds', 'names a repository that is not connected')
    if (ruleSetIds.length > 0 && !ruleSetsOn(tx.orgId)) throw new ApiError('feature_disabled', 'Sets of rules are turned off for now.', { details: { flag: RULE_SETS_FLAG } })
    if ((await knownRuleSets(tx, ruleSetIds)).length < ruleSetIds.length) throw unknown('ruleSetIds', 'names a set of rules that does not exist')
    const system = await seen()
    if (body.openFor !== 'nobody' && (system.problem === 'gone' || system.problem === 'name_taken')) {
      throw new ApiError('conflict', system.problem === 'gone' ? 'The relay does not offer this system any more.' : 'A name of this system is one that Nexgile needs itself.', { details: { reason: system.problem } })
    }
    await setOpenings(tx, systemId, { openFor: body.openFor, workspaceIds, repositoryIds, ruleSetIds, by: by.userId, at: new Date(now) })
    const after = await seen()
    await this.deps.auditSink.record(
      {
        action: 'network.system_access_changed',
        orgId: tx.orgId,
        actor: { type: 'user', id: by.userId },
        target: { type: 'network_system', id: systemId },
        outcome: 'success',
        details: accessDetails(system, after),
        requestId: by.requestId,
        ip: by.ip,
        userAgent: by.userAgent,
      },
      tx,
    )
    await this.changed(tx)
    return after
  }

  async uses(tx: OrgTx, systemId: string, { limit, cursor }: { limit: number; cursor?: string | undefined }): Promise<{ items: NetworkSystemUse[]; nextCursor: string | null }> {
    if (!(await findSystem(tx, systemId, this.deps.now()))) throw new ApiError('not_found')
    const parts = cursor ? decoded(cursor) : null
    const rows = await usesOf(tx, systemId, limit + 1, parts ? { hour: dateOf(parts[0]), id: idOf(parts[1]) } : null)
    const items = rows.slice(0, limit)
    const last = items.at(-1)
    return {
      items: items.map((u) => ({
        hour: u.hour.toISOString(),
        firstAt: u.firstAt.toISOString(),
        lastAt: u.lastAt.toISOString(),
        workspace: u.workspaceId === null ? null : { id: u.workspaceId, name: u.programName },
        database: u.dataConnectionId === null ? null : { id: u.dataConnectionId, name: u.programName },
        person: u.person ? { id: u.person, name: (u.personName ?? '').slice(0, 200) } : null,
        connections: u.connections,
        requests: u.requests,
        refused: u.refused,
        bytesUp: u.bytesUp,
        bytesDown: u.bytesDown,
      })),
      nextCursor: rows.length > limit && last ? encoded([last.hour.getTime(), last.id]) : null,
    }
  }
}

/** For the audit log: for whom it is open now and was not before, and the other way round. */
function accessDetails(before: NetworkSystem, after: NetworkSystem) {
  const ids = ({ access }: NetworkSystem) => [...access.workspaces, ...access.repositories, ...access.ruleSets].map((x) => x.id)
  const [was, now] = [new Set(ids(before)), new Set(ids(after))]
  return {
    host: after.hosts[0]!,
    port: after.port,
    open_for_was: before.access.changed ? ('nobody' as const) : before.access.openFor,
    open_for: after.access.openFor,
    added: [...now].filter((id) => !was.has(id)),
    removed: [...was].filter((id) => !now.has(id)),
  }
}

const versionOf = (list: object): string => `sy_${createHash('sha256').update(JSON.stringify(list)).digest('base64url').slice(0, 22)}`

export const USES_KEPT_MS = NETWORK_LIMITS.usesKeptDays * 86_400_000
