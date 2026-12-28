/**
 * RPO-9 (#983): why a request to a Git server behind a relay was not answered by that server, and the words for it. Git prints them in
 * a workspace (`remote: …` or `fatal: remote error: …`), so each says what happened and what helps. The words for a Jira, and for a
 * space that is published to, are in tracker.ts.
 */
import { RELAY_REFUSALS, type RelayRefusal } from '@nexgile/platform-client'

export type GitRelayProblem =
  /** Nothing was heard of the relay for a while (`since`). */
  | 'relay_away'
  /** The connection has no relay: it was removed, never paired, or its version is served no more. */
  | 'relay_missing'
  /** Turned off for the organisation. */
  | 'turned_off'
  /** Every place of the relay is taken. */
  | 'busy'
  /** The relay does not speak of the request any more, or the server's answer broke off. */
  | 'cut'
  | 'too_long'
  /** The relay asked the server, and it did not answer, or refused the relay's own credential. */
  | 'unreachable'
  | 'address_unknown'
  | 'credential_refused'
  | 'wrong_answer'
  /** The server answered with another address, which is not followed: it can be a repository that is not listed. */
  | 'sent_on'
  | RelayRefusal

const OF_SERVER = ['unreachable', 'address_unknown', 'credential_refused', 'wrong_answer', 'too_long'] as const

/** A minute that everybody reads alike. */
export const minuteOf = (at: Date): string => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

const WORDS: Readonly<Record<GitRelayProblem, string>> = {
  relay_away: 'The relay in the network of the Git server does not answer.',
  relay_missing: 'This Git server is reached through a relay in its network, and there is none now. An Owner or Admin can pair one under Settings > Connections.',
  turned_off: 'Git through a relay is turned off for this organisation.',
  busy: 'The relay in the network of the Git server works on other requests. Try again in a minute.',
  cut: 'The connection to the Git server through its relay was cut before everything came: try again.',
  too_long: 'This is longer than what goes through a relay in one request. If it is a push, push fewer commits at a time.',
  unreachable: 'The relay cannot reach the Git server inside its network.',
  address_unknown: 'The relay does not find the address of the Git server inside its network.',
  credential_refused: 'The Git server refuses the credential that the relay has for it. Whoever looks after the relay can give it a new one.',
  wrong_answer: 'What answered the relay under the address of the Git server is no Git server.',
  sent_on: 'The Git server sends this request on to another address, which the relay does not follow. The repository may have a new name, or the server wants a sign-in page first.',
  source_not_listed: 'The file of the relay does not name this Git server any more.',
  host_not_listed: 'The file of the relay does not allow calls to the host of this Git server.',
  repository_not_listed: 'The file of the relay does not list this repository.',
  project_not_listed: 'The file of the relay does not list this project.',
  write_not_allowed: 'The file of the relay does not allow changes in this project.',
  space_not_listed: 'The file of the relay names another space.',
  push_not_allowed: 'The file of the relay allows reading this repository only: nothing can be pushed to it, and no merge request can be made.',
  request_not_allowed: 'The relay does not pass on this request.',
}

const STATUS: Readonly<Record<GitRelayProblem, number>> = {
  relay_away: 503,
  relay_missing: 503,
  turned_off: 503,
  busy: 503,
  cut: 502,
  too_long: 413,
  unreachable: 502,
  address_unknown: 502,
  credential_refused: 502,
  wrong_answer: 502,
  sent_on: 502,
  source_not_listed: 403,
  host_not_listed: 403,
  repository_not_listed: 404,
  project_not_listed: 404,
  write_not_allowed: 403,
  space_not_listed: 404,
  push_not_allowed: 403,
  request_not_allowed: 403,
}

export class GitRelayError extends Error {
  override readonly name = 'GitRelayError'
  readonly status: number

  constructor(
    readonly problem: GitRelayProblem,
    /** `relay_away`: when it was heard of last. */
    readonly since: Date | null = null,
  ) {
    super(problem === 'relay_away' && since ? `The relay in the network of the Git server has not answered since ${minuteOf(since)}.` : WORDS[problem])
    this.status = STATUS[problem]
  }
}

/** The relay's word for what went wrong; one that a later relay has is said as `unreachable`. */
export function problemOfFailure(failed: string): GitRelayError {
  const known = [...RELAY_REFUSALS, ...OF_SERVER, 'cut'].find((word) => word === failed)
  return new GitRelayError((known as GitRelayProblem | undefined) ?? 'unreachable')
}
