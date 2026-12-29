/**
 * What a decision table gives when several of its rows may fit one case: the most important one, a list, or one number out of theirs. Each way is
 * a hit policy of DMN 1.5 (8.2.11 of the standard), and `../schema/fits.ts` has their names here. A table with one row that decides, `one` and
 * `first`, does not come here.
 */
import { add, compare, type ExprProblem, evaluateValue, type ExprValues, failed, fittingRows, type Json, type CheckedValue, type DecisionTable, namesOf, noRow, parseExact, TooLarge, writeExact, writeInto } from '../expr/index.ts'
import { checkData } from '../schema/data-check.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { type Fits, givesList, givesOf, hasOrder, whenNoneFits } from '../schema/fits.ts'
import type { Rule } from '../schema/rules.ts'
import { DECIMAL_PATTERN } from '../schema/values.ts'

/** A row that fits, and what it gives. */
export interface GivenByRow {
  row: string
  gives: { [name: string]: Json }
}

export type Together =
  | { ok: true; output: Json; row?: string; rows?: GivenByRow[] }
  | { ok: false; code: 'output' | 'no_row' | 'several_rows' | 'row_failed' | 'otherwise_failed' | 'no_place' | 'two_currencies' | 'value_too_large'; message: string; rows: string[]; problem?: ExprProblem }

export const OTHERWISE = 'otherwise'

type RuleOfTable = Pick<Rule, 'output'> & { table?: Pick<NonNullable<Rule['table']>, 'fits' | 'order'> }

const wrong = (code: Extract<Together, { ok: false }>['code'], message: string, rows: ReadonlyArray<{ row: string }> = []): Together => ({ ok: false, code, message, rows: rows.map(({ row }) => row) })
const named = (rows: ReadonlyArray<{ row: string }>): string => namesOf(rows.map(({ row }) => ({ id: row })))
const own = (fields: Readonly<Record<string, Json>>, name: string): Json | undefined => (Object.hasOwn(fields, name) ? fields[name] : undefined)

export function decideTogether(rule: RuleOfTable, table: DecisionTable<Fits>, otherwise: CheckedValue | null, values: ExprValues): Together {
  const gives = givesOf(rule)
  if ('problem' in gives) return wrong('no_row', gives.problem)
  const fitting = fittingRows(table, values)
  if (!fitting.ok) return fitting
  const rows: GivenByRow[] = []
  for (const row of fitting.rows) {
    const result = evaluateValue(row.gives, values)
    if (!result.ok) return failed(row, result.problem)
    rows.push({ row: row.id, gives: writeInto(result.value, gives.row) as GivenByRow['gives'] })
  }
  if (rows.length === 0) {
    if (!otherwise) {
      const nothing = whenNoneFits(rule)
      return nothing ? { ok: true, output: nothing, rows } : noRow()
    }
    const result = evaluateValue(otherwise, values)
    if (!result.ok) return { ok: false, code: 'otherwise_failed', message: result.problem.message, rows: [], problem: result.problem }
    rows.push({ row: OTHERWISE, gives: writeInto(result.value, gives.row) as GivenByRow['gives'] })
  }
  for (const { row, gives: one } of rows) {
    const [misfit] = checkData(gives.row, one)
    if (misfit) return wrong('output', `The row "${row}" gives something that does not fit the output${misfit.path.length > 0 ? `, at "${misfit.path.join('.')}"` : ''}. ${misfit.message}`, [{ row }])
  }
  const isOtherwise = rows[0]!.row === OTHERWISE && fitting.rows.length === 0
  const from = isOtherwise ? { row: OTHERWISE } : { rows }

  if (gives.as === 'count') return { ok: true, output: { [gives.name]: rows.length }, rows }
  if (gives.as === 'value') return valueOf(gives, table.fits, rows, from)
  if (table.fits === 'any') {
    const other = rows.find((row) => !isSame(row.gives, rows[0]!.gives, gives.row))
    if (other) return wrong('several_rows', `The rows ${named(rows)} fit this case. All of them have to give the same, and "${rows[0]!.row}" and "${other.row}" do not.`, rows)
    return { ok: true, output: rows[0]!.gives, row: rows[0]!.row, ...(!isOtherwise && { rows }) }
  }
  let ordered: readonly GivenByRow[] = rows
  if (hasOrder(table.fits) && !isOtherwise) {
    const order = orderOf(rule)
    const ranks = new Map<GivenByRow, readonly number[]>()
    for (const row of rows) {
      const rank = rankOf(order, row.gives)
      // its value is not said: only a calculated one comes here, and the case may hide what it was made of
      if ('without' in rank) return wrong('no_place', `The row "${row.row}" gives something for "${rank.without}", and "order" of the table does not say how important that is.`, [row])
      ranks.set(row, rank.places)
    }
    ordered = rows.toSorted((one, other) => compareRanks(ranks.get(one)!, ranks.get(other)!))
    if (gives.as === 'row') {
      const [best] = ordered
      const alike = ordered.filter((row) => compareRanks(ranks.get(row)!, ranks.get(best!)!) === 0)
      const other = alike.find((row) => !isSame(row.gives, best!.gives, gives.row))
      if (other) return wrong('several_rows', `The rows ${named(alike)} fit this case, are equally important, and do not give the same. Write into "order" of the table what is more important.`, alike)
    }
  }
  if (gives.as === 'row') return { ok: true, output: ordered[0]!.gives, row: ordered[0]!.row, ...(!isOtherwise && { rows: [...ordered] }) }
  const items = ordered.flatMap((row): Json[] => {
    if (!gives.isPlain) return [row.gives]
    const item = own(row.gives, gives.name)
    return item === undefined ? [] : [item]
  })
  return { ok: true, output: { [gives.name]: items }, ...(isOtherwise ? from : { rows: [...ordered] }) }
}

function valueOf({ name, currency, row }: Extract<ReturnType<typeof givesOf>, { as: 'value' }>, fits: Fits, rows: readonly GivenByRow[], from: { row: string } | { rows: GivenByRow[] }): Together {
  const schema = row.properties[name]!
  // a row that gives no value adds nothing
  const those = rows.filter(({ gives }) => (own(gives, name) ?? null) !== null)
  if (currency !== null) {
    const other = those.find(({ gives }) => own(gives, currency) !== own(those[0]!.gives, currency))
    if (other) {
      return wrong('two_currencies', `The rows ${named(those)} fit this case, and the amounts of "${those[0]!.row}" and "${other.row}" are in different currencies. Nobody can ${fits === 'sum' ? 'add them up' : 'compare them'}.`, those)
    }
  }
  const beside = currency !== null && those[0] && own(those[0].gives, currency) !== undefined ? { [currency]: own(those[0].gives, currency)! } : {}
  if (fits === 'sum') {
    try {
      const total = writeExact(those.map(({ gives }) => parseExact(String(own(gives, name)))!).reduce(add, parseExact('0')!))
      if ('problem' in total || !DECIMAL_PATTERN.test(total.text) || (schema.type === 'integer' && !Number.isSafeInteger(Number(total.text)))) return tooLarge(name, those)
      return { ok: true, output: { [name]: schema.type === 'integer' ? Number(total.text) : total.text, ...beside }, ...from }
    } catch (error) {
      if (error instanceof TooLarge) return tooLarge(name, those)
      throw error
    }
  }
  const side = fits === 'smallest' ? -1 : 1
  const [first, ...others] = those.map(({ gives }) => own(gives, name)!)
  const best = others.reduce((found: Json | undefined, one) => (Math.sign(compareValues(schema, one, found!)) === side ? one : found), first)
  return { ok: true, output: { ...(best !== undefined && { [name]: best }), ...beside }, ...from }
}

const tooLarge = (name: string, rows: readonly GivenByRow[]): Together => wrong('value_too_large', `The sum of "${name}" of the rows ${named(rows)} becomes a number with too many digits.`, rows)

/** Below zero when the first one is smaller. Numbers and amounts by what they are, and days and moments by when they are. */
function compareValues(schema: DataSchema, one: Json, other: Json): number {
  if (schema.type === 'string' && schema.format === 'date-time') return Date.parse(String(one)) - Date.parse(String(other))
  if (schema.type === 'string' && schema.format === 'date') return String(one) < String(other) ? -1 : String(one) > String(other) ? 1 : 0
  return compare(parseExact(String(one))!, parseExact(String(other))!)
}

// --- What is more important -------------------------------------------------------------------------------------------------------------

export interface OrderOfField {
  name: string
  schema: DataSchema
  values: readonly Json[]
}

/** The results that count, from left to right, as the standard says it, each with its values. */
export function orderOf(rule: RuleOfTable): OrderOfField[] {
  const gives = givesOf(rule)
  const order = rule.table?.order ?? {}
  return Object.entries('problem' in gives ? {} : gives.row.properties).flatMap(([name, schema]) => (Object.hasOwn(order, name) ? [{ name, schema, values: order[name]! }] : []))
}

/** The place of a row, for each result that counts. A result that the row does not give comes last. */
export function rankOf(order: readonly OrderOfField[], gives: Readonly<Record<string, Json>>): { places: number[] } | { without: string; value: Json } {
  const places: number[] = []
  for (const { name, schema, values } of order) {
    const value = own(gives, name) ?? null
    const place = value === null ? values.length : values.findIndex((one) => isSame(one, value, schema))
    if (place < 0) return { without: name, value }
    places.push(place)
  }
  return { places }
}

export function compareRanks(one: readonly number[], other: readonly number[]): number {
  for (const [index, place] of one.entries()) if (place !== other[index]) return place - other[index]!
  return 0
}

/**
 * The rows for the record of a run, where each value costs room: of a list only which they are, because it holds what they gave. Null for a
 * table in which one row fits.
 */
export function rowsForRecord({ table }: RuleOfTable, rows: readonly GivenByRow[] | undefined): { rows: string[]; gives: GivenByRow['gives'][] | null } | null {
  const fits = table?.fits ?? 'one'
  const isShown = givesList(fits) || fits === 'count'
  return rows ? { rows: rows.map(({ row }) => row), gives: isShown ? null : rows.map(({ gives }) => gives) } : null
}

/** Whether a result stands there as it is. What an expression gives is known only when it runs. */
export const isFixed = (value: Json): boolean => (typeof value === 'string' ? !value.includes('${') : typeof value !== 'object' || value === null || Object.values(value).every(isFixed))

/** Whether two results are the same: `"5"` and `"5.00"` are the same amount, and the order of the fields says nothing. */
export function isSame(one: Json | undefined, other: Json | undefined, schema: DataSchema | undefined): boolean {
  if (one === other) return true
  if (one === undefined || other === undefined || one === null || other === null) return false
  if (Array.isArray(one)) return Array.isArray(other) && one.length === other.length && one.every((item, index) => isSame(item, other[index], schema?.type === 'array' ? schema.items : undefined))
  if (typeof one === 'object') {
    if (typeof other !== 'object' || Array.isArray(other)) return false
    const fields = (schema as ObjectData | undefined)?.properties ?? {}
    return [...new Set([...Object.keys(one), ...Object.keys(other)])].every((name) => isSame(own(one, name), own(other, name), Object.hasOwn(fields, name) ? fields[name] : undefined))
  }
  if (schema?.type === 'string' && schema.format === 'decimal') {
    const [left, right] = [parseExact(String(one)), parseExact(String(other))]
    return left !== null && right !== null && compare(left, right) === 0
  }
  return false
}
