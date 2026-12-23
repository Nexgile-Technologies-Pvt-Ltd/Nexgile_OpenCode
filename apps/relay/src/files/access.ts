/**
 * SRC-10 (#913): who may read a file, by its access list. Windows goes through the entries in their order, and the first that is
 * about the person and about reading decides. Each kind of entry has its row in reader-rules.ts of platform-api:
 *
 * - people and groups of the domain, by their SID: they, as at the source;
 * - "Everyone", "Authenticated Users" and "Domain Users": everybody of the company;
 * - groups and accounts of the server itself (Administrators, SYSTEM, Users): nobody, because the directory does not know who is in them;
 * - an entry with a condition, and one of a kind we do not know: the file is closed.
 *
 * **Who is denied.** A list of readers can say who comes in, and not who does not. So a group that stands behind a denial is named as
 * a group of its own, `but:<number>`: the people of the group without those who are denied. Its people are worked out when they are
 * asked for (`membersBut`), as for every group. When the people of a denied group cannot be told, nobody comes in by it.
 */
import { GROUP_LEVELS_MAX, GROUP_PEOPLE_MAX } from '../../../platform-api/src/knowledge/connectors/reader-rules.ts'
import { COMPANY, letIn, UnknownKind, type GroupRead, type SourceGroup, type SourcePerson, type SourcePrincipal } from '../../../platform-api/src/knowledge/connectors/readers.ts'
import { sidOfId, type Directory } from '../directory.ts'
import type { Entry } from './descriptor.ts'

/** What a SID stands for before the directory is asked. */
type Named = { is: 'company' } | { is: 'machine' } | { is: 'directory'; sid: string }

const EVERYONE = new Set(['S-1-1-0', 'S-1-5-11'])
/** Everybody who comes over the network, as each reader of a share does. It says who comes in at no time by itself, and who does not. */
const NETWORK = 'S-1-5-2'
const DOMAIN_USERS = /^S-1-5-21-\d+-\d+-\d+-513$/
const OF_DOMAIN = /^S-1-5-21-/
/** An account of Entra ID, which a list can name and Active Directory does not know. */
const OF_ENTRA = /^S-1-12-/

export function namedBy(sid: string): Named {
  if (EVERYONE.has(sid) || DOMAIN_USERS.test(sid)) return { is: 'company' }
  if (OF_DOMAIN.test(sid)) return { is: 'directory', sid }
  if (OF_ENTRA.test(sid)) throw new UnknownKind('account of Entra ID')
  return { is: 'machine' }
}

/** A group without the people of others: `of` and `but` are SIDs, or `company`. */
export interface But {
  of: string
  but: string[]
}

export interface Lists {
  /** The id of such a group; the same for the same one. */
  idOf(but: But): string
  find(id: string): But | null
}

const COMPANY_SID = 'company'

/** Whom the entries let in. Throws `UnknownKind` for what closes the file. */
export async function readersBy(entries: readonly Entry[], directory: Directory, lists: Lists, wide: boolean): Promise<SourcePrincipal[]> {
  const found: SourcePrincipal[] = []
  const denied: string[] = []
  for (const entry of entries) {
    if (entry.kind === 'other') throw new UnknownKind(`access entry ${entry.type}`)
    const deny = entry.kind === 'deny'
    // who is in a group of the server itself is not known here, so whom it denies is not either
    if (deny && entry.sid === NETWORK) break
    const named = namedBy(entry.sid)
    if (deny) {
      if (named.is === 'machine') throw new UnknownKind('denied group of the server')
      // nobody comes after everybody was denied
      if (named.is === 'company') break
      denied.push(named.sid)
      continue
    }
    if (named.is === 'machine') found.push(...letIn('machine_group', [], wide))
    else if (named.is === 'company') {
      if (letIn('windows_everyone', [], wide).length > 0) found.push(denied.length === 0 ? COMPANY : groupBut(lists, COMPANY_SID, denied, null))
    } else {
      const one = await directory.find(named.sid)
      // an account that was deleted, or one of another domain
      if (!one) continue
      if (one.kind === 'group') found.push(...letIn('group', [denied.length === 0 ? one : groupBut(lists, named.sid, denied, one.name)], wide))
      else if (denied.length === 0) found.push(...letIn('person', [one], wide))
      else {
        const out = await peopleOf(denied, directory)
        if (out && !out.has(one.externalId)) found.push(one)
      }
    }
  }
  return [...new Map(found.map((p) => [p.kind === 'everyone' ? 'everyone' : p.externalId, p])).values()]
}

const groupBut = (lists: Lists, of: string, but: readonly string[], name: string | null): SourceGroup => ({ kind: 'group', externalId: lists.idOf({ of, but: [...new Set(but)].sort() }), name })

/** All people in these, with those of the groups in them; null when that cannot be told. */
async function peopleOf(sids: readonly string[], directory: Directory): Promise<Map<string, SourcePerson> | null> {
  const people = new Map<string, SourcePerson>()
  const seen = new Set<string>()
  let level: SourceGroup[] = []
  for (const sid of sids) {
    const one = sid === COMPANY_SID ? COMPANY : await directory.find(sid)
    // somebody whom the directory does not know: that may be a group of another domain
    if (!one || one.kind === 'everyone') return null
    if (one.kind === 'person') people.set(one.externalId, one)
    else level.push(one)
  }
  for (let depth = 0; level.length > 0; depth++) {
    if (depth === GROUP_LEVELS_MAX) return null
    const inside: SourceGroup[] = []
    for (const group of level) {
      if (seen.has(group.externalId)) continue
      seen.add(group.externalId)
      const read = await directory.members(group)
      if (read.problem) return null
      for (const m of read.members) {
        if (m.kind === 'group') inside.push(m)
        else if (m.kind === 'person') people.set(m.externalId, m)
      }
      if (people.size > GROUP_PEOPLE_MAX) return null
    }
    level = inside
  }
  return people
}

/** The people of a group without those who are denied. */
export async function membersBut({ of, but }: But, directory: Directory, now: number): Promise<GroupRead> {
  const at = { name: null, readAt: new Date(now) }
  const [all, out] = [await peopleOf([of], directory), await peopleOf(but, directory)]
  if (!all || !out) return { ...at, members: [], problem: 'unread' }
  return { ...at, members: [...all.values()].filter((p) => !out.has(p.externalId)) }
}

/** Somebody whom the relay's file names as let in by the share. */
export const shareReader = (named: SourcePrincipal | null): SourcePrincipal[] => (named === null ? [] : named.kind === 'group' && DOMAIN_USERS.test(sidOfId(named.externalId) ?? '') ? [COMPANY] : [named])
