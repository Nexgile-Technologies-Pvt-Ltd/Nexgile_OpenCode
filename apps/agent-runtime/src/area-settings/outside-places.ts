/**
 * A place outside of this network in which code or browsers of an area run (APP-4, #2149), as the setting `outsidePlaces.<name>`: the account of the
 * customer, in which secret of the area its key lies, whether it is used first or only steps in, and the yes to what leaves the network with it. Whoever
 * says that yes, when and why stands in the record of the area.
 *
 * The settings file can say which places an area may use at all (`outside.places`): with an empty list, only the own boxes. Above it stand the rules of
 * the organisation, which can do the same for all areas (docs/agents/content-rules.md).
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { addressOfPlace, type AnyPlaceSettings, OUTSIDE_PLACES, PLACE_NAMES, PLACE_SCHEMAS, type PlaceName } from '@nexgile/agent-runtime/outside-places'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import type { ZodType } from 'zod'
import type { AreaFeature } from '../features.ts'
import { type AreaSettings, readValue, type Settings } from '../settings.ts'
import type { ServerRules } from './connections.ts'
import type { Forbidden, OrganizationAbove } from './memory-services.ts'

/** What runs there, as the part of an area that has it. */
export const PART_OF_PLACE: Readonly<Record<PlaceName, AreaFeature>> = { e2b: 'sealed_box', browserbase: 'computers' }

/** Why this area may not use the place, whatever its settings are. Null: it may. */
export function whyNotPlace({ outside }: Pick<AreaSettings, 'outside'>, place: PlaceName, above: OrganizationAbove): Forbidden | null {
  const rule = above(place)
  if (rule !== null) return { by: 'organization', message: rule }
  const message = whyNotInFile(outside, place)
  return message === null ? null : { by: 'settings_file', message }
}
function whyNotInFile({ places }: AreaSettings['outside'], place: PlaceName): string | null {
  if (places === null || places.includes(place)) return null
  return places.length === 0
    ? 'Whoever runs the Runtime has said in the settings file that code and browsers of this area run in its own boxes alone ("outside.places" of the area).'
    : 'Whoever runs the Runtime has said in the settings file which places outside this area may use ("outside.places"), and this one is not among them.'
}

/** What else than the address says where something lies. */
const regionOf = (settings: AnyPlaceSettings): string | null => ('region' in settings ? settings.region : null)

export function outsidePlacesKind({ areas }: Pick<Settings, 'areas'>, rules: ServerRules, above: OrganizationAbove = () => null): KeyedKind<AnyPlaceSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  return keyedKind<AnyPlaceSettings>({
    key: new RegExp(`^(?:${PLACE_NAMES.join('|')})$`),
    console: { how: 'free' },
    onPagesAlone: true,
    // code or pages go somewhere else from then on
    second: 'looser',
    looser: (from, to) => (from.address !== to.address ? [{ path: ['address'], message: `lets what runs there go to another place` }] : regionOf(from) !== regionOf(to) ? [{ path: ['region'], message: 'lets the browsers run in another part of the world' }] : []),
    forRuns: 'at_once',
    isThere: (id) => PLACE_NAMES.some((name) => byId.get(id)?.features.includes(PART_OF_PLACE[name])),
    ofFile: () => ({}),
    read(id, value, key) {
      const name = key as PlaceName
      const reading = readValue<AnyPlaceSettings>(PLACE_SCHEMAS[name] as ZodType<AnyPlaceSettings>, value)
      if (!reading.ok) return reading
      const area = byId.get(id)
      const part = PART_OF_PLACE[name]
      if (area && !area.features.includes(part)) return { ok: false, problems: [{ path: [], message: `${OUTSIDE_PLACES[name].title} is a place for something that is off in this area. ${howToTurnOn([part])}` }] }
      // the rules of the organisation are not a part of reading it: with another version of them the same setting holds again (`OutsidePlaces`)
      const isForbidden = area ? whyNotInFile(area.outside, name) : null
      if (isForbidden !== null) return { ok: false, problems: [{ path: [], message: isForbidden }] }
      const problem = rules.check(id, addressOfPlace(name, reading.value), 'outside_place')
      return problem === null ? reading : { ok: false, problems: [{ path: ['address'], message: problem }] }
    },
    write: (value) => value as unknown as JsonObject,
    isNoSecret: (path) => path.length === 1 && path[0] === 'key',
    async look(id, value, key): Promise<SettingProblem[]> {
      const name = key as PlaceName
      const rule = above(name)
      if (rule !== null) return [{ path: [], message: rule }]
      const message = await rules.look(id, addressOfPlace(name, value), 'outside_place')
      return message === null ? [] : [{ path: ['address'], message }]
    },
  })
}
