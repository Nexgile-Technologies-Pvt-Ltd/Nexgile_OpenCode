/** The people of the company map (CMP-1): who decides, who is responsible for an entry, and how many there are. */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { Approved } from '@nexgile/agent-ontology/entry'
import type { StudioPerson } from '@nexgile/platform-client'
import { memberMay } from '../authz/own-roles.ts'
import type { RequestContext } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { textList, uuidList } from '../studio/lists.ts'
import { person } from '../studio/projects/store.ts'
import type { Viewer } from './access.ts'

/**
 * A person in front of the page, with their session. Only `signedIn` makes one, out of the request itself: no token, no job and no agent ever is one, whoever they work for. What makes an
 * entry count takes it as its first argument, so whoever adds a way to approve cannot do it without one.
 */
export class SignedIn {
  private constructor(readonly userId: string) {}

  static of({ principal }: Pick<RequestContext, 'principal'>): SignedIn {
    // also not the settings API, which runs the routes of a page for a token (http/acting.ts)
    if (principal.kind !== 'user') throw new ApiError('forbidden', 'Only a person who is signed in decides about the company map.')
    return new SignedIn(principal.userId)
  }
}

export interface People {
  /** Everybody in the organisation. */
  members: number
  /** Those who may approve in the map. */
  approvers: number
}

/** Counted at the moment of the decision: whoever is alone approves what they wrote themselves. */
export async function countPeople(tx: OrgTx): Promise<People> {
  const [row] = await tx.named('company_map.people')<People>`
    select count(*)::int as members, (count(*) filter (where ${memberMay(tx, 'company_map.approve')}))::int as approvers from memberships m where m.org_id = ${tx.orgId}`
  return row!
}
export const isAlone = ({ members }: People): boolean => members === 1
/** This person wrote it, or a part of it, so somebody else has to approve it. */
export const isYours = (writers: readonly string[] | null | undefined, { userId }: Pick<Viewer, 'userId'>, people: People): boolean => userId !== null && writers?.includes(userId) === true && !isAlone(people)

const OF_PERSON = /^person:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i
/** The id in `person:<id>`, or null for an address, a role or anything else. */
export const personIdIn = (name: unknown): string | null => (typeof name === 'string' ? (OF_PERSON.exec(name)?.[1]?.toLowerCase() ?? null) : null)

/** How the members of the organisation are called for each other (`u`: users). Whoever has not given a name yet is called by their address, and not "somebody who is no longer here". */
export const memberName = (tx: OrgTx): SqlFragment => tx.fragment`coalesce(nullif(btrim(u.display_name), ''), u.primary_email::text)`

/** A member of the organisation, by `person:` and their id or their address. Null: nobody is. */
export async function memberNamed(tx: OrgTx, owner: string): Promise<StudioPerson | null> {
  const name = owner.slice('person:'.length)
  const [row] = await tx.named('company_map.member')<{ id: string; name: string | null }>`
    select u.id, ${memberName(tx)} as name from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and (lower(u.primary_email::text) = lower(${name}) or u.id::text = lower(${name}))`
  return row ? person(row.id, row.name) : null
}

/** The ids of the members with these addresses, by the address in small letters. */
export async function membersAt(tx: OrgTx, addresses: readonly string[]): Promise<Map<string, string>> {
  const all = [...new Set(addresses.map((one) => one.toLowerCase()))]
  const rows = all.length === 0 ? [] : await tx.named('company_map.members_at')<{ id: string; address: string }>`
    select u.id, lower(u.primary_email::text) as address from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and lower(u.primary_email::text) = any(${textList(tx, all)})`
  return new Map(rows.map(({ id, address }) => [address, id]))
}

/** How these people are called, also those who are not in the organisation any more. An account that was deleted is not among them. */
export async function namesOfPeople(tx: OrgTx, ids: ReadonlyArray<string | null>): Promise<(id: string | null) => StudioPerson | null> {
  const wanted = [...new Set(ids.filter((id) => id !== null))]
  const rows = wanted.length === 0 ? [] : await tx.named('company_map.names_of_people')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${uuidList(tx, wanted)})`
  const known = new Map(rows.map(({ id, name }) => [id, name]))
  return (id) => (id !== null && known.has(id) ? person(id, known.get(id) ?? null) : null)
}

/** Who approved a text last: `by` names a person by their id. */
export const approverOf = ({ by }: Pick<Approved, 'by'>): string | null => personIdIn(by)
