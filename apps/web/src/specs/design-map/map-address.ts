/**
 * What the map of a system shows, as a part of the address (MAP-2), so that a link, a reload and a second tab show the same place:
 *
 *   ?part=name:checkout&more=group:service&at=640,320,75&show=work&view=list&sheet=box:code:name:orders
 *
 * - `part`: the part that is open, by the id of its box. `more`: the groups that are open.
 * - `at`: the point of the map in the middle of the picture, and the zoom in per cent. Without it the picture fits.
 * - `show`: what the boxes say: the work, the tests or what changed. Without it their state, or behind `specs.full_depth` the features on them (DGN-4), and
 *   the state is written.
 * - `feature`: the feature that the person looks at, and `on`: the part whose card stands under the picture. Both only while the map shows features.
 * - `view`: the map, the list or the text. Without it there is the map where it has room, else the list.
 * - `sheet=box:<tab>:<box>` (`sheet-address.ts`): the page of a box beside the map, and which part of it. `sheet=lives:<tab>:<feature>`: what stands
 *   behind a feature on the map.
 */
import { DESIGN_MAP_LIMITS, DESIGN_MAP_SHOWS } from '@nexgile/platform-client'
import type { SheetRef } from '../components/sheet-address'
import { designPath } from '../paths'
import type { MapShow } from './map-model'

export const MAP_SHOWS: readonly MapShow[] = ['features', ...DESIGN_MAP_SHOWS]

export const MAP_VIEWS = ['map', 'list', 'text'] as const
export type MapViewName = (typeof MAP_VIEWS)[number]

/** Per cent. */
export const ZOOM = { min: 10, max: 300 } as const

/** The point of the map in the middle of the picture. */
export interface MapSpot {
  x: number
  y: number
  zoom: number
}

export interface MapPlace {
  part: string | null
  groups: readonly string[]
  spot: MapSpot | null
  show: MapShow
  view: MapViewName | null
  feature: string | null
  on: string | null
}

const oneOf = <T extends string>(values: readonly T[], value: string | null): T | null => values.find((v) => v === value) ?? null

export function readSpot(text: string | null): MapSpot | null {
  const [, x, y, zoom] = /^(-?\d{1,6}),(-?\d{1,6}),(\d{1,3})$/.exec(text ?? '') ?? []
  if (!x || !y || !zoom || Number(zoom) < ZOOM.min || Number(zoom) > ZOOM.max) return null
  return { x: Number(x), y: Number(y), zoom: Number(zoom) }
}
export const writtenSpot = ({ x, y, zoom }: MapSpot): string => [x, y, zoom].map(Math.round).join(',')

/** `main`: what the boxes say when the address does not. */
export function readMapPlace(search: string, main: MapShow = 'state'): MapPlace {
  const query = new URLSearchParams(search)
  const boxIn = (key: string) => {
    const box = query.get(key)?.trim() ?? ''
    return box !== '' && box.length <= DESIGN_MAP_LIMITS.levelChars ? box : null
  }
  const feature = query.get('feature') ?? ''
  return {
    part: boxIn('part'),
    groups: (query.get('more') ?? '').split(',').filter((id) => /^group:[a-z]+$/.test(id)),
    spot: readSpot(query.get('at')),
    // the features are only there where they are what a map shows first
    show: oneOf(main === 'features' ? MAP_SHOWS : DESIGN_MAP_SHOWS, query.get('show')) ?? main,
    view: oneOf(MAP_VIEWS, query.get('view')),
    feature: /^[0-9a-f-]{36}$/.test(feature) ? feature : null,
    on: boxIn('on'),
  }
}

/** `search` with another place of the map. What else stands in it, such as the open sheet, stays as it is written. */
export function withMapPlace(search: string, next: Partial<MapPlace>, main: MapShow = 'state'): string {
  const place = { ...readMapPlace(search, main), ...next }
  const written: Record<string, string | null> = { view: place.view, part: place.part, more: place.groups.length > 0 ? place.groups.join(',') : null, at: place.spot && writtenSpot(place.spot), show: place.show === main ? null : place.show, feature: place.feature, on: place.on }
  const others = search.replace(/^\?/, '').split('&').filter((one) => one !== '' && !(one.split('=', 1)[0]! in written))
  const mine = Object.entries(written).flatMap(([key, value]) => (value === null ? [] : [`${key}=${encodeURIComponent(value).replaceAll('%3A', ':').replaceAll('%2C', ',')}`]))
  const all = [...mine, ...others]
  return all.length === 0 ? '' : `?${all.join('&')}`
}

/** The map with one feature on it: only the parts that it lives on stand out, and a line says why (DGN-4). */
export const featureOnMapPath = (orgSlug: string, projectKey: string, feature: string): string => `${designPath(orgSlug, projectKey)}${withMapPlace('', { feature })}`

// ── the page of a box ───────────────────────────────────────────────────────

export const BOX_SHEET = 'box'
export const BOX_TABS = ['text', 'features', 'flags', 'work', 'tests', 'code', 'arrows'] as const
export type BoxTab = (typeof BOX_TABS)[number]
/** What there is of a box also without the features on the map (DGN-4). */
export const PLAIN_TABS: readonly BoxTab[] = ['text', 'code', 'work', 'arrows']
/** Of a box and of a feature, for somebody with a role on a part of the project: the documents of the design and the code are not theirs. */
export const PART_TABS = ['features', 'flags', 'work', 'tests'] as const satisfies readonly BoxTab[]
export const PART_LIVES_TABS: readonly LivesTab[] = ['flags', 'work', 'tests']

export const boxSheet = (box: string, tab: BoxTab = 'text'): SheetRef => ({ kind: BOX_SHEET, id: `${tab}:${box}` })
export function readBoxSheet(sheet: SheetRef | null): { box: string; tab: BoxTab } | null {
  if (sheet?.kind !== BOX_SHEET) return null
  const at = sheet.id.indexOf(':')
  const tab = oneOf(BOX_TABS, sheet.id.slice(0, Math.max(0, at)))
  const box = sheet.id.slice(at + 1)
  return tab && box !== '' ? { box, tab } : null
}

// ── what stands behind a feature on the map (DGN-4) ─────────────────────────

export const LIVES_SHEET = 'lives'
export const LIVES_TABS = ['flags', 'work', 'tests', 'design', 'code'] as const
export type LivesTab = (typeof LIVES_TABS)[number]

export const livesSheet = (feature: string, tab: LivesTab): SheetRef => ({ kind: LIVES_SHEET, id: `${tab}:${feature}` })
export function readLivesSheet(sheet: SheetRef | null): { feature: string; tab: LivesTab } | null {
  if (sheet?.kind !== LIVES_SHEET) return null
  const [tab, feature] = [oneOf(LIVES_TABS, sheet.id.split(':', 1)[0]!), sheet.id.slice(sheet.id.indexOf(':') + 1)]
  return tab && feature !== '' ? { feature, tab } : null
}
