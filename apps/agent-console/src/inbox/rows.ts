/** Values of a case as lines that a person reads: `lines › 2 › price`, and what stands there. */

export interface Row {
  /** Empty for a value that has no name. */
  name: string
  value: string | number | boolean | null
}

/** More lines than that nobody reads on a page. The record of the run has them all. */
export const MOST_ROWS = 2000
const DEEPEST = 20
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** `Lines › 2 › Price` for `['lines', '2', 'price']`, where the package has a title for the field, and the field itself where not. */
export function nameOf(place: readonly string[], titles: Record<string, string> = {}): string {
  const fields: string[] = []
  return place
    .map((part) => {
      // the number of an entry is no field
      if (/^\d+$/.test(part)) return part
      fields.push(part)
      const title = fields.join('.')
      return Object.hasOwn(titles, title) ? titles[title]! : part
    })
    .join(' › ')
}

/** `isCut`: there were more than `MOST_ROWS`. */
export function rowsOf(value: unknown, titles?: Record<string, string>): { rows: Row[]; isCut: boolean } {
  const rows: Row[] = []
  let isCut = false
  const add = (name: string, one: Row['value']): void => {
    if (rows.length < MOST_ROWS) rows.push({ name, value: one })
    else isCut = true
  }
  const walk = (at: unknown, names: readonly string[]): void => {
    if (isCut) return
    const name = nameOf(names, titles)
    if (!isObject(at)) return add(name, (at ?? null) as Row['value'])
    if (names.length >= DEEPEST) return add(name, JSON.stringify(at))
    if (Array.isArray(at)) {
      if (at.length === 0) return add(name, null)
      const isShort = at.length <= 20 && at.every((one) => typeof one === 'number' || (typeof one === 'string' && one.length <= 40 && !/[\n,]/.test(one)))
      if (isShort) return add(name, at.join(', '))
      return at.forEach((one, index) => walk(one, [...names, String(index + 1)]))
    }
    const fields = Object.entries(at)
    if (fields.length === 0) return add(name, null)
    for (const [field, one] of fields) walk(one, [...names, field])
  }
  // nothing at all has no line
  if (value !== null && value !== undefined && !(isObject(value) && Object.keys(value).length === 0)) walk(value, [])
  return { rows, isCut }
}
