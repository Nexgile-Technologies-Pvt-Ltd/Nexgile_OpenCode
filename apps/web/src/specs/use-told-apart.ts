/**
 * Two people of one name where a page knows them by id and name alone: who can approve, who has approved, who is here now. The lists of
 * the project and the organisation say what tells them apart (`people-order.ts`). They are read only once a name stands there twice.
 */
import { useEffect, useMemo, useState } from 'react'
import type { SpecsClient } from './hooks/useSpecsProject'
import { asRead } from './by-name'
import { loadPeopleOfProject, type OfProject, type ProjectPeople } from './project-people'

type Apart = NonNullable<ProjectPeople['apart']>
const NOBODY: Apart = new Map()

/** Each person that `value` names, with every name it has for them. `byId`: also each thing that has an `id` and a name. */
function peopleIn(value: unknown, byId = false, found = new Map<string, Set<string>>()): Map<string, Set<string>> {
  if (Array.isArray(value)) for (const one of value) peopleIn(one, byId, found)
  else if (value !== null && typeof value === 'object') {
    const { id, userId = byId ? id : undefined, displayName, name = displayName } = value as { id?: unknown; userId?: unknown; displayName?: unknown; name?: unknown }
    if (typeof userId === 'string' && typeof name === 'string' && name.trim() !== '') found.set(userId, (found.get(userId) ?? new Set()).add(asRead(name)))
    for (const one of Object.values(value)) if (typeof one === 'object') peopleIn(one, byId, found)
  }
  return found
}

/** The names that two people of `value` have, in the order of the alphabet. `every`: each name that stands there, also of whoever it calls by `id`. */
export function namesToTellApart(value: unknown, every: boolean): string[] {
  const names = [...peopleIn(value, every).values()].flatMap((of) => [...of])
  return [...new Set(every ? names : names.filter((name, i) => names.indexOf(name) !== i))].sort()
}

/** Whether two people that `value` names have one name. */
export const hasOneNameTwice = (value: unknown): boolean => namesToTellApart(value, false).length > 0

/** `value`, where each person of `apart` has the name that tells them apart; some answers call them by `userId`, and some by `id`. A name they had before, or signed with, stays. */
export function withNamesApart<T>(value: T, apart: Apart): T {
  if (Array.isArray(value)) return value.map((one) => withNamesApart(one, apart)) as T
  if (value === null || typeof value !== 'object') return value
  const { userId, id } = value as { userId?: unknown; id?: unknown }
  const person = apart.get(String(userId ?? id ?? ''))
  const isTheirName = (key: string, one: unknown) => person !== undefined && (key === 'displayName' || key === 'name') && typeof one === 'string' && asRead(one) === asRead(person.name)
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, isTheirName(key, one) ? person!.told : withNamesApart(one, apart)])) as T
}

/** `value` as it is, and with the names told apart as soon as they are read. */
export function useToldApart<T>(client: Pick<SpecsClient, 'call'>, orgId: string, project: OfProject | null, value: T): T {
  const wanted = useMemo(() => hasOneNameTwice(value), [value])
  const [id, guest] = [project?.id ?? null, project?.guest]
  const [read, setRead] = useState({ of: id, apart: NOBODY })
  useEffect(() => {
    if (!wanted || id === null) return
    let live = true
    void loadPeopleOfProject(client, orgId, { id, guest }).then(({ apart }) => {
      if (live && apart) setRead({ of: id, apart })
    })
    return () => {
      live = false
    }
  }, [client, orgId, id, guest, wanted])
  return useMemo(() => (wanted && read.of === id ? withNamesApart(value, read.apart) : value), [value, wanted, read, id])
}
