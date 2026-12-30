/**
 * The server answers with the people of a project and of the organisation in the order they came in. Whoever looks for one of fifty
 * knows the name, so a list to choose from is by name: who has none comes last, and two of one name are told apart (`peopleToChoose`).
 */
import i18n from 'i18next'
import { formatDate, formatDateTime } from '../format'
import { apart } from '../shell/display'
import { tellTwins } from './by-name'

interface Named {
  displayName: string | null
  email?: string | null
}

const named = (person: Named): string => person.displayName || person.email || ''

export function byPersonName(a: Named, b: Named): number {
  const [one, other] = [named(a), named(b)]
  if (one === '' || other === '') return Number(one === '') - Number(other === '')
  return one.localeCompare(other, undefined, { sensitivity: 'base', numeric: true })
}

/** The same people, by name. */
export const inOrderOfNames = <T extends Named>(people: readonly T[]): T[] => [...people].sort(byPersonName)

/** What a list of the server says of a person beside the name. */
interface KnownPerson extends Named {
  userId: string
  role?: string
  countsAs?: string
  /** Since when they are in the project, or in the organisation. */
  addedAt?: string
  joinedAt?: string
}

const ROLE_KEYS: Readonly<Record<string, string>> = {
  owner: 'specs.members.role.owner', admin: 'specs.members.role.admin', editor: 'specs.members.role.editor', commenter: 'specs.members.role.commenter', viewer: 'specs.members.role.viewer',
}

/**
 * Two people of one name, by what everybody may know of them: "Anna Berg (Editor, since 3 Mar 2026)" and "Anna Berg (Viewer, since
 * 9 Nov 2026)", with the time where the day is the same too. Their address is for the organisation's Owners and Admins alone, so no
 * name holds it. Only those who share a name are in the answer, by their id.
 */
export function namesToldApart(people: readonly KnownPerson[]): ReadonlyMap<string, string> {
  const words = (dateOf: (at: string) => string) => (person: KnownPerson): string => {
    const role = ROLE_KEYS[person.countsAs ?? person.role ?? '']
    const since = person.addedAt ?? person.joinedAt
    const name = apart(person.displayName!.trim())
    if (role === undefined) return name
    return since ? i18n.t('specs.members.sameName', { name, role: i18n.t(role), date: dateOf(since) }) : i18n.t('specs.members.sameNameRole', { name, role: i18n.t(role) })
  }
  const known = new Map<string, KnownPerson>()
  for (const person of people) if (!known.has(person.userId)) known.set(person.userId, person)
  const told = tellTwins(known.values(), (person) => person.displayName, [words(formatDate), words(formatDateTime)], (person) => person.userId)
  return new Map([...told].map(([person, text]) => [person.userId, text]))
}

/** The same people, where two of one name are told apart. */
export function toldApart<T extends KnownPerson>(people: readonly T[]): T[] {
  const told = namesToldApart(people)
  return told.size === 0 ? [...people] : people.map((person) => (told.has(person.userId) ? { ...person, displayName: told.get(person.userId)! } : person))
}

/** For a list to choose from: by name, two of one name told apart. */
export const peopleToChoose = <T extends KnownPerson>(people: readonly T[]): T[] => toldApart(inOrderOfNames(people))
