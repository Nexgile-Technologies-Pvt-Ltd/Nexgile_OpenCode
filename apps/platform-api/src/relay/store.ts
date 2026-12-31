/**
 * SRC-10 (#913): the rows of a connection's relay, and what they say about the connection.
 *
 * An order and its answer hold names of documents and people: both are encrypted with the organisation's key, bound to their
 * row, and no function here logs one. The names of the sources are the customer's words, which an Owner or Admin sees.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { KNOWLEDGE_CONNECTION_PROBLEMS, type KnowledgeConnectionProblem, type KnowledgeRelay, type RelayGitHost, type RelaySource, type RelayTracker } from '@nexgile/platform-client'
import type { ConnectionConfig, StoredPlace } from '../knowledge/connections/kinds.ts'
import { oneLine } from '../knowledge/sync-rules.ts'
import { isServed, standingOf } from './versions.ts'

/** A relay asks for work at least every half minute. One that was not heard of for this long does not answer now. */
export const SILENT_MS = 2 * 60_000
/** After this long somebody is told. */
export const AWAY_MS = 60 * 60_000

export interface RelayRow {
  id: string
  connectionId: string
  publicKey: string | null
  pairedAt: Date | null
  codeExpiresAt: Date | null
  version: string | null
  sources: RelaySource[]
  /** RPO-9: the Git servers that its file names. */
  gitHosts: RelayGitHost[]
  /** The Jiras that its file names. */
  trackers: RelayTracker[]
  /** MCH-12: how many of the systems that its file names can be used, for programs in workspaces. */
  systems: number
  lastSeenAt: Date | null
  refused: { at: string; source: string; reason: string } | null
  waiting: number
}

const columns = (tx: Tx | OrgTx) => tx.fragment`r.id, r.connection_id as "connectionId", r.public_key as "publicKey", r.paired_at as "pairedAt", r.code_expires_at as "codeExpiresAt", r.version, r.sources, r.git_hosts as "gitHosts", r.trackers,
  r.last_seen_at as "lastSeenAt", r.refused, (select count(*)::int from relay_orders o where o.org_id = r.org_id and o.relay_id = r.id and o.state <> 'answered' and o.expires_at > now()) as waiting,
  (select count(*)::int from relay_systems s where s.org_id = r.org_id and s.relay_id = r.id and s.gone_at is null and s.problem is null) as systems`

export async function relayOfConnection(tx: OrgTx, connectionId: string, opts: { lock?: boolean } = {}): Promise<RelayRow | null> {
  const [row] = await tx.named('relay.of_connection')<RelayRow>`
    select ${columns(tx)} from relays r where r.org_id = ${tx.orgId} and r.connection_id = ${connectionId} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** The relays of the organisation, by their connection. */
export async function relaysOf(tx: OrgTx): Promise<ReadonlyMap<string, RelayRow>> {
  const rows = await tx.named('relay.list')<RelayRow>`select ${columns(tx)} from relays r where r.org_id = ${tx.orgId}`
  return new Map(rows.map((r) => [r.connectionId, r]))
}

export async function insertRelay(tx: OrgTx, connectionId: string): Promise<void> {
  await tx.named('relay.insert')`insert into relays (id, org_id, connection_id) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${connectionId})`
}

/** When it was last heard of: a program that was paired and never started counts from then. */
const heardOf = (relay: Pick<RelayRow, 'lastSeenAt' | 'pairedAt'>): Date | null => (relay.lastSeenAt && relay.pairedAt && relay.lastSeenAt < relay.pairedAt ? relay.pairedAt : (relay.lastSeenAt ?? relay.pairedAt))
export const isSilent = (relay: Pick<RelayRow, 'lastSeenAt'>, now: number): boolean => !relay.lastSeenAt || relay.lastSeenAt.getTime() < now - SILENT_MS
export const isAway = (relay: Pick<RelayRow, 'lastSeenAt' | 'pairedAt'>, now: number): boolean => {
  const at = heardOf(relay)
  return at !== null && at.getTime() < now - AWAY_MS
}

/** Whether it does not answer now, for the page that shows it: people are told only once it `isAway`. */
export const isQuiet = (relay: Pick<RelayRow, 'lastSeenAt' | 'pairedAt'>, now: number): boolean => {
  const at = heardOf(relay)
  return at !== null && at.getTime() < now - SILENT_MS
}

const KNOWN: ReadonlySet<string> = new Set(KNOWLEDGE_CONNECTION_PROBLEMS)
const problemOf = (word: string | null): KnowledgeConnectionProblem | null => (word === null ? null : KNOWN.has(word) ? (word as KnowledgeConnectionProblem) : 'unreachable')

/** The sources that the relay's file names, as the places of its connection. */
export const placesOfRelay = (relay: Pick<RelayRow, 'sources'>): StoredPlace[] =>
  relay.sources.map((s) => {
    const problem = problemOf(s.problem)
    return { ref: s.ref, id: s.ref, name: oneLine(s.name, 255) || s.ref, access: problem ? 'none' : 'read', writable: false, readers: s.readers, system: s.kind, ...(problem ? { problem } : {}) }
  })

/** What is wrong with the connection; null: the relay asks for work, and can use at least one of its sources, Git servers, Jiras or systems. */
export function relayProblem(relay: Pick<RelayRow, 'publicKey' | 'version' | 'lastSeenAt' | 'sources' | 'gitHosts' | 'trackers' | 'systems'>, now: number): KnowledgeConnectionProblem | null {
  if (!relay.publicKey) return 'relay_unpaired'
  if (relay.version && !isServed(standingOf(relay.version), now)) return 'relay_outdated'
  if (isSilent(relay, now)) return 'relay_away'
  if (Number(relay.systems) > 0) return null
  const problems = new Set([...relay.sources, ...relay.gitHosts, ...relay.trackers].map((s) => problemOf(s.problem)))
  if (problems.has(null)) return null
  // the same thing wrong with all of them is what is wrong
  return problems.size === 1 ? [...problems][0]! : 'places_closed'
}

export const RELAY_CONFIG: ConnectionConfig = { credential: 'relay', places: [] }

/** The same as a check of another kind of connection gives it. */
export const foundOf = (relay: RelayRow, now: number) => ({ places: placesOfRelay(relay), missingRights: [], excessRights: [], problem: relayProblem(relay, now) })

export function relayJson(relay: RelayRow, now: number): KnowledgeRelay {
  const standing = relay.version ? standingOf(relay.version) : null
  return {
    pairedAt: relay.pairedAt?.toISOString() ?? null,
    codeExpiresAt: relay.codeExpiresAt && relay.codeExpiresAt.getTime() > now ? relay.codeExpiresAt.toISOString() : null,
    version: relay.version,
    lastSeenAt: relay.lastSeenAt?.toISOString() ?? null,
    newest: standing?.newest ?? standingOf('0.0.0').newest,
    endsAt: standing?.endsAt?.toISOString() ?? null,
    waiting: Number(relay.waiting),
    refused: relay.refused,
    ...(relay.gitHosts.length > 0 ? { gitServers: relay.gitHosts.map((h) => ({ ref: h.ref, kind: h.kind, name: h.name, address: h.address, problem: h.problem })) } : {}),
    ...(relay.trackers.length > 0 ? { trackers: relay.trackers } : {}),
  }
}
