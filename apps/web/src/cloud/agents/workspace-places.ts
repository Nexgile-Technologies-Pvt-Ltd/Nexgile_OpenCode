/**
 * Where a new workspace can run (MCH-9, MCH-10): our cloud, the machines that the organisation connected itself, or one of its pools, and with
 * which graphics cards. Asked only while the switch `cloud.own_machines` or `cloud.gpu_size` is on, for the repositories and the size that are chosen, and read again
 * while the form is open, because a machine comes and goes.
 */
import { useEffect, useState } from 'react'
import { isWaitedFor, type GraphicsCardKind, type MachineSystem, type ResourceClassName, type WorkspacePlaceKind, type WorkspacePlaces } from '@nexgile/platform-client'
import { useSetFlag } from '../../shell/flags'
import { PLACE_PROBLEM_KEYS, POOL_PROBLEM_KEYS } from './state-labels'
import type { AgentsClient } from './workspaces-store'

export type PlaceChoice = WorkspacePlaces['items'][number]
type Said = { key: string; values?: Record<string, string> }

export const PLACE_KEYS: Readonly<Record<WorkspacePlaceKind, string>> = { cloud: 'cloud.newWorkspace.place.cloud', own_machines: 'cloud.newWorkspace.place.ownMachines', pool: 'cloud.newWorkspace.place.pool' }
export const PLACE_HINT_KEYS: Readonly<Record<WorkspacePlaceKind, string>> = { cloud: 'cloud.newWorkspace.place.cloudHint', own_machines: 'cloud.newWorkspace.place.ownMachinesHint', pool: 'cloud.newWorkspace.place.poolHint' }
export const PLACE_RULE_KEYS: Readonly<Record<NonNullable<WorkspacePlaces['rule']>, string>> = { repository: 'cloud.newWorkspace.place.rule.repository', person: 'cloud.newWorkspace.place.rule.person', everyone: 'cloud.newWorkspace.place.rule.everyone' }
/** MCH-11: what a workspace is for. */
export const SYSTEM_NAME_KEYS: Readonly<Record<MachineSystem, string>> = { linux: 'web.settings.machines.system.linux', windows: 'web.settings.machines.system.windows', macos: 'web.settings.machines.system.macos' }
export const PLACES_REFRESH_MS = 20_000
export const NO_PLACES: WorkspacePlaces = { items: [], rule: null, conflict: null }

/** Nothing to choose where the organisation has no machine and no pool: then nobody hears of it. */
export const isChoice = (places: WorkspacePlaces): boolean => places.conflict !== null || places.items.some((p) => p.kind !== 'cloud')

/** The cards that the size with one is offered with: those of the place that is chosen, else those of all places. */
export function cardsAt(places: WorkspacePlaces, place: PlaceChoice | null): GraphicsCardKind[] {
  if (place && place.cards.length > 0) return place.cards
  const kinds = new Map(places.items.flatMap((p) => p.cards).map((c) => [`${c.memoryMiB} ${c.name}`, c]))
  return [...kinds.values()].sort((a, b) => b.memoryMiB - a.memoryMiB)
}

/** What a list to choose from calls a place. */
export const placeValue = (p: Pick<PlaceChoice, 'kind' | 'pool'>): string => (p.pool ? `pool:${p.pool.id}` : p.kind)
export const placeName = (p: PlaceChoice): Said => ({ key: PLACE_KEYS[p.kind], ...(p.pool ? { values: { name: p.pool.name } } : {}) })

/** The place that the form shows: what the person took, while it is there; else the usual one. */
export const placeOf = (items: readonly PlaceChoice[], picked: string | null): PlaceChoice | null => items.find((p) => placeValue(p) === picked) ?? items.find((p) => p.isUsual) ?? items[0] ?? null

/** What the workspace is made with. */
export const askedPlace = (p: PlaceChoice): { runsOn: 'cloud' | 'own_machines' } | { poolId: string } => (p.pool ? { poolId: p.pool.id } : { runsOn: p.kind === 'cloud' ? 'cloud' : 'own_machines' })

/** What stands under the choice. `error`: no workspace can be made there now, and waiting does not help. */
export function placeSays(p: PlaceChoice, rule: WorkspacePlaces['rule']): { hints: Said[]; error: Said | null } {
  const goesToCloud = p.pool?.whenFull === 'cloud'
  const hints: Said[] = [...(rule ? [{ key: PLACE_RULE_KEYS[rule] }] : []), { key: PLACE_HINT_KEYS[p.kind] }]
  if (!p.problem) return { hints: [...hints, ...(goesToCloud ? [{ key: 'cloud.newWorkspace.place.fullToCloud' }] : [])], error: null }
  if (!p.pool) return { hints, error: { key: PLACE_PROBLEM_KEYS[p.problem] } }
  const problem = { key: POOL_PROBLEM_KEYS[p.problem] }
  if (goesToCloud) return { hints: [problem, { key: 'cloud.newWorkspace.place.nowToCloud' }], error: null }
  return isWaitedFor(p.problem) ? { hints: [...hints, problem, { key: 'cloud.newWorkspace.place.waits' }], error: null } : { hints, error: problem }
}

/** `of`: the repositories of a new workspace, or the workspace that is there, which has one place. */
export function useWorkspacePlaces(client: AgentsClient, orgId: string, isWanted: boolean, of: { repositoryIds: readonly string[] } | { workspaceId: string }, size: ResourceClassName, system: MachineSystem = 'linux'): WorkspacePlaces {
  const [hasMachines, hasCards] = [useSetFlag('cloud.own_machines', orgId), useSetFlag('cloud.gpu_size', orgId)]
  const isOn = (hasMachines || hasCards) && isWanted
  const [places, setPlaces] = useState(NO_PLACES)
  const workspaceId = 'workspaceId' in of ? of.workspaceId : ''
  const chosen = 'repositoryIds' in of ? of.repositoryIds.join(',') : ''
  useEffect(() => {
    if (!isOn) return setPlaces(NO_PLACES)
    let live = true
    // without an answer there is nothing to choose, and the platform decides as it does without the switch
    const read = () => void client.call('workspaces.places', { params: { orgId }, query: { size, ...(system === 'linux' ? {} : { system }), ...(workspaceId ? { workspaceId } : {}), ...(chosen ? { repositoryIds: chosen } : {}) } }).then((answer) => live && setPlaces(answer), () => undefined)
    read()
    const timer = setInterval(() => document.visibilityState !== 'hidden' && read(), PLACES_REFRESH_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [client, orgId, isOn, workspaceId, chosen, size, system])
  return places
}
