/**
 * The organisation's people for the Members tab (SPC-16 step 5): PLT-04's `GET …/members`, 100 a page, at most 2,000
 * people. They are kept in memory for the page only. The type-ahead matches display names
 * (and emails, which PLT-04 gives only to organisation owners and admins) without case or accents, leaves out the
 * project's members, and lists at most 50: past that it asks for more letters.
 */
import type { Member, PlatformClient } from '@nexgile/platform-client'
import { folded } from '../shell/find-words'
import { peopleAsKnown } from './areas/model'
import { byPersonName, peopleToChoose } from './people-order'

export const ORG_PEOPLE_MAX_PAGES = 20
export const PICKER_MAX_SHOWN = 50

/** Somebody the type-ahead can offer: a member, or a person of another list (RUL-3: who can be asked in a project). */
export type Pickable = Pick<Member, 'userId' | 'displayName' | 'email' | 'accountDeleted'>

export interface OrgPeople<P extends Pickable = Member> {
  people: P[]
  /** More people exist than were read (2,000). */
  truncated: boolean
}

/** As the server names them. `q`: only those who have this in their name. */
export async function readOrgPeople(client: Pick<PlatformClient, 'call'>, orgId: string, maxPages = ORG_PEOPLE_MAX_PAGES, q?: string): Promise<OrgPeople> {
  const people: Member[] = []
  let cursor: string | undefined
  for (let page = 0; page < maxPages; page += 1) {
    const answer = await client.call('orgs.members.list', { params: { orgId }, query: { limit: 100, ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } })
    people.push(...answer.items)
    if (!answer.nextCursor || answer.nextCursor === cursor) return { people, truncated: false }
    cursor = answer.nextCursor
  }
  return { people, truncated: true }
}

/** By name, two of one name told apart. */
export const loadOrgPeople = (...of: Parameters<typeof readOrgPeople>): Promise<OrgPeople> => readOrgPeople(...of).then(({ people, truncated }) => ({ people: peopleToChoose(people), truncated }))

/** SGN-10: the people of one project with their names, for a guest, who does not see who is in the organisation. */
export async function loadProjectPeople(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, maxPages = ORG_PEOPLE_MAX_PAGES): Promise<ReturnType<typeof peopleAsKnown>> {
  const people: ReturnType<typeof peopleAsKnown> = []
  let cursor: string | undefined
  for (let page = 0; page < maxPages; page += 1) {
    const answer = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    people.push(...peopleAsKnown(answer))
    if (!answer.nextCursor || answer.nextCursor === cursor) break
    cursor = answer.nextCursor
  }
  return peopleToChoose(people)
}

export function personLabel(person: Pick<Member, 'displayName' | 'email'>, unnamed: string): string {
  return person.displayName || person.email || unnamed
}

/**
 * Why nobody can be chosen: one person alone is in the list, or everybody in it is left out. Null when somebody can be, and
 * when not everybody was read.
 */
export function nobodyToChoose<P extends Pickable>({ people, truncated }: OrgPeople<P>, exclude: ReadonlySet<string>): 'alone' | 'all' | null {
  const here = people.filter(p => !p.accountDeleted)
  if (truncated || here.some(p => !exclude.has(p.userId))) return null
  return here.length < 2 ? 'alone' : 'all'
}

export interface PickerMatches<P extends Pickable = Member> {
  shown: P[]
  /** More people match than are shown: type more letters. */
  more: boolean
  /** Nobody can be offered, but this person matches and is left out (already in the project, or the person themself). */
  leftOut?: P
}

/** The people the type-ahead offers for `query`: not already in the project, matching by name or email. Never one whose account is deleted. */
export function matchPeople<P extends Pickable>(people: readonly P[], exclude: ReadonlySet<string>, query: string, max = PICKER_MAX_SHOWN): PickerMatches<P> {
  const needle = folded(query.trim())
  if (needle === '') return { shown: [], more: false }
  const matching = people.filter(p => !p.accountDeleted).filter(p => folded(p.displayName ?? '').includes(needle) || folded(p.email ?? '').includes(needle))
  const found = matching.filter(p => !exclude.has(p.userId))
  if (found.length === 0) return { shown: [], more: false, ...(matching[0] ? { leftOut: matching[0] } : {}) }
  found.sort(byPersonName)
  return { shown: found.slice(0, max), more: found.length > max }
}
