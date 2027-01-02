/**
 * In which connected area for tests something of these rules is looked at, and for which project (SAF-2, GRD-4, GRD-7). A text never goes to an area with
 * real work, and a Runtime takes an order only from whoever may change the project.
 */
import { useCallback, useMemo, useState } from 'react'
import { memberAllows, type StudioProject, type StudioRuntime, studioRightAllows, type StudioUnit } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { StudioClient } from '../home-store'
import { useKept, useKeptFresh } from '../tests/use-kept'
import { useUnitsAnswer } from '../units/Belongs'
import { areApart, type UnitId } from '../units/unit-words'

export interface AskedPlace {
  key: string
  runtimeId: string
  area: string
  /** Of the Runtime. */
  name: string
  models: ReadonlyArray<{ role: string; model: string }>
  /** To which its Runtime belongs. Null: to the whole organisation. */
  unitId: UnitId
}
/** The connected areas for tests that take a text from Studio. */
export const askedPlaces = ({ runtimes }: { runtimes: readonly StudioRuntime[] }): AskedPlace[] =>
  runtimes.flatMap(({ id, name, state, areas, unit }) => (state === 'connected' ? areas.filter(({ texts }) => texts).map(({ id: area, models }) => ({ key: `${id} ${area}`, runtimeId: id, area, name, models, unitId: unit?.id ?? null })) : []))

type Placed = Pick<StudioProject, 'id' | 'unit'>
/**
 * The place that is asked, and the projects in whose name it can be: a Runtime of a unit takes nothing of a project of another one. `chosen`: by the person.
 * Without a choice it is the first place that takes something of them.
 */
export function placeFor<P extends Placed>(places: readonly AskedPlace[], mine: readonly P[], units: readonly StudioUnit[], chosen: string | null): { place: AskedPlace | null; projects: readonly P[] } {
  const fitting = ({ unitId }: AskedPlace) => mine.filter(({ unit }) => !areApart(units, unit?.id ?? null, unitId))
  const place = places.find(({ key }) => key === chosen) ?? places.find((one) => fitting(one).length > 0) ?? places[0] ?? null
  return { place, projects: place ? fitting(place) : mine }
}

export interface PlacesToAsk {
  /** Null: still reading. */
  places: readonly AskedPlace[] | null
  place: AskedPlace | null
  choosePlace(key: string): void
  /** The projects for which the person may give an order to this Runtime. */
  projects: readonly StudioProject[]
  /** Why there is none: they may change no project at all, or none that belongs to the unit of this Runtime. */
  lacks: 'project' | 'unit' | null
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
  const { value: list, error: unitsError, again: unitsAgain } = useUnitsAnswer(client)
  const units = list?.units
  const [{ again: runtimesAgain }, { again: projectsAgain }] = [runtimes, projects]
  const again = useCallback(() => { runtimesAgain(); projectsAgain(); unitsAgain() }, [runtimesAgain, projectsAgain, unitsAgain])
  const { place, projects: fitting } = useMemo(() => placeFor(places ?? [], mine, units ?? [], chosen.place), [places, mine, units, chosen.place])
  return {
    places, place, choosePlace: (key) => setChosen((was) => ({ ...was, place: key })),
    projects: fitting, project: fitting.find(({ id }) => id === chosen.project) ?? fitting[0] ?? null, chooseProject: (id) => setChosen((was) => ({ ...was, project: id })),
    lacks: fitting.length > 0 ? null : mine.length > 0 ? 'unit' : 'project',
    error: runtimes.error ?? projects.error ?? unitsError, isReading: runtimes.reading || projects.reading, again,
  }
}
