/**
 * Who wrote a message, from the connection it came over: the cloud runner checks every connection's
 * token, so the name is the platform's and never one that a client gives itself. Undefined on the
 * desktop, where one person uses the app, and for the platform's own calls.
 */

import type { MessageAuthor } from '@nexgile/core'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { hasCloudRight, isTheirWorkspace } from '@nexgile/shared/protocol/cloud-rights'
import type { Principal } from '../transport/types'

/** What each person was in the workspace at their latest call. In memory only: after a restart it is known again with their next one. */
const known = new Map<string, Pick<Principal, 'role' | 'rights' | 'timeZone'>>()

export function authorOf(principal: Principal | undefined): MessageAuthor | undefined {
  if (principal?.kind !== 'person') return undefined
  known.set(principal.sub, { role: principal.role, ...(principal.rights ? { rights: principal.rights } : {}), ...(principal.timeZone ? { timeZone: principal.timeZone } : {}) })
  return { id: principal.sub, name: principal.name.trim() || principal.sub }
}

/** The options of a message as a client sent them, with its real author (or the person the platform sends it for) in place of any it names. */
export function withAuthor(options: SendMessageOptions | undefined, principal: Principal | undefined): SendMessageOptions | undefined {
  const author = authorOf(principal)
  const actsFor = principal?.kind === 'platform' && principal.actingFor ? [principal.actingFor.sub] : undefined
  if (!author && !actsFor && !options?.author && !options?.actsFor && !options?.outside) return options
  const { author: _claimed, actsFor: _named, outside: _said, ...rest } = options ?? {}
  return { ...rest, ...(author ? { author } : actsFor ? { actsFor } : {}) }
}

/** Whom what this connection asks for is done for: the person, or the one a service of the platform calls for. */
export const personBehind = (principal: Principal | undefined): string | undefined => (principal?.kind === 'person' ? principal.sub : principal?.actingFor?.sub)

/** Whether a person may change what only the workspace's owner changes, by their latest call. False for somebody who made none. */
export function mayChangeWorkspace(personId: string): boolean {
  const who = known.get(personId)
  return !!who && isTheirWorkspace(who) && hasCloudRight(who, 'cowork.settings')
}

/** The time zone in which all these people sit, by their latest calls. Undefined when one is not known, or when they sit in several. */
export function timeZoneOfPeople(ids: readonly string[] | undefined): string | undefined {
  const zones = new Set((ids ?? []).map(id => known.get(id)?.timeZone))
  return zones.size === 1 ? [...zones][0] : undefined
}
