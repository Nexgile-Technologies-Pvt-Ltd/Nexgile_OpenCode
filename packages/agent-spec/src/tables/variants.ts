/**
 * The variants of a decision table (`../schema/variants.ts`): which one holds for a case, and the whole table that it is with everything that
 * comes from the basis. A run, the check, a test, "Try it", a DMN file and the comparison of two variants all use the table made here, so
 * none of them can read a variant in another way than the others.
 */
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { type RuleThatGives, rowOf } from '../schema/fits.ts'
import type { Cell, Row, Rule, Table } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import { FIELDS_OF_CHOICE, type Variant, type Variants } from '../schema/variants.ts'

export type Side = 'when' | 'then'
type RuleOfVariants = Pick<Rule, 'input' | 'output'> & { table?: Table }

const own = <Value>(fields: Readonly<Record<string, Value>> | undefined, name: string): Value | undefined => (fields && Object.hasOwn(fields, name) ? fields[name] : undefined)

// --- Which one ----------------------------------------------------------------------------------------------------------------------------

/** The field that chooses the variant: its shape, or null when the input has no such field. */
export function choiceOf({ input }: Pick<Rule, 'input'>, by: string): DataSchema | null {
  let found: DataSchema = input
  for (const name of by.split('.')) {
    const next: DataSchema | undefined = found.type === 'object' ? own(found.properties, name) : undefined
    if (!next) return null
    found = next
  }
  return found
}

/** Whether a variant can be chosen by such a field: a text, a whole number, or yes and no. */
export const canChoose = (schema: DataSchema): boolean => schema.type === 'boolean' || schema.type === 'integer' || (schema.type === 'string' && schema.format === undefined)

/** A field of the input that can choose the variant. */
export interface FieldOfChoice {
  /** `region`, or `customer.plan` for a field inside another one. */
  by: string
  /** What people call it, with the fields around it. */
  titles: string[]
  schema: DataSchema
}
/** Every field of the input that can choose the variant, as deep as a table may look for it. */
export function fieldsOfChoice(input: ObjectData): FieldOfChoice[] {
  const inside = ({ properties }: ObjectData, names: string[], titles: string[]): FieldOfChoice[] => Object.entries(properties).flatMap(([name, schema]) => {
    const [path, called] = [[...names, name], [...titles, schema.title ?? name]]
    if (schema.type === 'object') return path.length < FIELDS_OF_CHOICE ? inside(schema, path, called) : []
    return canChoose(schema) ? [{ by: path.join('.'), titles: called, schema }] : []
  })
  return inside(input, [], [])
}

/** Two values are the same for the choice when this is: `at`, `AT` and `AT ` are. A number is never a text. */
export const sameChoice = (value: string | number | boolean): string => (typeof value === 'string' ? `text ${value.normalize('NFC').trim().toLowerCase()}` : `${typeof value} ${String(value)}`)

/** What stands in the field of a case. Undefined: it is missing, null, or nothing that a variant can have. */
export function valueOfChoice(input: Json, by: string): string | number | boolean | undefined {
  let found: Json | undefined = input
  for (const name of by.split('.')) {
    if (typeof found !== 'object' || found === null || Array.isArray(found)) return undefined
    found = own(found as Record<string, Json>, name)
  }
  return typeof found === 'string' || typeof found === 'number' || typeof found === 'boolean' ? found : undefined
}

/** The variant of a case. Null: none has its value. */
export function variantFor({ by, of }: Variants, input: Json): Variant | null {
  const value = valueOfChoice(input, by)
  if (value === undefined) return null
  const wanted = sameChoice(value)
  return of.find(({ values }) => values.some((one) => sameChoice(one) === wanted)) ?? null
}

/** Whether the table without its variants ever decides: not when it refuses a case without a variant, and not when the variants have every value that there is. */
export const basisDecides = (rule: Pick<Rule, 'input'>, variants: Variants): boolean => variants.when_none !== 'refuse' && valueOfNone(rule, variants) !== undefined

/** A value that no variant has. Undefined: there is none. */
function valueOfNone(rule: Pick<Rule, 'input'>, { by, of }: Variants): string | number | boolean | undefined {
  const [schema, held] = [choiceOf(rule, by), new Set(of.flatMap(({ values }) => values.map(sameChoice)))]
  const isFree = (value: string | number | boolean) => !held.has(sameChoice(value))
  if (schema?.type === 'boolean') return [true, false].find(isFree)
  if (schema?.type === 'integer') {
    if (schema.enum) return schema.enum.find(isFree)
    const [first, last] = [schema.minimum ?? 0, schema.maximum ?? Number.MAX_SAFE_INTEGER]
    for (let value = Math.min(first, last); value <= last && value <= first + held.size; value++) if (isFree(value)) return value
    return undefined
  }
  if (schema?.type !== 'string') return undefined
  if (schema.enum) return schema.enum.find(isFree)
  const length = Math.min(Math.max(1, schema.minLength ?? 1), schema.maxLength ?? Infinity)
  // so short that two hundred variants could have them all: letters are counted up
  for (let count = 0; count <= held.size; count++) {
    const value = [...`${count.toString(36)}${'other-value-'.repeat(Math.ceil(length / 12))}`].slice(0, schema.maxLength !== undefined && schema.maxLength < 12 ? schema.maxLength : Math.max(length, 12)).join('')
    if (isFree(value)) return value
  }
  return undefined
}

/**
 * The input for a test or a try that names the variant, null for the basis: with a value in the field for which it holds. What the case
 * says there already stays when it means this one. Null: no value leads there.
 */
export function inputFor(rule: Pick<Rule, 'input'>, variants: Variants, variant: Variant | null, input: Json): Json | null {
  if (variantFor(variants, input) === variant) return input
  const value = variant ? variant.values[0]! : valueOfNone(rule, variants)
  if (value === undefined) return null
  const put = (at: Json | undefined, [name, ...rest]: string[]): Json => {
    if (name === undefined) return value
    const fields = typeof at === 'object' && at !== null && !Array.isArray(at) ? at : {}
    return { ...fields, [name]: put(own(fields as Record<string, Json>, name), rest) }
  }
  return put(input, variants.by.split('.'))
}

// --- The whole table ------------------------------------------------------------------------------------------------------------------------

/** What a row gives with the changes of a variant. null takes a field out, unless it can be null. */
function givenWith(then: Row['then'], changes: Row['then'] | undefined, { properties }: ObjectData): Row['then'] {
  if (!changes) return then
  const all = { ...then, ...changes }
  return Object.fromEntries(Object.entries(all).filter(([name, value]) => value !== null || !Object.hasOwn(changes, name) || own(properties, name)?.nullable === true))
}

function conditionsWith(when: Row['when'], changes: Record<string, Cell | null> | undefined): Row['when'] {
  if (!changes) return when
  return Object.fromEntries(Object.entries({ ...when, ...changes }).filter((entry): entry is [string, Cell] => entry[1] !== null))
}

/**
 * The table of one variant, as if somebody had written it down alone. A row that is as in the basis is the very same object, so whoever
 * looks at many variants looks at it once.
 */
export function tableOf(rule: RuleOfVariants & { table: Table }, variant: Pick<Variant, 'cells' | 'rows' | 'without' | 'otherwise'> | null): Table {
  const { variants: _, ...basis } = rule.table
  if (variant === null) return basis
  const given = rowOf(rule as RuleThatGives)
  const { cells = {}, rows: added = [], without = [] } = variant
  const ids = new Set(basis.rows.map(({ id }) => id))
  const gone = new Set(without)
  const above = Map.groupBy(added, ({ before }) => (before !== undefined && ids.has(before) ? before : null))
  const plain = ({ before: _before, ...row }: (typeof added)[number]): Row => row
  const rows = basis.rows.flatMap((row): Row[] => {
    const change = own(cells, row.id)
    const now = gone.has(row.id) ? [] : change ? [{ ...row, when: conditionsWith(row.when, change.when), then: givenWith(row.then, change.then, given), ...(change.note !== undefined && { note: change.note }) }] : [row]
    return [...(above.get(row.id) ?? []).map(plain), ...now]
  })
  rows.push(...(above.get(null) ?? []).map(plain))
  const { otherwise: before, ...rest } = basis
  const otherwise = variant.otherwise === undefined ? before : variant.otherwise === null ? undefined : givenWith(before ?? {}, variant.otherwise.then, given)
  return { ...rest, rows, ...(otherwise && { otherwise }) }
}

export const goesByPlace = ({ fits }: Pick<Table, 'fits'>): boolean => fits === 'first' || fits === 'list_by_row'

/**
 * What a whole table says else than the basis: the other way round of `tableOf`, for a file with one table for each variant. Rows with the same id
 * are the same row. Where the place of a row counts and it stands at another one, the variant leaves it out and has it as a row of its own.
 */
export function differenceFrom(rule: RuleOfVariants & { table: Table }, whole: Table): Pick<Variant, 'cells' | 'rows' | 'without' | 'otherwise'> {
  const { table } = rule
  const places = new Map(table.rows.map(({ id }, place) => [id, place]))
  const stays = goesByPlace(table) ? inOneOrder(whole.rows.flatMap(({ id }) => places.get(id) ?? [])) : new Set(places.values())
  const isOfBasis = (id: string) => places.has(id) && stays.has(places.get(id)!)
  const taken = new Set([...places.keys(), ...whole.rows.map(({ id }) => id)])
  const free = (id: string): string => {
    if (!places.has(id)) return id
    for (let count = 2; ; count++) {
      const next = `${id.slice(0, 60)}-${count}`
      if (!taken.has(next)) return (taken.add(next), next)
    }
  }
  const change = (basis: Readonly<Record<string, Json>>, now: Readonly<Record<string, Json>>) => {
    const names = [...new Set([...Object.keys(basis), ...Object.keys(now)])].filter((name) => !isAlike(own(basis, name) ?? null, own(now, name) ?? null))
    return names.length === 0 ? null : { now: Object.fromEntries(names.map((name) => [name, own(now, name) ?? null])), was: Object.fromEntries(names.map((name) => [name, own(basis, name) ?? null])) }
  }
  const cells: NonNullable<Variant['cells']> = {}
  const rows: NonNullable<Variant['rows']> = []
  whole.rows.forEach((row, place) => {
    if (!isOfBasis(row.id)) {
      const before = whole.rows.slice(place + 1).find(({ id }) => isOfBasis(id))?.id
      return void rows.push({ ...row, id: free(row.id), ...(before !== undefined && { before }) })
    }
    const basis = table.rows[places.get(row.id)!]!
    const [when, then] = [change(basis.when as Record<string, Json>, row.when as Record<string, Json>), change(basis.then, row.then)]
    const note = row.note !== undefined && row.note !== basis.note ? row.note : undefined
    if (!when && !then && note === undefined) return
    cells[row.id] = {
      ...(when && { when: when.now as Record<string, Cell | null> }), ...(then && { then: then.now }), ...(note !== undefined && { note }),
      ...((when || then) && { basis: { ...(when && { when: when.was as Record<string, Cell | null> }), ...(then && { then: then.was }) } }),
    }
  })
  const there = new Set(whole.rows.map(({ id }) => id))
  const without = table.rows.filter(({ id }) => !there.has(id) || !isOfBasis(id)).map(({ id }) => id)
  const other = whole.otherwise ? change(table.otherwise ?? {}, whole.otherwise) : null
  return {
    ...(Object.keys(cells).length > 0 && { cells }), ...(rows.length > 0 && { rows }), ...(without.length > 0 && { without }),
    ...(whole.otherwise ? other && { otherwise: { then: other.now, basis: { then: other.was } } } : table.otherwise && { otherwise: null }),
  }
}

/** The most of these places that stand in one order: a row that was moved is one row, and not all the others. */
export function inOneOrder(places: readonly number[]): Set<number> {
  const [last, before] = [[] as number[], new Map<number, number | undefined>()]
  for (const place of places) {
    const at = last.findIndex((one) => one > place)
    const length = at < 0 ? last.length : at
    before.set(place, last[length - 1])
    last[length] = place
  }
  const kept = new Set<number>()
  for (let place = last.at(-1); place !== undefined; place = before.get(place)) kept.add(place)
  return kept
}

/** The input of a variant: where the field that chooses is a column of the table too, only the values of the variant can come there. */
export function inputOf({ input, table }: RuleOfVariants & { table: Table }, variant: Variant | null): ObjectData {
  const { by, of } = table.variants!
  const schema = own(input.properties, by)
  if (schema?.type !== 'string') return input
  const values = (variant ? [variant] : of).flatMap((one) => one.values).map((value) => sameChoice(value))
  const isMine = (value: string) => values.includes(sameChoice(value)) === (variant !== null)
  const choices = schema.enum?.filter(isMine) ?? (variant ? variant.values.map(String) : null)
  return choices === null || choices.length === 0 ? input : { ...input, properties: { ...input.properties, [by]: { ...schema, enum: choices } } }
}

// --- Beside the basis ------------------------------------------------------------------------------------------------------------------------

/** A cell in which a variant says something else than the basis. Of a condition, null is "anything", and of a result, that the row does not give it. */
export interface OwnCell {
  /** The id of the row, or "otherwise". */
  row: string
  side: Side
  name: string
  own: Json
  /** What the basis says there now. Undefined when it has no such row. */
  basis: Json | undefined
  /** What it said when this was written. Undefined when nobody kept it. */
  was: Json | undefined
}

export function ownCells({ table }: { table: Table }, { cells = {}, otherwise }: Pick<Variant, 'cells' | 'otherwise'>): OwnCell[] {
  const rows = new Map(table.rows.map((row) => [row.id, row]))
  const found = Object.entries(cells).flatMap(([id, change]) => (['when', 'then'] as const).flatMap((side) => Object.entries(change[side] ?? {}).map(([name, value]): OwnCell => {
    const row = rows.get(id)
    return { row: id, side, name, own: value as Json, basis: row && ((own<Json>(row[side] as Record<string, Json>, name)) ?? null), was: own<Json>(change.basis?.[side] as Record<string, Json> | undefined, name) }
  })))
  return [...found, ...Object.entries(otherwise?.then ?? {}).map(([name, value]): OwnCell => ({ row: 'otherwise', side: 'then', name, own: value, basis: own(table.otherwise, name) ?? null, was: own(otherwise?.basis?.then, name) }))]
}

/** The cells in which the basis has changed since the variant said something of its own. It holds its own value until somebody has looked. */
export const heldCells = (rule: { table: Table }, variant: Pick<Variant, 'cells' | 'otherwise'>): OwnCell[] =>
  ownCells(rule, variant).filter(({ own: value, basis, was }) => was !== undefined && basis !== undefined && !isAlike(was, basis) && !isAlike(value, basis))

/** The same value, whatever the order of its fields. */
export const isAlike = (one: Json, other: Json): boolean => sayAll(one) === sayAll(other)
const sayAll = (value: Json): string =>
  Array.isArray(value) ? `[${value.map(sayAll).join()}]` : typeof value === 'object' && value !== null ? `{${Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1)).map(([name, one]) => `${JSON.stringify(name)}:${sayAll(one)}`).join()}}` : JSON.stringify(value)
