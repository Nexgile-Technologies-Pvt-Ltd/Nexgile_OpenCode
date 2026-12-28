/**
 * The rules of a system that a relay in the customer's network passes requests to, without React: a Jira Data Center that is connected on
 * the Connections page, and a space of a Confluence Data Center that approved specs are published to. Which ones can be chosen, and what
 * goes through a relay.
 *
 * The relay's own file has the address, the projects or the space, and what the relay signs in with, so nothing of that is asked here.
 */
import type { KnowledgeConnection, PublishTarget, RelayTrackerKind, ThroughRelay } from '@nexgile/platform-client'

/** A connection, or a place to publish to. */
type Relayed = Pick<KnowledgeConnection | PublishTarget, 'name' | 'through'>
type Listed = Relayed & Pick<KnowledgeConnection, 'id' | 'relay' | 'lastErrorCode'>

/** Of a relay's own connection: nothing gets through it now, whatever it said last of the servers behind it. */
export const isAwayRelay = (c: Pick<KnowledgeConnection, 'lastErrorCode'>): boolean => c.lastErrorCode === 'relay_away' || c.lastErrorCode === 'relay_unpaired' || c.lastErrorCode === 'relay_outdated'

/** The systems of one kind that the relay's file names. */
export const trackersOf = (c: Pick<KnowledgeConnection, 'relay'>, kind: RelayTrackerKind) => (c.relay?.trackers ?? []).filter(server => server.kind === kind)

export interface RelayedChoice {
  /** `<connectionId>/<ref>`. */
  value: string
  name: string
  address: string
  /** Of a Confluence: the key of the space. */
  space: string | null
  /** The name of the relay's connection. */
  relay: string
  /** What the relay says is wrong with it, or that nothing was heard of the relay for a while. */
  problem: string | null
}

export interface RelayedChoices {
  /** Relays that were connected, with one of these or without. */
  relays: number
  servers: RelayedChoice[]
  /** The names of those that are connected already. */
  connected: string[]
}

/** The connection, or the place to publish to, that this one of a relay is already. */
export const connectedAs = <C extends Relayed>(connections: readonly C[], relayId: string, ref: string): C | undefined => connections.find(c => c.through?.connectionId === relayId && c.through.source === ref)

/** What stops working when this relay is removed. */
export const throughRelay = <C extends Relayed>(connections: readonly C[], relayId: string): C[] => connections.filter(c => c.through?.connectionId === relayId)

function choicesOf(kind: RelayTrackerKind, connections: readonly Listed[], uses: readonly Relayed[]): RelayedChoices {
  const relays = connections.filter(c => c.relay)
  const all = relays.flatMap(relay => trackersOf(relay, kind).map(server => ({ relay, server })))
  const isConnected = ({ relay, server }: (typeof all)[number]) => connectedAs(uses, relay.id, server.ref) !== undefined
  return {
    relays: relays.length,
    servers: all.filter(one => !isConnected(one)).map(({ relay, server }) => ({
      value: `${relay.id}/${server.ref}`,
      name: server.name,
      address: server.address,
      space: server.space ?? null,
      relay: relay.name,
      problem: isAwayRelay(relay) ? relay.lastErrorCode : server.problem,
    })),
    connected: all.filter(isConnected).map(({ server }) => server.name),
  }
}

/** The Jiras that can be connected. */
export const jiraChoices = (connections: readonly Listed[]): RelayedChoices => choicesOf('jira', connections, connections)

/** The spaces that can be added as a place to publish to. */
export const spaceChoices = (connections: readonly Listed[], targets: readonly Relayed[]): RelayedChoices => choicesOf('confluence', connections, targets)

/** The value of a choice, as the service takes it. */
export function throughOf(value: string): ThroughRelay {
  const at = value.indexOf('/')
  return { connectionId: value.slice(0, at), source: value.slice(at + 1) }
}
