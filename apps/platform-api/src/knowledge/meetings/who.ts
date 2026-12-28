/**
 * KNW-6 (#1945): who of a meeting is from outside the organisation. Whoever is a member here, or has an address of a domain that the
 * organisation verified or that the signed-in person has here (unless it is one where anybody gets an address), is not. Whom the place
 * itself calls a colleague is not either. Of everybody else nobody can say it, and they count as from outside: a meeting then waits for its
 * person, who knows them.
 */
import type { OrgTx } from '@nexgile/db'
import { ARRIVING_MEETING_LIMITS } from '@nexgile/platform-client'
import { isPublicEmailDomain } from '../../modules/sso/public-email-domains.ts'
import type { Participant } from './place.ts'

export interface Ours {
  addresses: ReadonlySet<string>
  domains: ReadonlySet<string>
  /** Members by name, as `wordsOf` has it: a transcript names who spoke, and has no address. */
  names: ReadonlySet<string>
}

const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1).toLowerCase()
/** "Schmidt, Anna" and "Anna Schmidt" are one; so is the name with what a place writes behind it, as in "Anna Schmidt (Fabrikam)". */
const wordsOf = (name: string): string => (name.normalize('NFKC').replace(/\([^)]*\)/g, ' ').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).sort().join(' ')

export async function oursOf(tx: OrgTx, userId: string): Promise<Ours> {
  const people = await tx.named('knowledge.meetings.members')<{ address: string; name: string | null; mine: boolean }>`
    select u.primary_email as address, u.display_name as name, u.id = ${userId} as mine from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and u.deleted_at is null`
  const verified = await tx.named('knowledge.meetings.domains')<{ domain: string }>`select domain::text as domain from org_domains where org_id = ${tx.orgId} and state = 'verified'`
  const own = people.filter((p) => p.mine && p.address).map((p) => domainOf(p.address)).filter((d) => !isPublicEmailDomain(d))
  return {
    addresses: new Set(people.flatMap((p) => (p.address ? [p.address.toLowerCase()] : []))),
    domains: new Set([...verified.map((v) => v.domain.toLowerCase()), ...own]),
    names: new Set(people.flatMap((p) => (p.name && wordsOf(p.name) ? [wordsOf(p.name)] : []))),
  }
}

export interface Outside {
  /** Null: the place does not say who was there. */
  count: number | null
  names: string[]
}
/** A meeting whose people are not told counts as one with somebody from outside. */
export const isOutside = (outside: Outside): boolean => outside.count !== 0

export function outsideAmong(people: readonly Participant[] | null, ours: Ours): Outside {
  if (people === null) return { count: null, names: [] }
  const found = people.filter(({ address, inside }) => inside !== true && !(address !== null && (ours.addresses.has(address.toLowerCase()) || (inside === null && ours.domains.has(domainOf(address))))))
  return { count: found.length, names: namesOf(found.flatMap((p) => p.name ?? p.address ?? [])) }
}

/** Who spoke although nobody invited them: with the address to join, anybody comes in. */
export function uninvited(speakers: readonly string[], invited: readonly Participant[] | null, ours: Ours): string[] {
  const known = new Set((invited ?? []).flatMap((p) => [p.name, p.address?.split('@')[0]?.replace(/[._-]/g, ' ')]).flatMap((n) => (n ? [wordsOf(n)] : [])))
  return namesOf(speakers.filter((name) => wordsOf(name) !== '' && !known.has(wordsOf(name)) && !ours.names.has(wordsOf(name))))
}

const namesOf = (names: readonly string[]) => [...new Set(names)].slice(0, ARRIVING_MEETING_LIMITS.outsideNamed).map((n) => n.slice(0, 200))
