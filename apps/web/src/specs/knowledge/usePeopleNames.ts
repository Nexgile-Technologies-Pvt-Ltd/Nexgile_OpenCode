/** The names of the people that a page of knowledge speaks of, by their id. A guest (SGN-10) sees those of the project only. */
import { useEffect, useState } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { loadOrgPeople, loadProjectPeople } from '../org-people'
import type { KnowledgeScope } from './model'

export function usePeopleNames(client: Pick<PlatformClient, 'call'>, { orgId, projectId }: KnowledgeScope, isGuest: boolean): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    let live = true
    const named = isGuest && projectId !== null
      ? loadProjectPeople(client, orgId, projectId).then((people) => people.map((p) => [p.userId, p.displayName ?? ''] as const))
      : loadOrgPeople(client, orgId).then(({ people }) => people.map((p) => [p.userId, p.displayName || p.email || ''] as const))
    named.then(
      (people) => live && setNames(new Map(people)),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, isGuest])
  return names
}
