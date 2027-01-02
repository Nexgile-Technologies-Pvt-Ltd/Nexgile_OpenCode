/**
 * The places outside of this network in which code and browsers of the areas run (APP-4, #2149): what the settings of an area, the settings file and the
 * rules of the organisation let it use now, and the key of its account. docs/agents/outside-places.md is the guide.
 */
import type { AskedBoxes, Clock } from '@nexgile/agent-runtime/contracts'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import { keyOfPlace, OutsidePlaces, PlaceProblem, type PlaceSettings } from '@nexgile/agent-runtime/outside-places'
import { type AreaSecrets, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { OrganizationAbove } from './area-settings/memory-services.ts'
import { PART_OF_PLACE } from './area-settings/outside-places.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  /** What the rules of the organisation say of a place. */
  above: OrganizationAbove
  secrets: Pick<AreaSecrets, 'readPlace'>
  store: Store
  clock: Pick<Clock, 'now'>
  network: OpenNetwork
  boxes: AskedBoxes | null
  log: Log
}

export function createOutsidePlaces({ settings, areaSettings, above, secrets, store, clock, network, boxes, log }: Base): { outsidePlaces: OutsidePlaces; part: Part } {
  const outsidePlaces = new OutsidePlaces({
    store, clock, log, own: boxes,
    fetch: network.fetch, socket: network.socket, databaseUrl: settings.database.url, keys: settings.encryptionKeys,
    // a site inside of the network of the company is none for a program that runs outside of it
    sites: { inside: [], proxyOf: network.proxyOf, mayCall: network.mayCall, authorities: network.authorities },
    settingsOf: (areaId, name) => (hasFeature(settings, areaId, 'settings') && hasFeature(settings, areaId, PART_OF_PLACE[name]) && above(name) === null ? ((areaSettings.of(areaId, 'outsidePlaces')[name] as PlaceSettings[typeof name] | undefined) ?? null) : null),
    async keyOf(areaId, name, key) {
      const { source, reference } = keyOfPlace({ key })
      try {
        return await secrets.readPlace(areaId, `outsidePlaces.${name}`, { source, reference }, 'nothing runs there')
      } catch (error) {
        throw error instanceof SecretUnreadable ? new PlaceProblem(error.code === 'away' ? 'away' : 'key', error.message) : error
      }
    },
  })
  return {
    outsidePlaces,
    part: { name: 'outside-places', start: async () => outsidePlaces.start(), stop: (deadline) => outsidePlaces.stop(deadline) },
  }
}
