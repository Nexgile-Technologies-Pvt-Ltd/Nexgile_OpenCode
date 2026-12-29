/**
 * Where somebody can talk with an agent through models of the catalogue (MDL-4): the chat of Studio (CHT-6) works in an area for tests and names its models by their
 * roles there. So this says which areas for tests this person has, which models have a role there, and whether they may give one to another.
 */
import { getStudioLink } from '@nexgile/agent-runtime/store'
import { hasFeature } from './features.ts'
import type { Caller } from './http/caller.ts'
import { rolesOf } from './runs/may-see.ts'
import type { Runtime } from './runtime.ts'
import { hasName } from './area-settings/names.ts'

export type WhyNoTry = 'none' | 'not_taken' | 'not_connected'
export interface PlaceToTry {
  id: string
  name: string
  /** This person may give a role there to a model. */
  canAdd: boolean
  connections: string[]
  /** The first model of each role. Whoever is asked for the role answers with it. */
  models: Array<{ role: string; connection: string; model: string }>
}

export async function placesToTry({ settings, areaSettings, store }: Pick<Runtime, 'settings' | 'areaSettings' | 'store'>, caller: Caller): Promise<{ studio: { address: string; runtime: string } | null; whyNot: WhyNoTry | null; areas: PlaceToTry[] }> {
  if (settings.studio === null) return { studio: null, whyNot: 'none', areas: [] }
  if (!settings.studio.orders.includes('try')) return { studio: null, whyNot: 'not_taken', areas: [] }
  const link = await store.asAdministrator(getStudioLink, 'studio.link')
  if (!link) return { studio: null, whyNot: 'not_connected', areas: [] }
  await areaSettings.look()
  const areas = settings.areas.filter(({ id, forTests }) => forTests && hasFeature(settings, id, 'chat')).flatMap((area): PlaceToTry[] => {
    const { id, name } = area
    const roles = [...rolesOf(caller, id)]
    // of an area in which they have no role they hear nothing
    if (roles.length === 0) return []
    return [{
      id, name, canAdd: caller.kind === 'person' && roles.includes('administrator') && hasFeature(settings, id, 'settings') && !hasName(area.locked, 'models'),
      connections: Object.keys(areaSettings.of(id, 'modelConnections')),
      models: Object.entries(areaSettings.of(id, 'models')).map(([role, { connection, model }]) => ({ role, connection, model })),
    }]
  })
  return { studio: { address: settings.studio.address, runtime: link.runtimeId }, whyNot: null, areas }
}
