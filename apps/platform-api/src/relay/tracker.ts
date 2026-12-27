/**
 * A Jira Data Center inside a customer's network, which the relay there reaches (docs/adr/0031-relay-inside-the-company-network.md).
 *
 * Its connection is one like the others, with these differences:
 *
 * - **It has no credential and no address of its own.** `config.relay` names the relay's connection and the Jira in the relay's file,
 *   which says the address. The relay adds the token.
 * - **Each request goes through the relay** (`viaTracker`), so what reads a Jira, and what changes a ticket, works as it is. Only what
 *   jira-requests.ts knows is asked. The relay's file says about which projects, and in which of them something may be changed.
 * - **What goes wrong on the way** is a `ConnectionProblem` like any other (`trackerProblemOf`): waiting mends some of it, and the rest
 *   says what whoever looks after the relay can do.
 */
import type { KnowledgeConnectionProblem, ThroughRelay } from '@nexgile/platform-client'
import { SafeFetchError, type SafeFetchOptions } from '../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../knowledge/connections/kinds.ts'
import type { TrackerRelayPort } from './asked.ts'
import { GitRelayError, type GitRelayProblem } from './git-errors.ts'
import { readJiraRequest } from './jira-requests.ts'

/** How long a request may take: the relay asks Jira first which project it is about. */
export const THROUGH_RELAY_MS = 30_000

/** A fetch that goes through the relay, for `SafeFetchOptions.via`. `address`: the Jira's, as the relay says it. */
export function viaTracker(relays: TrackerRelayPort | undefined, orgId: string, through: ThroughRelay, address: string): NonNullable<SafeFetchOptions['via']> {
  return async (url, init) => {
    try {
      if (!relays) throw new GitRelayError('turned_off')
      const method = init.method ?? 'GET'
      const target = url.href.startsWith(`${address}/`) ? url.href.slice(address.length) : ''
      const body = typeof init.body === 'string' ? new TextEncoder().encode(init.body) : null
      const asked = readJiraRequest(method, target, body)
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

const PROBLEMS: Readonly<Partial<Record<GitRelayProblem, readonly [KnowledgeConnectionProblem, string]>>> = {
  relay_away: ['relay_away', 'The relay in the network of this Jira does not answer.'],
  relay_missing: ['relay_unpaired', 'This Jira is reached through a relay in its network, and there is none now.'],
  address_unknown: ['address_unknown', 'The relay does not find the address of this Jira inside its network.'],
  credential_refused: ['relay_credential_refused', 'Jira refused the token that the relay has for it.'],
  wrong_answer: ['not_jira', "What answers the relay at this Jira's address is not Jira."],
  sent_on: ['address_invalid', 'The address in the file of the relay sends requests on to another one.'],
  source_not_listed: ['not_on_relay', 'The file of the relay does not name this Jira any more.'],
  host_not_listed: ['host_not_listed', 'The file of the relay does not allow calls to the host of this Jira.'],
  project_not_listed: ['places_closed', 'The file of the relay does not list this project.'],
  write_not_allowed: ['relay_writes_off', 'The file of the relay does not allow changes in this project.'],
  request_not_allowed: ['relay_outdated', 'The relay does not know a request that is needed. Install its newest version.'],
}

/** A call that failed on its way through the relay as the problem it is; null: it is one that every connection can have. */
export function trackerProblemOf(err: unknown): ConnectionProblem | null {
  if (!(err instanceof SafeFetchError)) return null
  if (err.detail === 'busy') return new BusyProblem('too_many_requests', 'The relay works on other requests.', '30')
  const known = PROBLEMS[err.detail as GitRelayProblem]
  return known ? new ConnectionProblem(...known) : null
}
