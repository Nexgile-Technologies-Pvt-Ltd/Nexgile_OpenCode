/**
 * What one request after the other goes to through the relay in a customer's network (docs/adr/0031-relay-inside-the-company-network.md): a
 * Jira Data Center there, and the space of a Confluence Data Center that approved specs are published to.
 *
 * A connection, or a place to publish to, is one like the others, with these differences:
 *
 * - **It has no credential and no address of its own.** `config.relay` names the relay's connection and the system in the relay's file,
 *   which says the address (through.ts). The relay adds the token.
 * - **Each request goes through the relay** (`viaTracker`), so what reads a Jira, changes a ticket or writes a page works as it is. Only
 *   what jira-requests.ts and confluence-requests.ts know is asked. The relay's file says about which projects, in which of them
 *   something may be changed, and which one space is written in.
 * - **What goes wrong on the way** is a `ConnectionProblem` like any other (`trackerProblemOf`): waiting mends some of it, and the rest
 *   says what whoever looks after the relay can do.
 */
import type { KnowledgeConnectionProblem, RelayTrackerKind, ThroughRelay } from '@nexgile/platform-client'
import { SafeFetchError, type SafeFetchOptions } from '../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../knowledge/connections/kinds.ts'
import type { TrackerRelayPort } from './asked.ts'
import { readConfluenceRequest } from './confluence-requests.ts'
import { GitRelayError, type GitRelayProblem } from './git-errors.ts'
import { readJiraRequest } from './jira-requests.ts'

/** How long a request may take: the relay asks the system first which project or space it is about. */
export const THROUGH_RELAY_MS = 30_000

const READS = { jira: readJiraRequest, confluence: readConfluenceRequest } as const satisfies Record<RelayTrackerKind, unknown>

/** What a request sends along, as bytes; a form or a stream is none that goes through a relay. */
const bytesOf = (body: RequestInit['body']): Uint8Array | null => (typeof body === 'string' ? new TextEncoder().encode(body) : body instanceof Uint8Array ? body : null)

/** A fetch that goes through the relay, for `SafeFetchOptions.via`. `address`: the system's, as the relay says it. */
export function viaTracker(relays: TrackerRelayPort | undefined, orgId: string, kind: RelayTrackerKind, through: ThroughRelay, address: string): NonNullable<SafeFetchOptions['via']> {
  return async (url, init) => {
    try {
      if (!relays) throw new GitRelayError('turned_off')
      const method = init.method ?? 'GET'
      const target = url.href.startsWith(`${address}/`) ? url.href.slice(address.length) : ''
      const body = bytesOf(init.body)
      const asked = READS[kind](method, target, body)
      if (!asked) throw new GitRelayError('request_not_allowed')
      // the relay reads it again, so it gets it as it was asked
      const answer = await relays.tracker(orgId, through.connectionId, through.source, { method: asked.method, path: target, writes: asked.changes, headers: Object.fromEntries(new Headers(init.headers)), body }, { signal: init.signal ?? AbortSignal.timeout(THROUGH_RELAY_MS) })
      return new Response(answer.status === 204 ? null : (answer.body as Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>), { status: answer.status, headers: answer.headers })
    } catch (err) {
      if (!(err instanceof GitRelayError)) throw err
      throw new SafeFetchError(err.problem === 'too_long' ? 'too_large' : 'network', err.message, err.problem)
    }
  }
}

/** What people call the system, and what it is when something else answers at its address. */
const SYSTEMS: Readonly<Record<RelayTrackerKind, { name: string; not: KnowledgeConnectionProblem; place: string }>> = {
  jira: { name: 'Jira', not: 'not_jira', place: 'project' },
  confluence: { name: 'Confluence', not: 'not_confluence', place: 'space' },
}

function problemThrough(problem: GitRelayProblem, kind: RelayTrackerKind): readonly [KnowledgeConnectionProblem, string] | null {
  const { name, not, place } = SYSTEMS[kind]
  switch (problem) {
    case 'relay_away': return ['relay_away', `The relay in the network of this ${name} does not answer.`]
    case 'relay_missing': return ['relay_unpaired', `This ${name} is reached through a relay in its network, and there is none now.`]
    case 'address_unknown': return ['address_unknown', `The relay does not find the address of this ${name} inside its network.`]
    case 'credential_refused': return ['relay_credential_refused', `${name} refused the token that the relay has for it.`]
    case 'wrong_answer': return [not, `What answers the relay at this ${name}'s address is not ${name}.`]
    case 'sent_on': return ['address_invalid', 'The address in the file of the relay sends requests on to another one.']
    case 'source_not_listed': return ['not_on_relay', `The file of the relay does not name this ${name} any more.`]
    case 'host_not_listed': return ['host_not_listed', `The file of the relay does not allow calls to the host of this ${name}.`]
    case 'project_not_listed':
    case 'space_not_listed': return ['places_closed', `The file of the relay does not list this ${place}.`]
    case 'write_not_allowed': return ['relay_writes_off', `The file of the relay does not allow changes in this ${place}.`]
    case 'request_not_allowed': return ['relay_outdated', 'The relay does not know a request that is needed. Install its newest version.']
    default: return null
  }
}

/** A call that failed on its way through the relay as the problem it is; null: it is one that every connection can have. */
export function trackerProblemOf(err: unknown, kind: RelayTrackerKind): ConnectionProblem | null {
  if (!(err instanceof SafeFetchError)) return null
  if (err.detail === 'busy') return new BusyProblem('too_many_requests', 'The relay works on other requests.', '30')
  const known = problemThrough(err.detail as GitRelayProblem, kind)
  return known && new ConnectionProblem(...known)
}
