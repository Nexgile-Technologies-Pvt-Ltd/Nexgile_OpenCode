/**
 * A number that was found in a query, in the words of the map: over one object, or over a thing when it needs several tables. It is checked as every
 * number is, and what the objects have to say for it is changed beside: that an amount is added up, which column holds its currency, and the table of rates.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { checkAcross, checkNumber, fieldOfThing, Reach, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import { leadingPart, type BusinessObject, type MapThing, type ObjectField, type PackageNumber } from '@nexgile/agent-spec/schema'
import { functionsIn } from '../from-models/formula.ts'
import { inFullOf, movesOfField, type MovesOf } from '../from-models/kept.ts'
import { rateOfField, withRateOfRow, type RateOfColumn } from '../from-models/rate-of-row.ts'
import { changed, column, columnName, columnsOf, write, type ColumnName } from '../from-models/tree.ts'
import { Untold, type Why } from '../from-models/why.ts'
import { fieldForColumn } from '../from-sql/objects.ts'
import type { EntryContent } from '../entry/entry.ts'
import type { FoundNumber } from './numbers.ts'
import { isLineOf } from './own-thing.ts'

export interface MapAt {
  map: MapForNumbers
  /** The object of the map for a table. Null: the map has none. */
  objectOf(table: string): string | null
  /** The currency into which a table of rates changes, when the query says it. */
  into: string | null
  /** A thing of which nobody has spoken yet, for a number that no thing of the map can hold. Null: this table can be none. */
  ownThing?(object: BusinessObject): MapThing | null
}

/** The part of a number that a query can say. Its name and its words come from somebody else. */
export type SaidNumber = Pick<PackageNumber, 'object' | 'thing' | 'formula' | 'where' | 'unit' | 'rates' | 'day' | 'looks_back'>
export interface InMap {
  ok: true
  said: SaidNumber
  /** Objects with what the number needs of them, and only those that change. */
  objects: BusinessObject[]
  /**
   * The currency stands in the head of an order and the amount in its lines, and the map changes an amount only by the currency beside it. So the amount of the head is
   * taken. Whether both are the same, only a try says.
   */
  instead: { from: string; to: string } | null
  /** The one of `ownThing` over which it goes. */
  thing?: MapThing
  /** Each amount is taken with the rate of its row, and the map knows the currency in which all of them are then. */
  isRated?: true
}
export type Told = InMap | { ok: false; why: Why }

const PROBE = 'number-of-a-query'
const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)
const inNames = (id: string): string => id.replaceAll('-', '_')

export function intoMap(found: FoundNumber, at: MapAt): Told {
  try { return said(found, at) } catch (error) { if (error instanceof Untold) return { ok: false, why: error.why }; throw error }
}

function said(given: FoundNumber, { map, objectOf, into, ownThing }: MapAt): InMap {
  const { found, instead } = withAmountOfHead(given, map, objectOf)
  const objects = new Map<string, BusinessObject>()
  const objectAt = (table: string): BusinessObject => {
    const id = objectOf(table)
    const object = id === null ? undefined : (objects.get(id) ?? own(map.objects, id))
    if (!object) throw new Untold('not_in_map', table)
    return object
  }
  const fieldAt = ({ table, field }: ColumnName): { object: BusinessObject; name: string } => {
    const object = objectAt(table)
    const name = fieldForColumn(object as unknown as EntryContent, field)
    if (name === null) throw new Untold('closed_column', `${table}.${field}`)
    return { object, name }
  }
  const change = (name: ColumnName, by: (field: ObjectField) => ObjectField): void => {
    const { object, name: field } = fieldAt(name)
    const before = object.fields[field]!
    if (before.agents_may === 'never') throw new Untold('closed_column', `${name.table}.${name.field}`)
    const after = by(before)
    if (after !== before) objects.set(object.id, { ...object, fields: { ...object.fields, [field]: after } })
  }
  const may = (right: 'show' | 'group' | 'add_up') => (field: ObjectField): ObjectField => {
    const rights = field.agents_may
    return rights === 'never' || rights?.includes(right) ? field : { ...field, agents_may: [...(rights ?? ['show' as const]), right] }
  }

  // the company adds this column up already. An average only has to see each value: that of a price says nothing of a sum
  for (const one of functionsIn(found.formula)) if (one.name === 'sum') for (const name of columnsOf(one.args[0]!)) if (isNumber(fieldAt(name)) && !isRate(fieldAt(name))) change(name, may('add_up'))
  for (const name of columnsOf(found.formula, found.where)) change(name, may('show'))
  if (found.day) change(found.day.column, may('group'))
  if (found.rates) {
    const { rates } = found
    const currency = fieldAt(rates.of)
    for (const name of rates.amounts) {
      const holder = fieldAt(name)
      if (holder.object.id !== currency.object.id) throw new Untold('currency_elsewhere', `${name.table}.${name.field}`)
      change(name, (field) => (field.type !== 'string' || field.currency_field !== undefined || field.currency !== undefined ? field : { ...field, currency_field: currency.name }))
    }
    const table = objectAt(rates.table)
    if (!table.rates) {
      if (into === null) throw new Untold('rates_into', rates.table)
      const [since, rate, unit] = [rates.since, rates.rate, rates.currency].map((field) => fieldAt({ table: rates.table, field }).name) as [string, string, string]
      objects.set(table.id, { ...table, rates: { currency: unit, since, rate, into, ...(rates.where ? { where: write(rates.where, (name) => fieldAt(name).name) } : {}) } })
    }
  }

  // the query works with what the source keeps, such as cents, and the map has the amounts in full
  const moves: MovesOf = ([table, field]) => { const { object, name } = fieldAt({ table: table!, field: field! }); return movesOfField(object.fields[name]) }
  // and it says itself what an invoice in the currency of the company is worth, which the map knows of its rates
  const rateOf: RateOfColumn = (name) => { const { object, name: field } = fieldAt(name); return rateOfField(object.fields[field], object.fields, (one) => ({ table: name.table, field: (object.fields[one] as { column?: string }).column ?? one })) }
  const [formula, where] = [withRateOfRow(inFullOf(found.formula, moves), rateOf), found.where && inFullOf(found.where, moves)]
  const rated = columnsOf(formula).some((name) => rateOf(name) !== null) ? { isRated: true as const } : {}
  const isOne = new Set(found.tables.map((table) => objectAt(table).id)).size === 1 && !found.rates
  const unit = unitOf({ ...found, formula }, (name) => fieldAt(name), into)
  const rest = { ...(unit === null ? {} : { unit }) }
  if (isOne) {
    const object = objectAt(found.tables[0]!)
    const nameOf = (name: ColumnName) => fieldAt(name).name
    const number: SaidNumber = { object: object.id, formula: write(formula, nameOf), ...(where ? { where: write(where, nameOf) } : {}), ...rest, ...(found.day ? { day: nameOf(found.day.column) } : {}) }
    const { problems, currency } = checkNumber(number, objectAt(found.tables[0]!))
    wrongIn(problems)
    return { ok: true, said: unit === null && currency !== null ? { ...number, unit: currency } : number, objects: [...objects.values()], instead, ...(currency !== null && rated) }
  }
  // the thing of the table whose day counts comes first
  const withChanges: MapForNumbers = { ...map, objects: { ...map.objects, ...Object.fromEntries(objects) } }
  const ids = [...new Set(found.tables.map((table) => objectAt(table).id))]
  const things = Object.values(map.things).flatMap((thing) => { const at = ids.findIndex((id) => thing.in[leadingPart(thing)]!.object === id); return at < 0 ? [] : [{ thing, at }] }).toSorted((left, right) => left.at - right.at).map(({ thing }) => thing)
  const main = countedIn(found.formula)
  let problem: string | null = null
  const over = (thing: MapThing, now: MapForNumbers, reach: Reach): Pick<InMap, 'said' | 'isRated'> | null => {
    // count() over a thing counts the things, and nothing else
    if (main !== null && objectAt(main).id !== thing.in[leadingPart(thing)]!.object) return null
    const nameOf = (name: ColumnName): string => { const { object, name: field } = fieldAt(name); return nameOver(now, thing, object.id, field) }
    // the text of a formula calls a field of another table by both names
    const inText = (expr: Expr): string => write(expr, nameOf)
    const number: SaidNumber = {
      thing: thing.id, formula: inText(formula), ...(where ? { where: inText(where) } : {}), ...rest,
      ...(found.rates ? { rates: { object: objectAt(found.rates.table).id, ...(found.day && same(found.day.column, found.rates.day) ? {} : { day: nameOf(found.rates.day) }) } } : {}),
      ...(found.day ? { day: nameOf(found.day.column) } : {}),
    }
    const checked = checkAcross(PROBE, { ...now, numbers: { ...map.numbers, [PROBE]: { id: PROBE, title: 'A number', state: 'draft', ...number } as unknown as PackageNumber } }, reach)
    if (checked.number !== null) return { said: unit === null && checked.number.currency !== null ? { ...number, unit: checked.number.currency } : number, ...(checked.number.currency !== null && rated) }
    problem ??= checked.problems.find(({ severity }) => severity === 'error')?.message ?? null
    return null
  }
  const reach = new Reach(withChanges)
  for (const thing of things) { const number = over(thing, withChanges, reach); if (number) return { ok: true, ...number, objects: [...objects.values()], instead } }
  const problemBefore = problem
  // the table whose amounts are added up or whose rows are counted comes first: what stands beside it says more about it. Only the lines of an invoice come after the invoice
  const added = main === null ? [...columnsOf(found.formula).map(({ table }) => table), ...(found.day ? [found.day.column.table] : []), ...found.tables] : [main]
  const isLine = (id: string): boolean => isLineOf(withChanges.objects[id]!, ids, map)
  for (const id of ownThing ? [...new Set(added.map((table) => objectAt(table).id))].toSorted((one, other) => Number(isLine(one)) - Number(isLine(other))) : []) {
    const thing = ownThing!(withChanges.objects[id]!)
    if (!thing) continue
    const now = { ...withChanges, things: { ...map.things, [thing.id]: thing } }
    const number = over(thing, now, new Reach(now))
    if (number) return { ok: true, ...number, objects: [...objects.values()], instead, thing }
  }
  if (problemBefore !== null) throw new Untold('does_not_fit', problemBefore)
  throw new Untold('no_thing', found.tables.join(', '))
}

const same = (left: ColumnName, right: ColumnName): boolean => left.table === right.table && left.field === right.field
const isNumber = ({ object, name }: { object: BusinessObject; name: string }): boolean => { const field = object.fields[name]!; return field.type === 'integer' || (field.type === 'string' && field.format === 'decimal') }
const isRate = ({ object, name }: { object: BusinessObject; name: string }): boolean => { const field = object.fields[name]!; return field.type === 'string' && field.rate !== undefined }
function wrongIn(problems: readonly { severity: string; message: string }[]): void {
  const wrong = problems.find(({ severity }) => severity === 'error')
  if (wrong) throw new Untold('does_not_fit', wrong.message)
}

/** The table whose rows `count()` counts. Null: it counts none. */
function countedIn(formula: Expr): string | null {
  for (const one of functionsIn(formula)) if (one.name === 'count' && 'over' in one && typeof one.over === 'string') return one.over
  return null
}

/** How a number over this thing calls a field: by the name of the thing, by another thing with its name, or by the table. */
export function nameOver(map: MapForNumbers, thing: MapThing, object: string, field: string): string {
  const inThing = (one: MapThing): string | null => {
    const part = Object.values(one.in).find((each) => each.object === object)
    if (!part) return null
    const names = [...Object.entries(part.fields ?? {}).flatMap(([name, at]) => (at === field ? [name] : [])), field]
    return names.find((name) => { const at = fieldOfThing(map, one, name); return at?.object === object && at.field === field }) ?? null
  }
  const mine = inThing(thing)
  if (mine !== null) return mine
  for (const other of Object.values(map.things)) { const name = other.id === thing.id ? null : inThing(other); if (name !== null) return `${inNames(other.id)}.${name}` }
  return `${inNames(object)}.${field}`
}

/** "%", "days" or a currency, where the query itself says it. */
function unitOf(found: FoundNumber, fieldAt: (name: ColumnName) => { object: BusinessObject; name: string }, into: string | null): string | null {
  const { formula, rates } = found
  const times = (expr: Expr): boolean => expr.kind === 'math' && ((expr.op === '*' && [expr.left, expr.right].some((one) => one.kind === 'literal' && Number(one.value) === 100)) || (expr.op === '/' && times(expr.left)))
  if (times(formula)) return '%'
  const amounts = (expr: Expr): boolean => {
    if (expr.kind === 'math') return expr.op === '+' || expr.op === '-' ? amounts(expr.left) && amounts(expr.right) : expr.op === '/' && amounts(expr.left) && !amounts(expr.right)
    if (expr.kind === 'minus') return amounts(expr.of)
    return expr.kind === 'call' && expr.name !== 'count' && expr.name !== 'count_different' && columnsOf(expr.args[0]!).some((name) => { const { object, name: field } = fieldAt(name); const at = object.fields[field]!; return at.type === 'string' && at.format === 'decimal' })
  }
  if (rates && amounts(formula)) return into ?? fieldAt({ table: rates.table, field: rates.currency }).object.rates?.into ?? null
  if (formula.kind === 'call' && formula.args[0]?.kind === 'call' && formula.args[0].name === 'days_between') return 'days'
  if (formula.kind === 'call' && formula.args[0]?.kind === 'call' && formula.args[0].name === 'minutes_between') return 'minutes'
  if (!amounts(formula)) return null
  // one currency for all of it, as the objects say
  const currencies = new Set(columnsOf(formula).flatMap((name) => { const { object, name: field } = fieldAt(name); const at = object.fields[field]!; return at.type === 'string' && at.format === 'decimal' ? [at.currency ?? null] : [] }))
  const [only] = [...currencies]
  return currencies.size === 1 && only != null ? only : null
}

/** With the amount of the order in place of those of its lines, when only the order says the currency. */
function withAmountOfHead(found: FoundNumber, map: MapForNumbers, objectOf: (table: string) => string | null): { found: FoundNumber; instead: InMap['instead'] } {
  const { rates } = found
  const away = rates?.amounts.filter(({ table }) => table !== rates.of.table) ?? []
  if (!rates || away.length === 0) return { found, instead: null }
  const head = objectOf(rates.of.table)
  const object = head === null ? undefined : own(map.objects, head)
  const [amount, other] = away
  const field = object && !other ? fieldForColumn(object as unknown as EntryContent, amount!.field) : null
  const isAlone = functionsIn(found.formula).every((one) => one.args[0] === undefined || !columnsOf(one.args[0]).some((name) => same(name, amount!)) || (one.name === 'sum' && columnName(one.args[0]) !== null))
  if (!object || field === null || !isAlone || !isNumber({ object, name: field })) throw new Untold('currency_elsewhere', `${amount!.table}.${amount!.field}`)
  const to = { table: rates.of.table, field: amount!.field }
  const formula = changed(found.formula, (part) => { const name = columnName(part); return name && same(name, amount!) ? column(to.table, to.field) : part })
  const used = new Set(columnsOf(formula, found.where).map(({ table }) => table))
  return {
    found: { ...found, formula, tables: [...new Set([to.table, ...found.tables])].filter((table) => used.has(table) || table === to.table), rates: { ...rates, amounts: [...rates.amounts.filter((name) => !same(name, amount!)), to] } },
    instead: { from: `${amount!.table}.${amount!.field}`, to: `${to.table}.${to.field}` },
  }
}
