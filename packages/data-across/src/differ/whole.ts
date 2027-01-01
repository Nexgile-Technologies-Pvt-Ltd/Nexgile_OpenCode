/**
 * What is asked of each system, so that all of a thing's fields can be held beside each other (ONE-5, #2445): its key, the fields that another system has too, and when a row was changed last. Each
 * part is a question like one of a plan, so it goes the same way to its source. Pure.
 */
import { lastChangeIn } from '@nexgile/agent-ontology/across'
import type { ColumnDescription } from '@nexgile/agent-ontology/from-sql'
import { type AskablePart, type AskableTable, type CheckedColumn, type CheckedKey, type CommonKey, saysWhichRow } from '@nexgile/agent-spec/asked'
import { type Columns } from '@nexgile/agent-spec/meanings'
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import type { PlanPart } from '../plan/types.ts'
import type { PartToLook, ToLook } from './look.ts'
import { heldIn } from './same.ts'

type Field = Columns[string]
const kindOf = (field: Field): CheckedColumn['kind'] => (field.type === 'integer' ? 'whole' : field.type === 'boolean' ? 'flag' : field.type !== 'string' ? 'text' : field.format === 'decimal' ? 'number' : field.format === 'date-time' ? 'time' : field.format === 'date' ? 'day' : 'text')
/** A day is asked for as one, so that each database writes it in the same way. */
export const keyFor = (path: string, field: Field): CheckedKey => (kindOf(field) === 'day' ? { kind: 'part', part: 'day', field: path } : { kind: 'field', field: path })
export const columnFor = (title: string, field: Field, key: number): CheckedColumn => ({ title, isOwnTitle: false, how: null, kind: kindOf(field), unit: null, digits: null, isPersonal: false, number: null, from: { key } })
export const isNumber = (field: Field | undefined): boolean => field?.type === 'integer' || (field?.type === 'string' && field.format === 'decimal')
/** As its source calls it. */
export const columnIn = (field: Field | undefined, name: string): string => (field as { column?: string } | undefined)?.column ?? name

/** These fields of each row of a part, in this order. `more`: fields that the map does not have. */
export function askPart({ table }: AskablePart, names: readonly string[], { id, today, limit, more = {} }: { id: string; today: string; limit: number; more?: Columns }): PlanPart {
  const { connection, ...rest } = table
  const fields: Columns = { ...table.fields, ...more }
  return {
    id, connection, title: table.title, tables: [{ ...rest, fields: fields as AskableTable['fields'], seen: table.seen ?? { where: null } }], keys: null, fields: Object.fromEntries(names.map((one) => [one, fields[one]!])), made: [], once: null, isFirstLines: false, expected: null,
    asks: {
      isPart: true, tables: [{ as: 't0', id: table.id, isOptional: false, on: null }], where: null, keys: names.map((one) => keyFor(`t0.${one}`, fields[one]!)), isGrouped: false,
      columns: names.map((one, at) => columnFor(one, fields[one]!, at)), having: null, order: [], limit, today, used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
    },
  }
}

/** What whoever asks sees of the table of an object, without hidden columns. Null: they do not see it. */
export type ColumnsOf = (object: string) => ReadonlyArray<Pick<ColumnDescription, 'name' | 'kind'>> | null
/** The fields of a thing that at least two of its parts have, where these parts can be read. */
export interface WholeThing {
  of: ToLook
  /** One for each of `of.parts`. */
  parts: PlanPart[]
  /** The key of each of them, with its columns as `AmongKeys` wants them. */
  keys: Array<Pick<AskablePart, 'key'> & { columns: string[]; /** The one with the new number of a row. */ moved?: string }>
}
export interface WholeOptions {
  columnsOf: ColumnsOf
  today: string
  /** The most rows of one part. */
  limit: number
  /** Only this field, with each difference. */
  list?: NonNullable<ToLook['list']>
}
/** The name under which the last change goes along. No field of the map has a blank in it. */
const CHANGED = 'changed last'
/** What the map reads to say which of several rows counts. Where somebody may not read that, nobody knows whose value it would be. */
export const choosing = ({ moved, firstBy }: CommonKey): string[] => [moved, firstBy].filter((one) => one !== undefined)

/** Null: no two of its systems that can be read have the same field. */
export function wholeOf({ thing, fields: all }: AskableTable, { columnsOf, today, limit, list }: WholeOptions): WholeThing | null {
  if (!thing) return null
  // a source whose rows only a match finds has no number of the others, and nothing by which its values could be held beside theirs
  const readable = thing.parts.filter(({ table, key }) => !key.paired?.isOnly && sees(columnsOf, table, [...key.fields, ...choosing(key)]))
  // the part that leads says which ones there are
  if (readable[0] !== thing.parts[0]) return null
  const fields = Object.entries(thing.shared).flatMap(([name, places]) => {
    if (list && list.field !== name) return []
    const here = places.filter(({ part, field }) => { const own = readable.find((one) => one.name === part); return own !== undefined && sees(columnsOf, own.table, [field]) && heldIn(own.table.fields[field]!, own.table.zone) !== null })
    const isDecided = !Object.hasOwn(thing.open, name) && !thing.elsewhere.includes(name)
    // without the part that counts there is nothing beside which the others could be held
    return here.length < 2 || (isDecided && here[0] !== places[0]) ? [] : [{ name, here, leads: { part: isDecided ? here[0]!.part : null } }]
  })
  if (fields.length === 0) return null
  const used = readable.filter(({ name }, at) => at === 0 || fields.some(({ here }) => here.some(({ part }) => part === name)))
  const label = list ? labelOf(all, thing, used[0]!, columnsOf) : null
  const made = used.map((part, at) => {
    const { table, key } = part
    const own = fields.map(({ here }) => here.find((one) => one.part === part.name)?.field ?? null)
    const currencyOf = (name: string | null): string | null => { const field = name === null ? undefined : table.fields[name]; const currency = field?.type === 'string' ? field.currency_field : undefined; return currency !== undefined && sees(columnsOf, table, [currency]) ? currency : null }
    const changed = lastChangeIn(columnsOf(table.id)!.map((column) => { const written = digitsOf(table, column.name); return written ? { ...column, kind: 'date' as const, written } : column }))
    // of two rows of the same time the one whose own key comes first
    const then = saysWhichRow(key) ? table.key.filter((name) => sees(columnsOf, table, [name])) : []
    const names = [...new Set([...key.fields, ...choosing(key), ...then, ...own.flatMap((name) => [name, currencyOf(name)].filter((one) => one !== null)), ...(at === 0 && label !== null ? [label] : [])])]
    const more: Columns = changed ? { [CHANGED]: { type: 'string', format: changed.kind === 'date' ? 'date' : 'date-time', column: changed.name, ...('written' in changed && { written: changed.written }) } as Field } : {}
    const asked = [...names, ...Object.keys(more)]
    const look: PartToLook = {
      name: part.name, key: { at: key.fields.map((name) => names.indexOf(name)), fields: key.fields, rule: key.rule, numbers: [...key.fields, ...(key.moved === undefined ? [] : [key.moved])].filter((name) => isNumber(table.fields[name])) },
      ...(saysWhichRow(key) && { which: { moved: placeIn(names, key.moved), firstBy: placeIn(names, key.firstBy), then: then.map((name) => ({ at: names.indexOf(name), isNumber: isNumber(table.fields[name]) })) } }),
      fields: own.map((name) => { const currency = currencyOf(name); return name === null ? null : { at: names.indexOf(name), held: heldIn(table.fields[name]!, table.zone)!, currencyAt: currency === null ? null : names.indexOf(currency) } }),
      changed: changed && { at: asked.length - 1, zone: table.zone, isDay: changed.kind === 'date' }, label: at === 0 && label !== null ? names.indexOf(label) : null,
    }
    return { look, part: askPart(part, asked, { id: `p${at}`, today, limit, more }), key: { key, columns: key.fields.map((name) => `t0.${name}`), ...(key.moved !== undefined && { moved: `t0.${key.moved}` }) } }
  })
  return { of: { parts: made.map(({ look }) => look), fields: fields.map(({ name, leads }) => ({ name, leads })), list: list ?? null }, parts: made.map(({ part }) => part), keys: made.map(({ key }) => key) }
}
/** How a column keeps its days, when the map says that it holds them in digits. */
function digitsOf({ fields }: AskableTable, column: string): WrittenDay | undefined {
  const field = Object.entries(fields).find(([name, one]) => columnIn(one, name).toLowerCase() === column.toLowerCase())?.[1]
  return field?.type === 'string' && field.format === 'date' ? field.written : undefined
}
const placeIn = (names: readonly string[], name: string | undefined) => (name === undefined ? null : { name, at: names.indexOf(name) })
function sees(columnsOf: ColumnsOf, { id, fields }: AskableTable, names: readonly string[]): boolean {
  const has = new Set(columnsOf(id)?.map(({ name }) => name.toLowerCase()))
  return names.every((name) => has.has(columnIn(fields[name], name).toLowerCase()))
}
const A_NAME = /^(?:name|title|label|designation|company|full_?name|display_?name)$/i
/** By which a person knows a record of the first part: its name, or else its first text that is no key. */
function labelOf(all: AskableTable['fields'], thing: NonNullable<AskableTable['thing']>, { name: first, table, key }: AskablePart, columnsOf: ColumnsOf): string | null {
  const own = Object.entries(thing.from).flatMap(([name, { part, field }]) => (part === first ? [{ name, field }] : []))
  // the name of the ERP counts, and the CRM has one too
  const shared = Object.entries(thing.shared).flatMap(([name, places]) => places.flatMap(({ part, field }) => (part === first ? [{ name, field }] : [])))
  const texts = [...own, ...shared].filter(({ name, field }) => { const held = all[name] && table.fields[field]; return held?.type === 'string' && held.format === undefined && !key.fields.includes(field) && sees(columnsOf, table, [field]) })
  return (texts.find(({ name, field }) => A_NAME.test(name) || A_NAME.test(field)) ?? texts[0])?.field ?? null
}
