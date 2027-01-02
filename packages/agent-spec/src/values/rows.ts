/** Values of a case as lines that a person reads: `lines › 2 › price`, and what stands there. Two different values never give the same lines. */
import { partsOf } from '../signs/index.ts'

interface Form {
  /** `decimal`: `1.250` is one and a quarter, and not every reader takes it so. `date-time`: a moment, in any time zone. */
  format: 'decimal' | 'date-time'
  /** The amount is money in this currency. */
  currency: string | null
  /** The amount is money, and the field of this name beside it says the currency. */
  currencyField: string | null
}

/** What the package says about the fields of a value, by their place: `lines.price`. The entries of a list have no part of their own. */
export interface Fields {
  /** What the package calls them: `{ invoiceId: 'Invoice', 'lines.price': 'Price' }`. */
  titles: Record<string, string>
  /** Those whose text is not to be read as it stands. */
  forms: Record<string, Form>
  /** Those that the Runtime has written in because they are the person for whom the run works, with the name of that person: `{ askedBy: 'Mia Member' }`. */
  people?: Record<string, string> | undefined
}

export interface Row {
  /** Empty for a value that has no name. */
  name: string
  /** `''` is an empty text, and null is nothing. */
  value: string | number | boolean | null
  /** A list or a group with nothing in it. */
  empty?: 'list' | 'group'
  /** What the text means: an amount with its currency, a moment. */
  as?: { format: Form['format']; currency: string | null }
  /** It is the person for whom the run works, and this is their name. Nobody else has written it. */
  person?: string
}

/** More lines than that nobody reads on a page. The record of the run has them all. */
export const MOST_ROWS = 2000
const DEEPEST = 20
export const NO_FIELDS: Fields = { titles: {}, forms: {} }
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isNumberOfEntry = (part: string): boolean => /^\d+$/.test(part)
/** `lines.price` for `['lines', '2', 'price']`. */
const placeOf = (way: readonly string[]): string => way.filter((part) => !isNumberOfEntry(part)).join('.')
const own = <Of,>(all: Readonly<Record<string, Of>>, name: string): Of | undefined => (Object.hasOwn(all, name) ? all[name] : undefined)

/** `Lines › 2 › Price` for `['lines', '2', 'price']`, where the package has a title for the field, and the field itself where not. */
export function nameOf(way: readonly string[], { titles }: Pick<Fields, 'titles'> = NO_FIELDS): string {
  return way.map((part, index) => (isNumberOfEntry(part) ? part : (own(titles, placeOf(way.slice(0, index + 1))) ?? part))).join(' › ')
}

/** The way to a field that the Runtime names, `['lines', '0', 'price']`, as the lines have it: they count from one. */
export const wayOf = (path: readonly string[]): string[] => path.map((part) => (isNumberOfEntry(part) ? String(Number(part) + 1) : part))

/** The same without the number at the end, where the value of the entry stands beside its name: "to: noreply@shop.test", and not "to › 1". */
export const wayToList = (path: readonly string[]): string[] => wayOf(isNumberOfEntry(path.at(-1) ?? '') ? path.slice(0, -1) : path)

/** The same for the value of one field, which has no name of its own any more. */
export function insideOf(way: readonly string[], fields: Fields): Fields {
  const place = placeOf(way)
  const cut = <Of,>(all: Readonly<Record<string, Of>>): Record<string, Of> =>
    Object.fromEntries(Object.entries(all).flatMap(([name, one]) => (name === place ? [['', one]] : name.startsWith(`${place}.`) ? [[name.slice(place.length + 1), one]] : [])))
  return { titles: cut(fields.titles), forms: cut(fields.forms), ...(fields.people && { people: cut(fields.people) }) }
}

/** `beside`: the group in which the value stands. It can have the field that names the currency. */
export function meaningOf(way: readonly string[], { forms }: Pick<Fields, 'forms'>, beside?: unknown): Row['as'] {
  const form = own(forms, placeOf(way))
  if (!form) return undefined
  const named = form.currencyField !== null && isObject(beside) ? own(beside, form.currencyField) : null
  return { format: form.format, currency: form.currency ?? (typeof named === 'string' ? named : null) }
}

/** It can stand in one line with others and a comma between them, and everybody sees where it begins and ends. */
const isPlain = (one: unknown): boolean =>
  typeof one === 'number' || (typeof one === 'string' && one !== '' && one.length <= 40 && one === one.trim() && !/[\n\t,]/.test(one) && partsOf(one).every(({ isUnseen }) => !isUnseen))

/** `isCut`: there were more than `MOST_ROWS`. */
export function rowsOf(value: unknown, fields: Fields = NO_FIELDS): { rows: Row[]; isCut: boolean } {
  const rows: Row[] = []
  let isCut = false
  const add = (row: Row): void => {
    if (rows.length < MOST_ROWS) rows.push(row)
    else isCut = true
  }
  const walk = (at: unknown, way: readonly string[], beside?: unknown): void => {
    if (isCut) return
    const name = nameOf(way, fields)
    if (!isObject(at)) {
      const as = typeof at === 'string' ? meaningOf(way, fields, beside) : undefined
      const person = typeof at === 'string' && fields.people ? own(fields.people, placeOf(way)) : undefined
      return add({ name, value: (at ?? null) as Row['value'], ...(as && { as }), ...(person !== undefined && { person }) })
    }
    if (way.length >= DEEPEST) return add({ name, value: JSON.stringify(at) })
    if (Array.isArray(at)) {
      if (at.length === 0) return add({ name, value: null, empty: 'list' })
      if (at.length <= 20 && at.every(isPlain) && !meaningOf(way, fields)) return add({ name, value: at.join(', ') })
      return at.forEach((one, index) => walk(one, [...way, String(index + 1)], beside))
    }
    const entries = Object.entries(at)
    if (entries.length === 0) return add({ name, value: null, empty: 'group' })
    for (const [field, one] of entries) walk(one, [...way, field], at)
  }
  // nothing at all has no line
  if (value !== null && value !== undefined && !(isObject(value) && !Array.isArray(value) && Object.keys(value).length === 0)) walk(value, [])
  return { rows, isCut }
}
