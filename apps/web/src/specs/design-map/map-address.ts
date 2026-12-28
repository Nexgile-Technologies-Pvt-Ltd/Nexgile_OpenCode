/**
 * What the map of a system shows, as a part of the address (MAP-2), so that a link, a reload and a second tab show the same place:
 *
 *   ?part=name:checkout&more=group:service&at=640,320,75&show=work&view=list&sheet=box:code:name:orders
 *
 * - `part`: the part that is open, by the id of its box. `more`: the groups that are open.
 * - `at`: the point of the map in the middle of the picture, and the zoom in per cent. Without it the picture fits.
 * - `show`: what the boxes say: the work, the tests or what changed. Without it their state.
 * - `view`: the map, the list or the text. Without it there is the map where it has room, else the list.
 * - `sheet=box:<tab>:<box>` (`sheet-address.ts`): the page of a box beside the map, and which part of it.
 */
import { DESIGN_MAP_LIMITS, DESIGN_MAP_SHOWS, type DesignMapShow } from '@nexgile/platform-client'
import type { SheetRef } from '../components/sheet-address'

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
  show: DesignMapShow
  view: MapViewName | null
}

const oneOf = <T extends string>(values: readonly T[], value: string | null): T | null => values.find((v) => v === value) ?? null

export function readSpot(text: string | null): MapSpot | null {
  const [, x, y, zoom] = /^(-?\d{1,6}),(-?\d{1,6}),(\d{1,3})$/.exec(text ?? '') ?? []
  if (!x || !y || !zoom || Number(zoom) < ZOOM.min || Number(zoom) > ZOOM.max) return null
  return { x: Number(x), y: Number(y), zoom: Number(zoom) }
}
export const writtenSpot = ({ x, y, zoom }: MapSpot): string => [x, y, zoom].map(Math.round).join(',')

export function readMapPlace(search: string): MapPlace {
  const query = new URLSearchParams(search)
  const part = query.get('part')?.trim() ?? ''
  return {
    part: part !== '' && part.length <= DESIGN_MAP_LIMITS.levelChars ? part : null,
    groups: (query.get('more') ?? '').split(',').filter((id) => /^group:[a-z]+$/.test(id)),
    spot: readSpot(query.get('at')),
    show: oneOf(DESIGN_MAP_SHOWS, query.get('show')) ?? 'state',
    view: oneOf(MAP_VIEWS, query.get('view')),
  }
}

/** `search` with another place of the map. What else stands in it, such as the open sheet, stays as it is written. */
export function withMapPlace(search: string, next: Partial<MapPlace>): string {
  const place = { ...readMapPlace(search), ...next }
  const written: Record<string, string | null> = { view: place.view, part: place.part, more: place.groups.length > 0 ? place.groups.join(',') : null, at: place.spot && writtenSpot(place.spot), show: place.show === 'state' ? null : place.show }
  const others = search.replace(/^\?/, '').split('&').filter((one) => one !== '' && !(one.split('=', 1)[0]! in written))
  const mine = Object.entries(written).flatMap(([key, value]) => (value === null ? [] : [`${key}=${encodeURIComponent(value).replaceAll('%3A', ':').replaceAll('%2C', ',')}`]))
  const all = [...mine, ...others]
  return all.length === 0 ? '' : `?${all.join('&')}`
}

// ── the page of a box ───────────────────────────────────────────────────────

export const BOX_SHEET = 'box'
export const BOX_TABS = ['text', 'code', 'work', 'arrows'] as const
export type BoxTab = (typeof BOX_TABS)[number]

export const boxSheet = (box: string, tab: BoxTab = 'text'): SheetRef => ({ kind: BOX_SHEET, id: `${tab}:${box}` })
export function readBoxSheet(sheet: SheetRef | null): { box: string; tab: BoxTab } | null {
  if (sheet?.kind !== BOX_SHEET) return null
  const at = sheet.id.indexOf(':')
  const tab = oneOf(BOX_TABS, sheet.id.slice(0, Math.max(0, at)))
  const box = sheet.id.slice(at + 1)
  return tab && box !== '' ? { box, tab } : null
}
