import { beginsAtWork, type AreaOfMe } from '../pages/index.ts'
import { areaPath, workPath } from '../state/address.ts'

/** With more areas than this, people look for one by its name, and no longer go through a list. */
export const MANY_AREAS = 12
/** So many of the areas in which they were last stand above the others. */
const LAST_AREAS = 5

/** Where somebody begins in an area. */
export const homeOf = (area: AreaOfMe): string => (beginsAtWork(area) ? workPath(area.id) : areaPath(area.id))

type Named = Pick<AreaOfMe, 'id' | 'name' | 'isCheck'>

/** As people look for them: by their names, "Plant 2" before "Plant 10". The one in which the installation tries itself is the last. */
export function byName<Area extends Named>(areas: readonly Area[], language: string): Area[] {
  const order = new Intl.Collator(language, { numeric: true })
  return areas.toSorted((a, b) => Number(a.isCheck ?? false) - Number(b.isCheck ?? false) || order.compare(a.name, b.name) || order.compare(a.id, b.id))
}

/** The ids of the areas in which somebody was last, the newest first, as the browser remembers them. */
export const lastAreas = (remembered: string | null): string[] => remembered?.split(' ').filter((id) => id !== '') ?? []
export const withArea = (remembered: string | null, id: string): string => [id, ...lastAreas(remembered).filter((one) => one !== id)].slice(0, LAST_AREAS + 1).join(' ')
