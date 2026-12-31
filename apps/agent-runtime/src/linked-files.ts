/**
 * Files that stay in the system in which they lie (STP-7, #2175): the places from which an area takes links, and the rules under which the Runtime reads there.
 * Each reading asks for them anew: a place that an administrator has taken away, or a connection that a person holds back, gives nothing from then on, also to a
 * run that has begun with a file from there. docs/agents/files.md#a-link-to-a-larger-file is the page.
 */
import { type LinkedBy, LinkedRefused, type LinkedSystems } from '@nexgile/agent-runtime/contracts'
import type { LinksOfAreas } from '@nexgile/agent-runtime/files'
import type { StoredStops } from '@nexgile/agent-runtime/stops'
import type { AreaSettingsNow } from './area-settings/kinds.ts'

export function linksOfAreas({ areaSettings, stops, systems }: { areaSettings: Pick<AreaSettingsNow, 'of'>; stops: Pick<StoredStops, 'covering'>; systems(): LinkedSystems }): LinksOfAreas {
  const placesOf: LinksOfAreas['placesOf'] = (areaId) => areaSettings.of(areaId, 'linkPlaces')
  async function open({ areaId, connection }: LinkedBy): Promise<LinkedSystems> {
    if (!Object.values(placesOf(areaId)).some((place) => place.connection === connection)) throw new LinkedRefused('wrong_place', `This area takes no links to files over the connection "${connection}" any more.`)
    if ((await stops.covering({ areaId, connection })) !== null) throw new LinkedRefused('away', `A person holds the connection "${connection}" back, so nobody reads files over it now.`)
    return systems()
  }
  return {
    placesOf,
    systems: {
      find: async (by, file, signal) => (await open(by)).find(by, file, signal),
      look: async (by, file, signal) => (await open(by)).look(by, file, signal),
      read: async (by, file, from, to, signal) => (await open(by)).read(by, file, from, to, signal),
    },
  }
}
