/**
 * The rules of a Jira Data Center that a relay in the customer's network reaches, without React: which ones can be chosen on the
 * Connections page, and which connections go through a relay.
 *
 * The relay's own file has the address, the projects and what the relay signs in with, so nothing of that is asked here.
 */
import type { KnowledgeConnection, ThroughRelay } from '@nexgile/platform-client'

type Relayed = Pick<KnowledgeConnection, 'name' | 'through'>
type Listed = Relayed & Pick<KnowledgeConnection, 'id' | 'relay' | 'lastErrorCode'>

/** Of a relay's own connection: nothing gets through it now, whatever it said last of the servers behind it. */
export const isAwayRelay = (c: Pick<KnowledgeConnection, 'lastErrorCode'>): boolean => c.lastErrorCode === 'relay_away' || c.lastErrorCode === 'relay_unpaired' || c.lastErrorCode === 'relay_outdated'

export interface JiraChoice {
  /** `<connectionId>/<ref>`. */
  value: string
  name: string
  address: string
  /** The name of the relay's connection. */
  relay: string
  /** What the relay says is wrong with it, or that nothing was heard of the relay for a while. */
  problem: string | null
}

export interface JiraChoices {
  /** Relays that were connected, with a Jira or without. */
  relays: number
  servers: JiraChoice[]
  /** The names of those that are connected already. */
  connected: string[]
}

/** The connection that this Jira of a relay has already. */
export const connectedAs = <C extends Relayed>(connections: readonly C[], relayId: string, ref: string): C | undefined => connections.find(c => c.through?.connectionId === relayId && c.through.source === ref)

/** The connections that stop working when this relay is removed. */
export const throughRelay = <C extends Relayed>(connections: readonly C[], relayId: string): C[] => connections.filter(c => c.through?.connectionId === relayId)

export function jiraChoices(connections: readonly Listed[]): JiraChoices {
  const relays = connections.filter(c => c.relay)
  const all = relays.flatMap(relay => (relay.relay?.trackers ?? []).map(server => ({ relay, server })))
  const isConnected = ({ relay, server }: (typeof all)[number]) => connectedAs(connections, relay.id, server.ref) !== undefined
  return {
    relays: relays.length,
    servers: all.filter(one => !isConnected(one)).map(({ relay, server }) => ({
      value: `${relay.id}/${server.ref}`,
      name: server.name,
      address: server.address,
      relay: relay.name,
      problem: isAwayRelay(relay) ? relay.lastErrorCode : server.problem,
    })),
    connected: all.filter(isConnected).map(({ server }) => server.name),
  }
}

/** The value of a choice, as the service takes it. */
export function relayedJira(value: string): ThroughRelay {
  const at = value.indexOf('/')
  return { connectionId: value.slice(0, at), source: value.slice(at + 1) }
}
