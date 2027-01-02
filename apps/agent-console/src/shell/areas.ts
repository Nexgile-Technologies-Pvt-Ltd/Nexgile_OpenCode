import { beginsAtWork, isInNavigation, PAGES, type AreaOfMe } from '../pages/index.ts'
import { areaPath, workPath } from '../state/address.ts'

/** With more areas than this, people look for one by its name, and no longer go through a list. */
export const MANY_AREAS = 12
/** So many of the areas in which they were last stand above the others. */
const LAST_AREAS = 5

/** Where somebody begins in an area. */
export const homeOf = (area: AreaOfMe): string => (beginsAtWork(area) ? workPath(area.id) : areaPath(area.id))

/** The same page in another area. Where the person has none there, because a part is off or their role is another one, it is where they begin: whoever goes to an area wants to be in it. */
export function pageIn(area: AreaOfMe, path: string): string {
  const open = PAGES.find((page) => page.path === path)
  const page = typeof open?.isByLink === 'string' ? PAGES.find((one) => one.path === open.isByLink) : open
  return page && isInNavigation(page, area) ? areaPath(area.id, page.path) : homeOf(area)
}

type Named = Pick<AreaOfMe, 'id' | 'name' | 'isCheck'>

/** As people look for them: by their names, "Plant 2" before "Plant 10". The one in which the installation tries itself is the last. */
export function byName<Area extends Named>(areas: readonly Area[], language: string): Area[] {
  const order = new Intl.Collator(language, { numeric: true })
  return areas.toSorted((a, b) => Number(a.isCheck ?? false) - Number(b.isCheck ?? false) || order.compare(a.name, b.name) || order.compare(a.id, b.id))
}

/** Two areas may have the same name, such as the "Sales" of two companies. Then each says its id too, wherever its name stands. */
export function withOwnNames<Area extends Named>(areas: readonly Area[]): readonly Area[] {
  const same = Map.groupBy(areas, ({ name }) => name.trim().toLowerCase())
  return same.size === areas.length ? areas : areas.map((one) => (same.get(one.name.trim().toLowerCase())!.length > 1 ? { ...one, name: `${one.name} (${one.id})` } : one))
}

/** The ids of the areas in which somebody was last, the newest first, as the browser remembers them. */
export const lastAreas = (remembered: string | null): string[] => remembered?.split(' ').filter((id) => id !== '') ?? []
export const withArea = (remembered: string | null, id: string): string => [id, ...lastAreas(remembered).filter((one) => one !== id)].slice(0, LAST_AREAS + 1).join(' ')
