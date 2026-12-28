/** Where a system is that a relay passes requests to (tracker.ts), as the relay's file says it now. */
import type { Db } from '@nexgile/db'
import type { RelayTracker, RelayTrackerKind, ThroughRelay } from '@nexgile/platform-client'
import { baseAddressOf, ConnectionProblem } from '../knowledge/connections/kinds.ts'
import type { RelayPort } from './service.ts'
import { relayOfConnection, relayProblem } from './store.ts'

export interface ThroughDeps {
  db: Pick<Db, 'withOrg'>
  relays?: Pick<RelayPort, 'enabled'>
  now(): number
}

const NAMES: Readonly<Record<RelayTrackerKind, string>> = { jira: 'Jira', confluence: 'Confluence' }

/** What the relay says of it, with its address as we keep addresses. A relay that is away, and a file that does not name it, are a `ConnectionProblem`. */
export async function systemThrough({ db, relays, now }: ThroughDeps, orgId: string, kind: RelayTrackerKind, { connectionId, source }: ThroughRelay): Promise<RelayTracker> {
  if (!relays?.enabled(orgId)) throw new ConnectionProblem('unreachable', 'Relays are turned off for now.')
  const relay = await db.withOrg(orgId, (tx) => relayOfConnection(tx, connectionId), { name: 'relay.system_through' })
  const problem = relay ? relayProblem(relay, now()) : 'relay_unpaired'
  if (problem === 'relay_unpaired' || problem === 'relay_away' || problem === 'relay_outdated') throw new ConnectionProblem(problem, 'The relay does not answer now.')
  const found = relay!.trackers.find((t) => t.ref === source && t.kind === kind)
  if (!found) throw new ConnectionProblem('not_on_relay', `The file of the relay does not name this ${NAMES[kind]}.`)
  return { ...found, address: baseAddressOf(kind === 'jira' ? 'jira_datacenter' : 'confluence_datacenter', found.address) }
}
