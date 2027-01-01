/**
 * The columns of a database in Notion: how each kind is made, and which value of one kind another kind can hold.
 *
 * - https://developers.notion.com/reference/property-object, read on 31 December 2026
 * - Changes: https://developers.notion.com/reference/update-data-source-properties
 *
 * "Changing a type can make existing values unreadable in the new type", and Notion does not say which. So a change of the kind reads every value before
 * it, says which of them the new kind cannot hold, and writes back those that Notion has lost on the way.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import { type Json, type JsonObject, isObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { isText } from '../common.ts'
import { isHeldAsNumber } from '../fields.ts'
import type { FunctionParts } from '../index.ts'
import { type Asks, calledAs, dateFor, databaseNamed, type Everybody, idOf, idsOf, isLike, isTimeOf, list, named, numberIn, partOf, piecesOf, type Person, sourceAt, sourceId, titleOf } from './shared.ts'

/** Our word for a kind of column, and the one of Notion. */
export const KINDS = {
  text: 'rich_text', number: 'number', choice: 'select', choices: 'multi_select', status: 'status', checkbox: 'checkbox', day: 'date', people: 'people', relation: 'relation', link: 'url', mail: 'email', phone: 'phone_number', files: 'files', place: 'place',
  // only Notion fills these
  formula: 'formula', sum: 'rollup', number_of_row: 'unique_id', made_at: 'created_time', made_by: 'created_by', changed_at: 'last_edited_time', changed_by: 'last_edited_by',
} as const
export type Kind = keyof typeof KINDS
export const kindOf = (type: string): string => Object.entries(KINDS).find(([, there]) => there === type)?.[0] ?? type
/** Nobody can write into these, so a change into one of them ends every value that stands there. */
export const FILLED: ReadonlySet<string> = new Set(['formula', 'rollup', 'unique_id', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by'])

const FORMATS = ['number', 'number_with_commas', 'percent', 'dollar', 'australian_dollar', 'canadian_dollar', 'singapore_dollar', 'euro', 'pound', 'yen', 'ruble', 'rupee', 'won', 'yuan', 'real', 'lira', 'rupiah', 'franc', 'hong_kong_dollar', 'new_zealand_dollar', 'krona', 'norwegian_krone', 'mexican_peso', 'rand', 'new_taiwan_dollar', 'danish_krone', 'zloty', 'baht', 'forint', 'koruna', 'shekel', 'chilean_peso', 'philippine_peso', 'dirham', 'colombian_peso', 'riyal', 'ringgit', 'leu', 'argentine_peso', 'uruguayan_peso', 'peruvian_sol', 'vietnamese_dong', 'pakistani_rupee', 'nigerian_naira', 'bitcoin']
/** What a sum can say of the values that it finds. */
const FUNCTIONS = ['count', 'count_values', 'empty', 'not_empty', 'unique', 'show_unique', 'percent_empty', 'percent_not_empty', 'sum', 'average', 'median', 'min', 'max', 'range', 'earliest_date', 'latest_date', 'date_range', 'checked', 'unchecked', 'percent_checked', 'percent_unchecked', 'count_per_group', 'percent_per_group', 'show_original']
/** "Select, multi-select, or status schema: 1000 options" */
const MOST_CHOICES = 1_000
const LONGEST_CHOICE = 100

/** A column as an agent describes it. */
export interface Wanted extends JsonObject { name: string; kind: string }
export const columnsIn = (source: JsonObject): JsonObject[] => Object.entries(source.properties as Record<string, JsonObject>).map(([name, prop]) => ({ name, ...prop }))
/** By its number, by its name in Notion, or by the name that a package has for it. */
export function columnAt(source: JsonObject, given: Json | undefined): JsonObject {
  const [wanted, all] = [isText(given) ? given.trim() : '', columnsIn(source)]
  const found = all.find((one) => idOf(one) === wanted) ?? all.find(({ name }) => name === wanted) ?? all.find(({ name }) => isLike(name, wanted)) ?? all.find(({ name }) => fieldNameOf(String(name)) === wanted)
  if (!found) throw new BadInput(`"${titleOf(source)}" has no column "${wanted}". There is ${named(all.map(({ name }) => String(name)))}.`)
  return found
}
export const optionsThere = (prop: JsonObject): JsonObject[] => list<JsonObject>(partOf(prop[String(prop.type)], 'options'))
export const nameIn = (value: Json | undefined, what: string): string => {
  const name = isText(value) ? value.replace(/\s+/g, ' ').trim() : ''
  if (name === '') throw new BadInput(`${what} needs a name.`)
  return name
}

/** The names of choices, each once. Notion takes no comma in them. */
export function choicesIn(value: Json | undefined, name: string): string[] {
  const all: string[] = []
  for (const one of list<string>(value).map((each) => String(each).replace(/\s+/g, ' ').trim())) {
    if (one === '' || one.includes(',') || one.length > LONGEST_CHOICE) throw new BadInput(`A choice of "${name}" has 1 to ${LONGEST_CHOICE} characters and no comma.`)
    if (!all.some((each) => isLike(each, one))) all.push(one)
  }
  if (all.length > MOST_CHOICES) throw new BadInput(`Notion takes at most ${MOST_CHOICES} choices in one column.`)
  return all
}
/** "Use group to place an option in To-do, In progress, or Complete": the first one is to do, the last one is done, and the others are on the way. */
export const asOptions = (kind: string, names: readonly string[]): JsonObject[] =>
  names.map((name, index) => ({ name, ...(kind === 'status' && { group: index === 0 ? 'To-do' : index === names.length - 1 ? 'Complete' : 'In progress' }) }))

/** What belongs to which kind. Something else beside it would be left out by Notion without a word. */
const BELONGS: Readonly<Record<string, readonly Kind[]>> = { choices: ['choice', 'choices', 'status'], format: ['number'], to: ['relation'], isTwoWay: ['relation'], through: ['sum'], field: ['sum'], how: ['sum'], formula: ['formula'], prefix: ['number_of_row'] }
const NEEDS: Readonly<Partial<Record<Kind, readonly string[]>>> = { relation: ['to'], sum: ['through', 'field', 'how'], formula: ['formula'] }
const isKind = (kind: string): kind is Kind => Object.hasOwn(KINDS, kind)
/** Said before anything is asked. */
export function checkColumn(column: JsonObject): asserts column is Wanted {
  const [name, kind] = [nameIn(column.name, 'A column'), String(column.kind)]
  if (!isKind(kind)) throw new BadInput(`"${name}" has to be of one of these kinds: ${named(Object.keys(KINDS))}.`)
  for (const [field, kinds] of Object.entries(BELONGS)) if (column[field] !== undefined && column[field] !== null && !kinds.includes(kind)) throw new BadInput(`"${field}" says nothing about a column of the kind "${kind}", such as "${name}".`)
  for (const field of NEEDS[kind] ?? []) if (!isText(column[field])) throw new BadInput(`"${name}" is of the kind "${kind}" and needs "${field}".`)
  choicesIn(column.choices, name)
  if (isText(column.format) && !FORMATS.includes(column.format)) throw new BadInput(`Notion does not know the format "${column.format}" of a number. There is ${named(FORMATS)}.`)
  if (isText(column.how) && !FUNCTIONS.includes(column.how)) throw new BadInput(`Notion cannot work out "${column.how}". There is ${named(FUNCTIONS)}.`)
}
/** The settings of a column, as Notion wants them. `source`: the database in which it stands, when there is one already. */
export async function configOf(parts: Asks, column: Wanted, source: JsonObject | null): Promise<JsonObject> {
  const { kind } = column
  const type = KINDS[kind as Kind]
  switch (kind as Kind) {
    case 'number': return { number: { format: isText(column.format) ? column.format : 'number' } }
    case 'choice':
    case 'choices':
    case 'status': { const names = choicesIn(column.choices, column.name); return { [type]: kind === 'status' && names.length === 0 ? {} : { options: asOptions(kind, names) } } }
    case 'relation': {
      const to = databaseNamed(String(column.to))
      if (to === null) throw new BadInput(`"to" of "${column.name}" has to be the number of a database, as "find-databases" gives it, or its address.`)
      const other = sourceId(source !== null && to.id === idOf(source) ? source : await sourceAt(parts, to))
      return { relation: { data_source_id: other, ...(column.isTwoWay === true ? { type: 'dual_property', dual_property: {} } : { type: 'single_property', single_property: {} }) } }
    }
    case 'sum': return { rollup: { relation_property_name: column.through!, rollup_property_name: column.field!, function: column.how! } }
    case 'formula': return { formula: { expression: column.formula! } }
    case 'number_of_row': return { unique_id: { prefix: isText(column.prefix) ? column.prefix.trim() : null } }
    default: return { [type]: {} }
  }
}
/** With what people read about it. */
export const described = (column: JsonObject): JsonObject => (isText(column.about) ? { description: column.about.trim() } : {})

// ── From one kind to another ──────────────────────────────────────────────────

const YES = ['yes', 'true', 'ja', 'x', '1']
const NO = ['no', 'false', 'nein', '0']
const isMailAt = (text: string): boolean => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(text) && text.length <= 200
const isLinkAt = (text: string): boolean => /^https?:\/\/\S+$/i.test(text) && text.length <= 2_000 && URL.canParse(text)
/** As it is, without a look: "**A**" was the name of a choice. "Rich text object … text.content: 2000 characters". */
function plainPieces(text: string): JsonObject[] {
  const all: JsonObject[] = []
  for (let from = 0; from < text.length; ) {
    // no sign that takes two places is torn
    const to = from + 2_000 - (/[\ud800-\udbff]/.test(text[from + 1_999] ?? '') ? 1 : 0)
    all.push({ type: 'text', text: { content: text.slice(from, to) } })
    from = to
  }
  return all
}
/** The words of a value: "Yes" for a box with a tick, and choices with a comma between them. */
export const wordsOf = (value: Json): string => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : Array.isArray(value) ? value.join(', ') : value === null ? '' : String(value)).trim()

export interface Move { from: string; to: string; everybody: Everybody; people: ReadonlyMap<string, Person>; /** Only these, when somebody has named the choices. */ choices: readonly string[] | null }
/** What stands in the new kind of column in place of this value, or null: that kind cannot hold it. `raw`: as Notion gave it. `value`: in our words. */
export async function heldBy({ from, to, everybody, choices }: Move, raw: Json, value: Json): Promise<Json> {
  const words = wordsOf(value)
  const asChoice = (one: string): string | null => {
    if (one === '' || one.includes(',') || one.includes('\n') || one.length > LONGEST_CHOICE) return null
    return choices === null ? one : (choices.find((each) => isLike(each, one)) ?? null)
  }
  switch (to) {
    case 'rich_text': return from === 'title' || words === '' ? null : plainPieces(words)
    // as a text, for no digit of it may be lost on the way
    case 'number': return isHeldAsNumber(words) ? words : null
    case 'select':
    case 'status': { const one = asChoice(words); return one === null ? null : { name: one } }
    case 'multi_select': {
      const all = (Array.isArray(value) ? value.map(String) : words.split(',')).map((one) => one.trim()).filter((one) => one !== '')
      const found = all.map(asChoice)
      return found.length === 0 || found.length > 100 || found.includes(null) ? null : [...new Set(found)].map((name) => ({ name }))
    }
    case 'checkbox': return YES.includes(words.toLowerCase()) ? true : NO.includes(words.toLowerCase()) ? false : null
    case 'date': { const [start = '', end] = words.split('/'); return isTimeOf(start) && (end === undefined || isTimeOf(end)) ? dateFor('value', words) : null }
    case 'url': return isLinkAt(words) ? words : null
    case 'email': return isMailAt(words) ? words : null
    case 'phone_number': return /\d/.test(words) && /^[\d\s()+/.x-]{3,200}$/i.test(words) ? words : null
    case 'people': {
      const there = Array.isArray(raw) ? raw : [raw]
      if (there.every((one) => isObject(one) && one.object === 'user')) return idsOf(there as JsonObject[]).map((id) => ({ object: 'user', id }))
      const ids: string[] = []
      for (const one of piecesOf(words)) {
        try {
          ids.push(await everybody.number(one))
        } catch (error) {
          if (error instanceof BadInput) return null
          throw error
        }
      }
      return ids.length === 0 ? null : [...new Set(ids)].map((id) => ({ object: 'user', id }))
    }
    case 'relation': { const ids = piecesOf(words).map(numberIn); return ids.length === 0 || ids.length > 100 || ids.includes(null) ? null : (ids as string[]).map((id) => ({ id })) }
    case 'files': return isLinkAt(words) ? [{ name: startOf(words, 100), type: 'external', external: { url: words } }] : null
    default: return null
  }
}
export { calledAs }
/** The choices that these values need, in the order in which they come. */
export const choicesFor = (values: readonly Json[]): string[] => choicesIn(values.flatMap((one) => (Array.isArray(one) ? one : [one])).flatMap((one) => (isObject(one) && isText(one.name) ? [one.name] : [])), 'the column')
export type ColumnParts = Pick<FunctionParts, 'input' | 'ask' | 'known' | 'writeDown' | 'note' | 'run' | 'fields'>
