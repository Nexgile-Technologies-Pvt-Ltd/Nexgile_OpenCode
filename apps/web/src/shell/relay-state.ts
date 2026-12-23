/**
 * RPO-9 (#983): why nothing comes through to a Git server behind a relay, in the same words wherever a repository of it is shown: on the
 * Git settings page, in a new workspace and on a project's repositories.
 */
import type { GitRelayState } from '@nexgile/platform-client'
import { dateTimeFormat } from '../format'

const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  relay_away: 'cloud.gitRelay.problem.away',
  relay_missing: 'cloud.gitRelay.problem.missing',
  source_not_listed: 'cloud.gitRelay.problem.notNamed',
  host_not_listed: 'cloud.gitRelay.problem.hostNotListed',
  credential_refused: 'cloud.gitRelay.problem.refused',
  address_unknown: 'cloud.gitRelay.problem.addressUnknown',
  unreachable: 'cloud.gitRelay.problem.unreachable',
  wrong_answer: 'cloud.gitRelay.problem.wrongAnswer',
}

/** The words for a reason; one that a later relay says is worded in general. */
export const relayProblemKey = (reason: string): string => (Object.hasOwn(PROBLEM_KEYS, reason) ? PROBLEM_KEYS[reason]! : 'cloud.gitRelay.problem.other')

/** "14:05" for a time of today, "23 Dec 2026, 14:05" for another day. */
export function sinceWhen(iso: string, locale: string, now: number, timeZone?: string): string {
  const zone = timeZone ? { timeZone } : {}
  const day = dateTimeFormat(locale, { dateStyle: 'short', ...zone })
  const at = new Date(iso)
  return dateTimeFormat(locale, { ...(day.format(at) === day.format(new Date(now)) ? {} : { dateStyle: 'medium' }), timeStyle: 'short', ...zone }).format(at)
}

export interface RelayProblem {
  key: string
  values?: { time: string }
}

/** What is wrong now; null: requests come through, or the server is not behind a relay. */
export function relayProblem(relay: Pick<GitRelayState, 'problem' | 'lastSeenAt'> | undefined, locale: string, now: number, timeZone?: string): RelayProblem | null {
  if (!relay?.problem) return null
  if (relay.problem !== 'relay_away') return { key: relayProblemKey(relay.problem) }
  return relay.lastSeenAt ? { key: relayProblemKey('relay_away'), values: { time: sinceWhen(relay.lastSeenAt, locale, now, timeZone) } } : { key: relayProblemKey('relay_missing') }
}
