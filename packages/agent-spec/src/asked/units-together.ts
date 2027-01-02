/**
 * An ERP writes a quantity as a number, and the unit of it beside it: 500 of its deliveries are in kilograms, 12 in pieces and 3 in litres. `sum(menge)` is 515 of nothing, and it looks right. So an
 * answer that adds such quantities up as they stand says so, with the units that it found, and the model that asks hears it once before. Nobody hears of it when every line has one unit alone.
 */
import type { Expr } from '../expr/tree.ts'
import { type Columns, columnsIn, rightsOf } from '../meanings/index.ts'
import { isCurrency, isPricedPer, isQuantity, isSurelyPricedPer, isUnitColumn, looksLikeUnits, measuredIn, namesItsUnit, namesMoney, nameWords, unitColumnOf } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion, CheckedTable } from './check.ts'
import { rowsIn, valuesOf, withValues } from './looks-past.ts'
import { lookedAt, MOST_TABLES, type Rows, titleOf } from './unexplained.ts'

/** Quantities that a question adds up as they stand, although each has the unit that another column names. */
export interface UnitsTogether {
  /** The sentence for whoever reads the answer, before the source was asked what stands there. */
  note: string
  /** Where the unit stands, by the names that a query has for it. Null: nobody may group by it, or ask for that table by itself. */
  unit: { table: string; column: string } | null
  /** Asks in which units the quantities are that count here. Null: the question does not say it, as when it goes to several sources, and then only all rows of that table can. */
  values: CheckedQuestion | null
  /** Asks for a line of the answer in which there are several of them. Null: the answer has one line alone, or takes the largest of its lines, which are in several units then. */
  mixed: CheckedQuestion | null
}
/** A price for a hundred that a question takes times each piece. `isSure`: its name says it. Odoo calls the price of one piece `price_unit`, so what stands there decides. */
export type PricedPer = Omit<UnitsTogether, 'mixed'> & { isSure: boolean }
/** In the note of such an answer. */
export const PRICED_PER = 'and nothing here divides by that'
/** In the note of an answer that adds quantities up as they stand. */
export const WHATEVER_UNIT = 'is added up as it stands, whatever unit'

type Column = readonly [name: string, field: ObjectField]
const named = (is: (text: string) => boolean, [name, field]: Column): boolean => is(name) || (field.title !== undefined && is(field.title))
const isNumber = ({ type, ...field }: ObjectField): boolean => type === 'integer' || (type === 'string' && 'format' in field && field.format === 'decimal')
/** A column that names units, by its name, and by the values that the map has for it. One with a single value says nothing new. */
function isUnit(column: Column): boolean {
  const field = column[1]
  if (field.type !== 'string' || field.format !== undefined || !named(isUnitColumn, column) || named(isCurrency, column) || !rightsOf(field).includes('show')) return false
  const values = field.enum ?? field.examples
  return values === undefined || looksLikeUnits(values.map(String))
}
/** What is measured there, by its name or its title. */
const measured = ([name, { title }]: Column): ReturnType<typeof measuredIn> => measuredIn(name) ?? (title === undefined ? null : measuredIn(title))

/** A quantity of which the map does not say in which unit it is. When it says so, a sum over several of them is refused (check.ts). */
function isOpen(column: Column, all: readonly Column[]): boolean {
  const [, field] = column
  if (!isNumber(field) || field.unit !== undefined || field.unit_field !== undefined || ('currency' in field && field.currency !== undefined) || ('currency_field' in field && field.currency_field !== undefined) || named(namesItsUnit, column)) return false
  if (measured(column) !== null) return true
  // a table of what was measured: `value` and `unit`
  return named(isMeasured, column) && !all.some((one) => isNumber(one[1]) && measured(one) === 'quantity') && !all.some((one) => named(isCurrency, one))
}
/** `consumption` and `last_value`. `stock_value` is an amount of money. */
const isMeasured = (name: string): boolean => { const words = nameWords(name); return words.some((word) => MEASURED.has(word)) || (words.some((word) => VALUE.has(word)) && words.every((word) => VALUE.has(word) || BESIDE.has(word))) || /測定値|测量值|측정값/u.test(name) }
const MEASURED = new Set('reading readings measurement measured messwert consumption verbrauch lectura lettura leitura misura medida mesure'.split(' '))
const VALUE = new Set('value wert valeur valor valore'.split(' '))
const BESIDE = new Set('last current actual numeric num sensor meter raw result letzter aktueller'.split(' '))

/** The column beside this quantity that says its unit. `isOwn`: in the same table. */
function unitBeside(column: Column, all: readonly Column[], isOwn = true): Column | undefined {
  const units = all.filter(isUnit)
  if (units.length === 0) return undefined
  const byName = unitColumnOf(column[0], units.map(([name]) => name))
  if (byName !== null) return units.find(([name]) => name === byName)
  const titled = new Map(units.map((one) => [titleOf(...one), one]))
  const byTitle = unitColumnOf(titleOf(...column), [...titled.keys()])
  if (byTitle !== null) return titled.get(byTitle)
  // `weight` beside `uom`, and `value` beside `unit`, where nothing else is counted
  const isAlone = isOwn && units.length === 1 && measured(column) !== 'quantity' && !all.some((one) => one[0] !== column[0] && isNumber(one[1]) && measured(one) === 'quantity')
  return isAlone ? units[0] : undefined
}

/** Silent when the query looks at the unit, when it takes each quantity times something, and when the name of the quantity says its unit. `text`: the query as it was written. */
export function unitsTogether(text: string, question: CheckedQuestion, askable: Askable): UnitsTogether[] {
  const { named: looked, rows, added } = lookedAt(text, question, askable)
  const found = rows.flatMap((table) => {
    const all = Object.entries(table.fields)
    return added.flatMap(({ of, name, with: beside }): UnitsTogether[] => {
      const field = table.fields[name]
      // a quantity times its price is money, and one times a factor is counted in another unit
      if (of !== table.id || field === undefined || beside.some(([where, other]) => where !== of || other !== name) || !isOpen([name, field], all)) return []
      const place = unitOf([name, field], table, question, askable)
      if (place === null || looked.has(place.unit[0].toLowerCase()) || ('enum' in place.unit[1] && place.unit[1].enum?.length === 1)) return []
      const note = `"${titleOf(name, field)}" of "${table.title}" ${WHATEVER_UNIT} "${titleOf(...place.unit)}" of "${place.table.title}" names.`
      const asked = askedOf(question, table, place, askable)
      return [{ note, ...asked, ...(isLargest(text, name, question) && { mixed: null }) }]
    })
  })
  return [...new Map(found.map((one) => [one.note, one])).values()].slice(0, MOST_TABLES)
}
/** "Which article did we deliver the most of?": 64,560 pieces are not more than 58,353 metres. */
const isLargest = (text: string, name: string, { order }: CheckedQuestion): boolean =>
  /\blimit\s+\d/i.test(text) && order.some(({ by }) => 'formula' in by && columnsIn(by.formula).some((path) => path.endsWith(`.${name}`)))
/** Where a column stands that says something of the rows of a table: in the same row, or in that of another table. */
export interface Place { table: Rows; unit: Column; /** Of another table: the columns of the link to it. */ by: { own: readonly string[]; other: readonly string[] } | null }
/** In the same row, or with the article that it is about. What only another source knows, and the question does not read there, nobody is told: it could be one unit alone. */
function unitOf(column: Column, table: Rows, question: CheckedQuestion, askable: Askable): Place | null {
  const own = unitBeside(column, Object.entries(table.fields))
  if (own) return { table, unit: own, by: null }
  const here = askable.tables.find(({ id }) => id === table.id)?.connection
  const places = askable.links.flatMap(({ from, to, many, when }): Place[] => {
    if (when || many === 'both' || many === 'none') return []
    const [line, head] = many === 'to' ? [to, from] : [from, to]
    const other = line.table === table.id && head.table !== table.id ? askable.tables.find(({ id }) => id === head.table) : undefined
    const unit = other && (other.connection === here || question.tables.some(({ id }) => id === other.id)) && unitBeside(column, Object.entries(other.fields), false)
    return other && unit ? [{ table: other, unit, by: { own: line.fields, other: head.fields } }] : []
  })
  // two of them can say two things
  return places.length === 1 ? places[0]! : null
}
/** A small question beside this one goes to one source. */
const isOfOne = (question: CheckedQuestion, { connection }: AskableTable, askable: Askable): boolean =>
  question.across === undefined && question.tables.every(({ id }) => { const one = askable.tables.find((other) => other.id === id); return one !== undefined && !one.thing && one.connection === connection })
/** The same rows that the question counts, each with its unit. */
export function askedOf(question: CheckedQuestion, table: Rows, { table: of, unit: [unit, field], by }: Place, askable: Askable): Omit<UnitsTogether, 'note'> {
  const there = askable.tables.find(({ id }) => id === of.id)
  if (there === undefined || !rightsOf(field).includes('group')) return { unit: null, values: null, mixed: null }
  const alone = { unit: { table: there.name, column: unit }, values: null, mixed: null }
  if (!isOfOne(question, there, askable)) return alone
  const line = question.tables.find(({ id }) => id === table.id)
  const own = question.tables.find(({ id }) => id === of.id)
  const joined = line === undefined || own !== undefined || by === null ? null : joinedTo(line, there, by, askable, question)
  const as = (own ?? joined)?.as
  if (as === undefined) return alone
  const values = valuesOf(joined === null ? question : { ...question, tables: [...question.tables, joined] }, `${as}.${unit}`, rowsIn(question))
  if (question.keys.length === 0) return { ...alone, values }
  const how: Expr = { kind: 'call', name: 'count_different', args: [{ kind: 'reference', reference: { root: 'row', path: [`${as}.${unit}`] }, from: 0, to: 0 }], from: 0, to: 0 }
  const several: Expr = { kind: 'compare', op: '>', left: how, right: { kind: 'literal', type: 'whole', value: '1', from: 0, to: 0 }, from: 0, to: 0 }
  return { ...alone, values, mixed: { ...values, keys: question.keys, having: several, limit: 1, columns: [{ ...values.columns[1]!, title: 'units', how: 'count_different', from: { formula: how } }], order: [] } }
}
/** The article of these lines, which the query does not read, as the map links both. Only in the same source, where a key is the same text on both sides. */
function joinedTo(line: CheckedTable, of: AskableTable, by: NonNullable<Place['by']>, askable: Askable, { tables }: CheckedQuestion): CheckedTable | null {
  if (!askable.tables.some(({ id }) => id === line.id)) return null
  const as = `t${Math.max(...tables.map((table) => Number(table.as.slice(1)))) + 1}`
  return { as, id: of.id, isOptional: true, on: { pairs: by.own.map((name, at) => [`${as}.${by.other[at]!}`, `${line.as}.${name}`] as const), only: null } }
}
/**
 * "M8 bolts, 4.20 for a hundred": the price stands there with a 100 beside it, and `sum(menge * preis)` is a hundred times too much. Silent when the query looks at that column. `text`: the query as it was
 * written.
 */
export function pricedPer(text: string, question: CheckedQuestion, askable: Askable): PricedPer[] {
  const { named: looked, added } = lookedAt(text, question, askable)
  const fieldsOf = (id: string): Columns => askable.tables.find((one) => one.id === id)?.fields ?? askable.overThings?.map.objects[id]?.fields ?? {}
  const found = added.flatMap(({ of, name, with: beside }): PricedPer[] => {
    const field = fieldsOf(of)[name]
    const isTimes = beside.some(([where, other]) => { const one = fieldsOf(where)[other]; return one !== undefined && other !== name && isNumber(one) && !named(namesMoney, [other, one]) && (measured([other, one]) !== null || named(isQuantity, [other, one])) })
    if (field === undefined || !isTimes || !named(namesMoney, [name, field])) return []
    const per = Object.entries(fieldsOf(of)).find((one) => isNumber(one[1]) && named(isPricedPer, one))
    const table = askable.tables.find(({ id }) => id === of)
    if (per === undefined || table === undefined || looked.has(per[0].toLowerCase()) || ('enum' in per[1] && per[1].enum?.length === 1)) return []
    const as = question.across ? undefined : question.tables.find(({ id }) => id === of)?.as
    const mayGroup = rightsOf(per[1]).includes('group')
    return [{
      note: `"${titleOf(name, field)}" of "${table.title}" is for as many as "${titleOf(...per)}" says, ${PRICED_PER}.`,
      isSure: named(isSurelyPricedPer, per), unit: mayGroup ? { table: table.name, column: per[0] } : null, values: mayGroup && as !== undefined && isOfOne(question, table, askable) ? valuesOf(question, `${as}.${per[0]}`, rowsIn(question)) : null,
    }]
  })
  return [...new Map(found.map((one) => [one.note, one])).values()].slice(0, MOST_TABLES)
}
/** The sentence once its source was asked. Null: each price is for one, or the column holds prices and no "for a hundred". `rows` is null when nobody could ask. */
export function withPer({ note, values, isSure }: PricedPer, rows: ReadonlyArray<ReadonlyArray<string | null>> | null): string | null {
  if (rows === null) return isSure ? note : null
  const there = rows.flatMap(([value]) => (value === null || value === undefined ? [] : [Number(value)]))
  const isPer = there.some((value) => value !== 1 && value !== 0) && there.every((value) => value === 0 || value === 12 || value === 144 || /^(?:1|2|5|25)0*$/.test(String(value)))
  return !isPer ? null : values === null ? note : withValues({ note }, rows.map(([value, count]) => [value == null ? null : String(Number(value)), count ?? null]))
}
/** The sentence once its source was asked. Null: everything that counts here has the same unit. `mixed`: whether a line of the answer has several. Units of rows that the question may not count have no number. */
export function withUnits({ note, values }: UnitsTogether, rows: ReadonlyArray<ReadonlyArray<string | null>>, mixed: boolean): string | null {
  const units = new Map<string, [value: string, rows: number]>()
  // "KG" and "kg" are one
  for (const [value, many] of rows) if (value?.trim()) { const key = value.trim().toLowerCase(); const before = units.get(key); units.set(key, [before?.[0] ?? value.trim(), (before?.[1] ?? 0) + Number(many ?? 0)]) }
  if (units.size < 2 || !mixed || !looksLikeUnits([...units.keys()])) return null
  return values === null ? note : withValues({ note }, [...units.values()].map(([value, many]) => [value, String(many)]))
}
