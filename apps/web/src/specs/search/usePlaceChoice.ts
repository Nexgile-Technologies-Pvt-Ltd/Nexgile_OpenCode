/**
 * RPL-7: a search in one project (`project:KEY`) can be for one of its places: each feature found then says its state
 * there. The place is the one chosen on the project's features (`rememberedPlace`), and is not in the address.
 */
import { useEffect, useMemo, useState } from 'react'
import { parseSpecsSearchQuery, type Place } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { rememberedPlace, rememberPlace } from '../places/model'

export interface PlaceChoice {
  projectName: string
  places: readonly Place[]
  chosen: string | null
  choose(placeId: string | null): void
}

/** The key of the one project the query names; null with none or several. */
export function oneProject(query: string): string | null {
  const keys = parseSpecsSearchQuery(query).filters.projectKeys
  return keys?.length === 1 ? keys[0]!.toUpperCase() : null
}

export function usePlaceChoice(orgId: string, query: string, client: SpecsClient): PlaceChoice | null {
  const on = useFlag('specs.places', orgId)
  const key = useMemo(() => (on ? oneProject(query) : null), [on, query])
  const [found, setFound] = useState<{ key: string; projectId: string; projectName: string; places: readonly Place[] } | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  useEffect(() => {
    if (!key) return
    let left = false
    void (async () => {
      // without an answer the search is as it was before: for no place
      try {
        const store = projectsStore(orgId, client)
        await store.start()
        const project = store.getSnapshot().items.find((p) => p.key === key)
        if (!project || left) return
        const { places } = await client.call('specs.places.get', { params: { orgId, projectId: project.id } })
        if (left) return
        setFound({ key, projectId: project.id, projectName: project.name, places })
        setChosen(rememberedPlace(project.id))
      } catch {
        if (!left) setFound(null)
      }
    })()
    return () => {
      left = true
    }
  }, [client, key, orgId])
  if (!key || !found || found.key !== key || found.places.length === 0) return null
  return {
    projectName: found.projectName,
    places: found.places,
    chosen: found.places.some((p) => p.id === chosen) ? chosen : null,
    choose: (placeId) => {
      rememberPlace(found.projectId, placeId)
      setChosen(placeId)
    },
  }
}
