/**
 * Formulas of Power BI made by chance, worked out twice: here by the rules that the documents of DAX give for a missing value, and by the rules of the map
 * after the translation. https://learn.microsoft.com/en-us/dax/dax-operator-reference, https://learn.microsoft.com/en-us/dax/containsrow-function-dax
 */
import { expect, test } from 'bun:test'
import { worthOf } from '../../../bench/models/worth.ts'
import type { ColumnKind } from '../../from-sql/describe.ts'
import { draftFromModel, readModel } from '../index.ts'
import { readDax, type Dax } from '../power-bi/parse.ts'

const KINDS: Record<string, ColumnKind> = { a: 'decimal', b: 'decimal', c: 'decimal', s: 'text', r: 'text', f: 'boolean', g: 'boolean', d: 'date', e: 'date' }
const TYPES: Partial<Record<ColumnKind, string>> = { decimal: 'double', text: 'string', boolean: 'boolean', date: 'dateTime' }
const DAYS = ['2026-01-31', '2026-02-01', '2025-12-31', '2026-12-31', '2027-01-01']

/** Numbers by chance that are the same each time. */
let at = Number(process.env.SEED ?? 20_270_102)
const below = (most: number): number => { at = (at * 48_271) % 2_147_483_647; return at % most }
const one = <Of>(list: readonly Of[]): Of => list[below(list.length)]!

type Value = number | string | boolean | null
const rows = Array.from({ length: 90 }, (): Record<string, Value> => {
  const often = <Of>(value: Of): Of | null => (below(4) === 0 ? null : value)
  return { a: often(below(7) - 2), b: often(below(5)), c: 1 + below(4), s: often(one(['x', 'xy', 'z'])), r: often(one(['x', 'z'])), f: often(below(2) === 0), g: often(below(2) === 0), d: often(one(DAYS)), e: often(one(DAYS)) }
}, 20_000)

/** What DAX gives for one row. A missing value is null. */
function inRow(dax: Dax, row: Record<string, Value>): Value {
  const of = (part: Dax): Value => inRow(part, row)
  const isYes = (part: Dax): boolean => of(part) === true || (typeof of(part) === 'number' && of(part) !== 0)
  switch (dax.is) {
    case 'number': return Number(dax.text)
    case 'text': return dax.text
    case 'yes': return dax.value
    case 'blank': return null
    case 'column': return row[dax.name]!
    case 'minus': { const value = of(dax.of); return value === null ? null : -Number(value) }
    case 'math': {
      const [left, right] = [of(dax.left), of(dax.right)]
      if (dax.op === '*') return left === null || right === null ? null : Number(left) * Number(right)
      if (left === null && right === null) return null
      return dax.op === '+' ? Number(left) + Number(right) : Number(left) - Number(right)
    }
    case 'not': return !isYes(dax.of)
    case 'logic': return dax.op === 'and' ? isYes(dax.left) && isYes(dax.right) : isYes(dax.left) || isYes(dax.right)
    case 'compare': {
      const [left, right] = [of(dax.left), of(dax.right)]
      if (dax.like === 'strict' && (left === null || right === null)) return left === right
      // nothing is 0, the empty text, no, or a day in 1899, whatever stands on the other side
      const other = (value: Value, beside: Value): number | string => (value !== null ? (typeof value === 'boolean' ? Number(value) : value) : typeof beside === 'string' ? (/^\d{4}-/.test(beside) ? '1899-12-30' : '') : 0)
      const [x, y] = [other(left, right), other(right, left)]
      return { '==': x === y, '!=': x !== y, '<': x < y, '<=': x <= y, '>': x > y, '>=': x >= y }[dax.op]
    }
    case 'in': { const values = dax.of.map(of); return (dax.list as Extract<Dax, { is: 'set' }>).rows.some((list) => list.every((value, at) => of(value) === values[at])) }
    case 'call': {
      const [first, second, third] = dax.args as [Dax, Dax, Dax]
      switch (dax.name) {
        case 'ISBLANK': return of(first) === null
        case 'IF': return isYes(first) ? of(second) : third ? of(third) : null
        case 'COALESCE': return of(first) ?? of(second)
        case 'DIVIDE': { const [over, under] = [of(first), of(second)]; return over === null || under === null || Number(under) === 0 ? null : Number(over) / Number(under) }
        case 'DATE': return `${inRow(first, row)}-${String(of(second)).padStart(2, '0')}-${String(of(third)).padStart(2, '0')}`
        case 'YEAR': return Number(String(of(first) ?? '1899').slice(0, 4))
        case 'SWITCH': {
          const [value, ...rest] = dax.args as [Dax, ...Dax[]]
          for (let pair = 0; pair + 1 < rest.length; pair += 2) if (inRow({ is: 'compare', op: '==', left: value, right: rest[pair]! }, row) === true) return of(rest[pair + 1]!)
          return rest.length % 2 === 1 ? of(rest.at(-1)!) : null
        }
      }
    }
  }
  throw new Error(JSON.stringify(dax))
}
/** What DAX gives for the whole. */
function outside(dax: Dax, all: typeof rows): number | null {
  if (dax.is === 'math') {
    const [left, right] = [outside(dax.left, all), outside(dax.right, all)]
    return left === null && right === null ? null : dax.op === '+' ? Number(left) + Number(right) : Number(left) - Number(right)
  }
  if (dax.is !== 'call') throw new Error(dax.is)
  const [first, second] = dax.args as [Dax, Dax]
  const table = (of: Dax): typeof rows => (of.is === 'call' ? table(of.args[0]!).filter((row) => inRow(of.args[1]!, row) === true) : all)
  const values = () => table(first).map((row) => inRow(second, row)).filter((value) => value !== null).map(Number)
  const sum = (list: number[]) => (list.length === 0 ? null : list.reduce((left, right) => left + right, 0))
  switch (dax.name) {
    case 'COUNTROWS': return table(first).length
    case 'CALCULATE': return outside(first, all.filter((row) => dax.args.slice(1).every((filter) => inRow(filter.is === 'call' && filter.name === 'KEEPFILTERS' ? filter.args[0]! : filter, row) === true)))
    case 'SUM': return sum(all.flatMap((row) => (inRow(first, row) === null ? [] : [Number(inRow(first, row))])))
    case 'SUMX': return sum(values())
    case 'AVERAGEX': { const list = values(); return list.length === 0 ? null : sum(list)! / list.length }
    case 'MAXX': { const list = values(); return list.length === 0 ? null : Math.max(...list) }
    case 'DIVIDE': { const [over, under] = [outside(first, all), outside(second, all)]; return !under ? null : Number(over) / under }
  }
  throw new Error(dax.name)
}

const dayText = (): string => { const [year, month, date] = one(DAYS).split('-').map(Number); return `DATE(${year}, ${month}, ${date})` }
function number(deep: number): string {
  if (deep === 0 || below(3) === 0) return one(['T[a]', 'T[b]', 'T[c]', '[a]', '2', '0', '1.5'])
  switch (below(7)) {
    case 0: return `COALESCE(${one(['T[a]', 'T[b]'])}, ${one(['0', '3', 'T[c]'])})`
    case 1: return `IF(${condition(deep - 1)}, ${number(deep - 1)}${one(['', ', BLANK()', `, ${number(0)}`])})`
    case 2: return `SWITCH(T[s], "x", ${number(0)}, "z", ${number(0)}${one(['', `, ${number(0)}`])})`
    case 3: return `-${one(['T[a]', 'T[b]'])}`
    default: return `(${number(deep - 1)} ${one(['+', '-', '*'])} ${number(deep - 1)})`
  }
}
function condition(deep: number): string {
  if (deep > 0 && below(2) === 0) {
    switch (below(5)) {
      case 0: return `NOT (${condition(deep - 1)})`
      case 1: return `IF(${condition(deep - 1)}, ${condition(deep - 1)}, ${condition(deep - 1)})`
      default: return `(${condition(deep - 1)} ${one(['&&', '||'])} ${condition(deep - 1)})`
    }
  }
  const op = one(['=', '<>', '<', '<=', '>', '>='])
  switch (below(14)) {
    case 0: return `${one(['', 'NOT '])}ISBLANK(T[${one(['a', 'b', 's', 'd', 'f'])}])`
    case 1: return `${one(['', 'NOT '])}T[s] IN {"x", ${one(['"z"', '"q", "xy"'])}}`
    case 2: return `${one(['', 'NOT '])}T[a] IN {1, 2${one(['', ', 0'])}}`
    case 3: return one(['T[f]', 'NOT T[g]', 'T[f] = TRUE()', 'T[f] <> TRUE()', 'T[f] = FALSE()', 'T[f] == FALSE()', 'T[f] = T[g]', 'T[f] = BLANK()'])
    case 4: return `T[s] ${one(['=', '<>', '=='])} ${one(['"x"', '"xy"', 'T[r]', '""'])}`
    case 5: return `T[d] ${op} ${dayText()}`
    case 6: return `${dayText()} ${op} T[d]`
    case 7: return `T[d] ${op} T[e]`
    case 8: return `YEAR(T[d]) ${op} ${one(['2025', '2026'])}`
    case 9: return `T[${one(['a', 's', 'd', 'b'])}] ${one(['=', '<>', '=='])} BLANK()`
    case 10: return `T[a] == ${one(['0', '1', 'T[b]'])}`
    case 11: return `IF(${condition(0)}, "x", ${one(['T[s]', '"z"'])}) ${one(['=', '<>'])} "x"`
    default: return `${one(['T[a]', 'T[b]', 'T[a] * T[b]'])} ${op} ${one(['0', '1', '-1', 'T[c]', 'T[b]', 'T[b] * T[c]', '2.5'])}`
  }
}
const table = (): string => one(['T', 'T', `FILTER(T, ${condition(2)})`])
function formula(): string {
  switch (below(9)) {
    case 0: return `COUNTROWS(FILTER(T, ${condition(3)}))`
    case 1: return `CALCULATE(SUM(T[a]), ${condition(2)})`
    case 2: return `CALCULATE(COUNTROWS(T), KEEPFILTERS(${condition(1)}), KEEPFILTERS(${condition(1)}))`
    case 3: return `AVERAGEX(${table()}, ${number(2)})`
    case 4: return `MAXX(${table()}, ${one(['T[a] * T[c]', `IF(${condition(1)}, T[a])`, '[b]'])})`
    case 5: return `DIVIDE(SUMX(${table()}, ${number(1)}), CALCULATE(SUM(T[b]), ${condition(1)}))`
    case 6: return `SUM(T[a]) - SUMX(${table()}, DIVIDE(${number(1)}, ${one(['T[b]', 'T[c]', 'T[a] * T[c]'])}))`
    default: return `SUMX(${table()}, ${number(3)})`
  }
}

const isNear = (ours: number | null, theirs: number | null): boolean => (ours === null || theirs === null ? ours === theirs || (theirs === null && ours === 0) || (ours === null && theirs === 0) : Math.abs(ours - theirs) < 1e-9 * Math.max(1, Math.abs(theirs)))

test('4,000 measures give after the translation what DAX gives for them', () => {
  const texts = Array.from({ length: 4_000 }, formula)
  const columns = Object.entries(KINDS).map(([name, kind]) => ({ name, dataType: TYPES[kind], sourceColumn: name }))
  const model = { compatibilityLevel: 1600, model: { tables: [{ name: 'T', columns, partitions: [{ source: { type: 'entity', entityName: 't', schemaName: 'public' } }], measures: texts.map((expression, at) => ({ name: `M ${at}`, expression })) }] } }
  const read = readModel([{ path: 'model.bim', text: JSON.stringify(model) }])
  if (!read.ok) throw new Error(read.message)
  const known = { source: 'shop', table: { schema: 'public', name: 't', kind: 'table' as const, columns: Object.entries(KINDS).map(([name, kind]) => ({ name, kind, type: kind, nullable: name !== 'c' })), primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' as const }, readable: true } }
  const drafts = draftFromModel({ model: read.model, ref: 'm', readAt: '2027-01-01', tables: [known] })
  const wrong: string[] = []
  for (const { find, said } of drafts.numbers) {
    const content = drafts.finds[find]!.content as unknown as { formula: string; where?: string }
    const [ours, theirs] = [worthOf(content, rows), outside(readDax(said), rows)]
    if (!isNear(ours, theirs)) wrong.push(`${said}\n  ${content.formula}${content.where ? ` where ${content.where}` : ''}\n  gives ${ours} and not ${theirs}`)
  }
  expect(wrong.slice(0, 5)).toEqual([])
  // and most of them can be said
  expect(drafts.numbers.length).toBeGreaterThan(3_200)
  // the rest never counts a row, tells "" from nothing, or is longer than a formula may be
  const reasons = new Set<string>(['changes_values', 'does_not_fit', 'empty_text', 'no_number', 'too_large'])
  expect(drafts.left.filter(({ kind, why }) => kind === 'number' && !reasons.has(why.code))).toEqual([])
}, 20_000)
