/**
 * Two people of one name on a page of the organisation that knows them by id and name alone: whose workspace this is, who shared this
 * preview, who published this page (#2215). It is the same as in a project (`specs/use-told-apart.ts`): the members are read only once a
 * name stands there twice, and the role and the day tell the two apart.
 */
import { useEffect, useMemo, useState } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { platform } from '../shell/platform'
import { readOrgPeople } from '../specs/org-people'
import { namesToldApart } from '../specs/people-order'
import { hasOneNameTwice, withNamesApart } from '../specs/use-told-apart'

type Apart = ReadonlyMap<string, { name: string; told: string }>
const NOBODY: Apart = new Map()

/** Of the members, those who share a name, each with what tells them apart. */
export async function readNamesApart(orgId: string, client: Pick<PlatformClient, 'call'> = platform): Promise<Apart> {
  const { people } = await readOrgPeople(client, orgId)
  const told = namesToldApart(people)
  return new Map(people.flatMap(({ userId, displayName }) => (displayName && told.has(userId) ? [[userId, { name: displayName, told: told.get(userId)! }] as const] : [])))
}

/** `value` as it is, and with the names told apart as soon as they are read. When they cannot be read, it stays as it is. */
export function useToldApartInOrg<T>(orgId: string, value: T): T {
  const wanted = useMemo(() => hasOneNameTwice(value), [value])
  const [read, setRead] = useState({ of: orgId, apart: NOBODY })
  useEffect(() => {
    if (!wanted) return
    let live = true
    readNamesApart(orgId).then((apart) => live && setRead({ of: orgId, apart }), () => {})
    return () => {
      live = false
    }
  }, [orgId, wanted])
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
