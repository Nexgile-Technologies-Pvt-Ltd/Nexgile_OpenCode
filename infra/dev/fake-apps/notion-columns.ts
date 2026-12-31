/**
 * The fields of a database of the made-up Notion (CNX-7, #2015; ACT-11, #2145): their kinds, what becomes of a value when the kind changes, and what Notion works out itself.
 * Written from https://developers.notion.com/reference/property-object and https://developers.notion.com/reference/update-data-source-properties alone. It shares nothing with the code of the connection.
 */
import { plainOf, type Rich } from './notion-text.ts'

export const PROP_TYPES = [
  'title', 'rich_text', 'number', 'select', 'multi_select', 'status', 'date', 'people', 'files', 'checkbox', 'url', 'email', 'phone_number', 'relation', 'place', 'formula', 'rollup', 'unique_id', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by',
] as const
export type PropType = (typeof PROP_TYPES)[number]
export const isPropType = (name: string): name is PropType => (PROP_TYPES as readonly string[]).includes(name)
export interface Option { id: string; name: string; color: string; about?: string | null; group?: string }
/** `to`: the other database of a relation, and `twin` the field over there that shows the same. `expression`: of a formula. `rollup`: which field it reads through which relation. */
export interface Prop {
  id: string; name: string; type: PropType; options: Option[]
  to?: string; twin?: string; expression?: string; rollup?: { via: string; field: string; how: string }; prefix?: string; about?: string; format?: string
}
/** "`status`: To-do, In progress, or Complete" */
export const GROUPS = ['To-do', 'In progress', 'Complete'] as const
export const FORMATS: ReadonlySet<string> = new Set([
  'number', 'number_with_commas', 'percent', 'dollar', 'australian_dollar', 'canadian_dollar', 'singapore_dollar', 'euro', 'pound', 'yen', 'ruble', 'rupee', 'won', 'yuan', 'real', 'lira', 'rupiah', 'franc', 'hong_kong_dollar', 'new_zealand_dollar', 'krona', 'norwegian_krone', 'mexican_peso', 'rand',
  'new_taiwan_dollar', 'danish_krone', 'zloty', 'baht', 'forint', 'koruna', 'shekel', 'chilean_peso', 'philippine_peso', 'dirham', 'colombian_peso', 'riyal', 'ringgit', 'leu', 'argentine_peso', 'uruguayan_peso', 'peruvian_sol',
])

// ── A value in a field of another kind ────────────────────────────────────────

const words = (from: Prop, value: unknown): string | null => {
  const named = (id: unknown) => from.options.find((one) => one.id === id)?.name ?? ''
  switch (from.type) {
    case 'rich_text': return plainOf(value as Rich[])
    case 'url':
    case 'email':
    case 'phone_number': return String(value)
    case 'number': return String(value)
    case 'select':
    case 'status': return named(value)
    case 'multi_select': return (value as string[]).map(named).join(', ')
    case 'checkbox': return value === true ? 'Yes' : 'No'
    // as people read it, which is another text than the day itself
    case 'date': return new Date((value as { start: string }).start).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })
    default: return null
  }
}
/**
 * "Changing a property's type changes how Notion reads its existing values. Some values cannot be read in the new type." The documents do not say which ones. This copy
 * keeps what is plain and loses the rest without a word: whoever changes a field has to look at its values themselves.
 */
export function turned(from: Prop, to: Prop, value: unknown): unknown {
  const text = words(from, value)
  const option = (name: string) => to.options.find((one) => one.name.toLowerCase() === name.toLowerCase())?.id
  switch (to.type) {
    case 'rich_text': return text === null || text === '' ? undefined : [{ text }]
    case 'number': return text !== null && /^\d+$/.test(text) ? Number(text) : undefined
    case 'url':
    case 'email':
    case 'phone_number': return from.type === 'rich_text' && text !== null && !text.includes('\n') ? text : undefined
    case 'select':
    case 'status': return from.type === 'select' || from.type === 'status' ? option(text!) : undefined
    case 'multi_select': { const found = from.type === 'select' ? option(text!) : undefined; return found === undefined ? undefined : [found] }
    default: return undefined
  }
}

// ── What it works out ─────────────────────────────────────────────────────────

type Value = string | number | boolean | null
/** A small part of the language of Notion: numbers, texts, `prop("…")`, the four signs, `if` and `format`. `null`: it cannot be read. `value`: what a field holds. */
export function workedOut(expression: string, value: (name: string) => Value): { value: Value } | null {
  const marks = expression.match(/\s+|"(?:[^"\\]|\\.)*"|\d+(?:\.\d+)?|[a-z]+|[-+*/(),]|./gi)?.filter((one) => one.trim() !== '') ?? []
  let at = 0
  const take = (wanted: string): void => { if (marks[at++] !== wanted) throw new SyntaxError(wanted) }
  const number = (one: Value): number | null => (typeof one === 'number' ? one : null)
  const both = (a: Value, b: Value, how: (x: number, y: number) => number): Value => { const [x, y] = [number(a), number(b)]; return x === null || y === null ? null : how(x, y) }
  const one = (): Value => {
    const mark = marks[at++]
    if (mark === undefined) throw new SyntaxError('the end')
    if (mark === '(') { const inside = sum(); take(')'); return inside }
    if (mark.startsWith('"')) return JSON.parse(mark) as string
    if (/^\d/.test(mark)) return Number(mark)
    take('(')
    if (mark === 'prop') { const name = JSON.parse(marks[at++] ?? '') as string; take(')'); return value(name) }
    const given = [sum()]
    while (marks[at] === ',') { at++; given.push(sum()) }
    take(')')
    if (mark === 'format' && given.length === 1) return given[0] === null ? '' : String(given[0])
    if (mark === 'if' && given.length === 3) return given[0] ? given[1]! : given[2]!
    throw new SyntaxError(mark)
  }
  const product = (): Value => { let made = one(); while (marks[at] === '*' || marks[at] === '/') made = marks[at++] === '*' ? both(made, one(), (x, y) => x * y) : both(made, one(), (x, y) => x / y); return made }
  const sum = (): Value => {
    let made = product()
    while (marks[at] === '+' || marks[at] === '-') { const sign = marks[at++]; const next = product(); made = sign === '-' ? both(made, next, (x, y) => x - y) : typeof made === 'string' || typeof next === 'string' ? `${made ?? ''}${next ?? ''}` : both(made, next, (x, y) => x + y) }
    return made
  }
  try {
    const made = sum()
    return at === marks.length ? { value: made } : null
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}
/** The names of the fields that a formula reads. */
export const readBy = (expression: string): string[] => [...expression.matchAll(/prop\("((?:[^"\\]|\\.)*)"\)/g)].map(([, name]) => JSON.parse(`"${name!}"`) as string)
export const renamedIn = (expression: string, from: string, to: string): string => expression.replaceAll(`prop(${JSON.stringify(from)})`, () => `prop(${JSON.stringify(to)})`)

const dayOf = (value: unknown): string | null => (typeof value === 'object' && value !== null && 'start' in value ? String((value as { start: string }).start) : null)
/** What a rollup says of the values that it finds. `sent`: each of them as the API gives it. `undefined`: this copy does not know the function. */
export function rolledUp(how: string, values: readonly unknown[], sent: readonly object[]): { type: 'number'; number: number | null } | { type: 'date'; date: object | null } | { type: 'array'; array: readonly object[] } | undefined {
  const isThere = (one: unknown) => one !== undefined && one !== null && !(Array.isArray(one) && one.length === 0)
  const numbers = values.filter((one): one is number => typeof one === 'number')
  const days = values.map(dayOf).filter((one) => one !== null).toSorted()
  const number = (one: number | null) => ({ type: 'number' as const, number: one })
  const share = (count: number) => number(values.length === 0 ? null : count / values.length)
  const day = (one: object | null) => ({ type: 'date' as const, date: one })
  const total = numbers.reduce((all, one) => all + one, 0)
  const filled = values.filter(isThere).length
  switch (how) {
    case 'count': return number(values.length)
    case 'count_values': return number(filled)
    case 'empty': return number(values.length - filled)
    case 'not_empty': return number(filled)
    case 'unique': return number(new Set(values.filter(isThere).map((one) => JSON.stringify(one))).size)
    case 'percent_empty': return share(values.length - filled)
    case 'percent_not_empty': return share(filled)
    case 'sum': return number(total)
    case 'average': return number(numbers.length === 0 ? null : total / numbers.length)
    case 'median': { const all = numbers.toSorted((a, b) => a - b); const middle = all.length >> 1; return number(all.length === 0 ? null : all.length % 2 === 1 ? all[middle]! : (all[middle - 1]! + all[middle]!) / 2) }
    case 'min': return number(numbers.length === 0 ? null : Math.min(...numbers))
    case 'max': return number(numbers.length === 0 ? null : Math.max(...numbers))
    case 'range': return number(numbers.length === 0 ? null : Math.max(...numbers) - Math.min(...numbers))
    case 'checked': return number(values.filter((one) => one === true).length)
    case 'unchecked': return number(values.filter((one) => one !== true).length)
    case 'percent_checked': return share(values.filter((one) => one === true).length)
    case 'percent_unchecked': return share(values.filter((one) => one !== true).length)
    case 'earliest_date': return day(days.length === 0 ? null : { start: days[0], end: null, time_zone: null })
    case 'latest_date': return day(days.length === 0 ? null : { start: days.at(-1), end: null, time_zone: null })
    case 'date_range': return day(days.length === 0 ? null : { start: days[0], end: days.at(-1), time_zone: null })
    case 'show_original': return { type: 'array', array: sent }
    case 'show_unique': return { type: 'array', array: [...new Map(sent.map((one) => [JSON.stringify(one), one])).values()] }
    default: return undefined
  }
}
