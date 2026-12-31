/**
 * In which connected area for tests something of these rules is looked at, and for which project (SAF-2, GRD-4, GRD-7). A text never goes to an area with
 * real work, and a Runtime takes an order only from whoever may change the project.
 */
import { useCallback, useMemo, useState } from 'react'
import { memberAllows, type StudioProject, type StudioRuntime, studioRightAllows } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { StudioClient } from '../home-store'
import { useKept, useKeptFresh } from '../tests/use-kept'

export interface AskedPlace {
  key: string
  runtimeId: string
  area: string
  /** Of the Runtime. */
  name: string
  models: ReadonlyArray<{ role: string; model: string }>
}
/** The connected areas for tests that take a text from Studio. */
export const askedPlaces = ({ runtimes }: { runtimes: readonly StudioRuntime[] }): AskedPlace[] =>
  runtimes.flatMap(({ id, name, state, areas }) => (state === 'connected' ? areas.filter(({ texts }) => texts).map(({ id: area, models }) => ({ key: `${id} ${area}`, runtimeId: id, area, name, models })) : []))

export interface PlacesToAsk {
  /** Null: still reading. */
  places: readonly AskedPlace[] | null
  place: AskedPlace | null
  choosePlace(key: string): void
  /** The projects for which the person may give an order to a Runtime. */
  projects: readonly StudioProject[]
  project: StudioProject | null
  chooseProject(id: string): void
  error: unknown
  isReading: boolean
  again(): void
}

export type AskingOrg = Pick<CurrentOrg, 'orgId' | 'role' | 'studioApprover' | 'auditor'>
export function usePlaces(client: StudioClient, org: AskingOrg): PlacesToAsk {
  const { orgId } = org
  const readRuntimes = useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId } }, { signal }), [client, orgId])
  const readProjects = useCallback((signal: AbortSignal) => client.call('studio.projects.list', { params: { orgId } }, { signal }), [client, orgId])
  const [runtimes, projects] = [useKeptFresh(readRuntimes), useKept(readProjects)]
  const [chosen, setChosen] = useState<{ place: string | null; project: string | null }>({ place: null, project: null })
  const places = useMemo(() => runtimes.value && askedPlaces(runtimes.value), [runtimes.value])
  const mine = useMemo(() => (projects.value?.projects ?? []).filter((project) => memberAllows(org, 'studio.package.edit') && studioRightAllows(project, 'studio.package.edit')), [projects.value, org])
  const [{ again: runtimesAgain }, { again: projectsAgain }] = [runtimes, projects]
  const again = useCallback(() => { runtimesAgain(); projectsAgain() }, [runtimesAgain, projectsAgain])
  return {
    places, place: places?.find(({ key }) => key === chosen.place) ?? places?.[0] ?? null, choosePlace: (key) => setChosen((was) => ({ ...was, place: key })),
    projects: mine, project: mine.find(({ id }) => id === chosen.project) ?? mine[0] ?? null, chooseProject: (id) => setChosen((was) => ({ ...was, project: id })),
    error: runtimes.error ?? projects.error, isReading: runtimes.reading || projects.reading, again,
  }
}
