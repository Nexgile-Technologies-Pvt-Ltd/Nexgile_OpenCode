/**
 * Two people of one name on a page of the organisation that knows them by id and name alone: whose workspace this is, who shared this
 * preview, who published this page (#2215). It is the same as in a project (`specs/use-told-apart.ts`): members are read only once a name
 * stands there twice, and the role and the day tell the two apart.
 */
import { useEffect, useMemo, useState } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { platform } from '../shell/platform'
import { readOrgPeople } from '../specs/org-people'
import { namesToldApart } from '../specs/people-order'
import { namesToTellApart, withNamesApart } from '../specs/use-told-apart'

type Apart = ReadonlyMap<string, { name: string; told: string }>
const NOBODY: Apart = new Map()

/** So many names are asked for one by one: that is less to read than a long list of members, and finds people in an organisation of any size. */
const NAMES_ASKED = 8
/** Of a name such as "Li", which is a part of many others. */
const PAGES_OF_A_NAME = 5

/** Of the members called like this, those who share a name, each with what tells them apart. */
export async function readNamesApart(orgId: string, names: readonly string[], client: Pick<PlatformClient, 'call'> = platform): Promise<Apart> {
  const read = names.length > NAMES_ASKED ? [await readOrgPeople(client, orgId)] : await Promise.all(names.map((name) => readOrgPeople(client, orgId, PAGES_OF_A_NAME, name)))
  const people = read.flatMap(({ people: some }) => some)
  const told = namesToldApart(people)
  return new Map(people.flatMap(({ userId, displayName }) => (displayName && told.has(userId) ? [[userId, { name: displayName, told: told.get(userId)! }] as const] : [])))
}

/** A page has several lists of people, and each asks. */
const RECENT_MS = 60_000
const recent = new Map<string, { at: number; read: Promise<Apart> }>()
function readRecently(orgId: string, names: readonly string[]): Promise<Apart> {
  // all members at once answer for every name
  const key = names.length > NAMES_ASKED ? orgId : JSON.stringify([orgId, ...names])
  for (const at of [orgId, key]) {
    const known = recent.get(at)
    if (known && Date.now() - known.at < RECENT_MS) return known.read
  }
  const read = readNamesApart(orgId, names)
  if (recent.size > 50) recent.clear()
  recent.set(key, { at: Date.now(), read })
  read.catch(() => recent.delete(key))
  return read
}

/**
 * `value` as it is, and with the names told apart as soon as they are read. When they cannot be read, it stays as it is.
 * `isAboutOne`: somebody decides about one person here, such as how much they may spend, and has to know which of two it is although the other
 * one is not on the page.
 */
export function useToldApartInOrg<T>(orgId: string, value: T, isAboutOne = false): T {
  const names = useMemo(() => JSON.stringify(namesToTellApart(value, isAboutOne)), [value, isAboutOne])
  const wanted = names !== '[]'
  const [read, setRead] = useState({ of: orgId, apart: NOBODY })
  useEffect(() => {
    if (!wanted) return
    let live = true
    readRecently(orgId, JSON.parse(names) as string[]).then((apart) => live && setRead({ of: orgId, apart }), () => {})
    return () => {
      live = false
    }
  }, [orgId, names, wanted])
  return useMemo(() => (wanted && read.of === orgId && read.apart.size > 0 ? withNamesApart(value, read.apart) : value), [value, wanted, read, orgId])
}

/** Some answers call it `id`, and some `userId`. */
type KnownById = { id: string | null; displayName: string | null } | { userId: string; displayName: string | null } | null | undefined
const idOf = (person: KnownById): string => (person && ('userId' in person ? person.userId : person.id)) || ''

/** The same for an answer that knows its people by `id`. The name of one of them: told apart when another has it too, and as the answer says it otherwise. */
export function useNamesInOrg(orgId: string, people: readonly KnownById[]): (person: KnownById) => string | null {
  const known = useMemo(() => people.flatMap((one) => (idOf(one) && one?.displayName ? [{ userId: idOf(one), displayName: one.displayName }] : [])), [people])
  const named = useToldApartInOrg(orgId, known)
  return useMemo(() => {
    const names = new Map(named.map(({ userId, displayName }) => [userId, displayName]))
    return (person) => names.get(idOf(person)) ?? person?.displayName ?? null
  }, [named])
}
