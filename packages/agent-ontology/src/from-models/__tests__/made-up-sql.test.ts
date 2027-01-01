/**
 * Formulas made by chance, asked twice: SQLite works out the SQL as it stands, and the rules of the map work out its translation. SQLite is a database with
 * SQL's three answers (yes, no, nobody knows), so a place where the translation forgets an empty column shows.
 */
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { worthOf } from '../../../bench/models/worth.ts'
import type { ColumnKind } from '../../from-sql/describe.ts'
import { withWhere } from '../formula.ts'
import { Notes } from '../scope.ts'
import { Formula } from '../sql/formula.ts'
import { readSql } from '../sql/parse.ts'
import { write, yes } from '../tree.ts'
import { Untold } from '../why.ts'

const KINDS: Record<string, ColumnKind> = { a: 'decimal', b: 'decimal', c: 'decimal', s: 'text', r: 'text', f: 'boolean', g: 'boolean', d: 'date', e: 'date' }
const DAYS = ['2026-01-31', '2026-02-01', '2026-02-28', '2026-12-31', '2027-01-01']

/** Numbers by chance that are the same each time. */
class Chance {
  private at: number
  constructor(seed: number) { this.at = seed }
  below(most: number): number { this.at = (this.at * 48_271) % 2_147_483_647; return this.at % most }
  one<Of>(list: readonly Of[]): Of { return list[this.below(list.length)]! }
}

const next = new Chance(20_270_101)
const rows = Array.from({ length: 90 }, () => {
  const often = <Of>(value: Of): Of | null => (next.below(4) === 0 ? null : value)
  return { a: often(next.below(7) - 2), b: often(next.below(5)), c: 1 + next.below(4), s: often(next.one(['x', 'xy', 'z'])), r: often(next.one(['x', 'z'])), f: often(next.below(2) === 0), g: often(next.below(2) === 0), d: often(next.one(DAYS)), e: often(next.one(DAYS)) }
})
const database = new Database(':memory:')
database.run('pragma case_sensitive_like = on')
database.run('create table t (a real, b real, c real not null, s text, r text, f boolean, g boolean, d text, e text)')
for (const row of rows) database.query('insert into t values (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...Object.values(row))

function number(deep: number): string {
  if (deep === 0 || next.below(3) === 0) return next.one(['a', 'b', 'c', 'a', '2.0', '0.0', '1.5'])
  switch (next.below(6)) {
    case 0: return `coalesce(${next.one(['a', 'b'])}, ${next.one(['0', '3', 'c'])})`
    case 1: return `case when ${condition(deep - 1)} then ${number(deep - 1)} ${next.below(2) ? `when ${condition(deep - 1)} then ${number(0)} ` : ''}${next.below(2) ? `else ${number(0)} ` : ''}end`
    case 2: return `-${next.one(['a', 'b'])}`
    default: return `(${number(deep - 1)} ${next.one(['+', '-', '*'])} ${number(deep - 1)})`
  }
}
function condition(deep: number): string {
  if (deep > 0 && next.below(2) === 0) {
    switch (next.below(4)) {
      case 0: return `not (${condition(deep - 1)})`
      case 1: return `(${condition(deep - 1)}) is ${next.one(['', 'not '])}${next.one(['true', 'false'])}`
      default: return `(${condition(deep - 1)} ${next.one(['and', 'or'])} ${condition(deep - 1)})`
    }
  }
  const op = next.one(['=', '<>', '<', '<=', '>', '>='])
  switch (next.below(13)) {
    case 0: return `${next.one(['a', 'b', 's', 'd', 'f'])} is ${next.one(['', 'not '])}null`
    case 1: return `s ${next.one(['', 'not '])}in ('x', ${next.one(["'z'", 'null', "'q', 'xy'"])})`
    case 2: return `a ${next.one(['', 'not '])}in (1, 2${next.one(['', ', null'])})`
    case 3: return `a ${next.one(['', 'not '])}between ${next.one(['0', 'b'])} and ${next.one(['3', 'c'])}`
    case 4: return next.one(['f', 'g', 'not f', 'f = true', 'f <> true', 'coalesce(f, true)', 'coalesce(g, false)'])
    case 5: return `s ${next.one(['=', '<>'])} ${next.one(["'x'", 'r', "'xy'"])}`
    case 6: return `s ${next.one(['', 'not '])}like ${next.one(["'x%'", "'%y%'", "'xy'", "'%'"])}`
    case 7: return `d ${op} ${next.one(DAYS.map((day) => `'${day}'`))}`
    case 8: return `d ${op} e`
    case 9: return `case when ${condition(0)} then ${next.one(["'x'", 's'])} else ${next.one(["'z'", 'null'])} end ${next.one(['=', '<>'])} 'x'`
    case 10: return `coalesce(s, ${next.one(["'x'", "'q'"])}) ${next.one(['=', '<>'])} 'x'`
    case 11: return `${next.one(['s', 'a', 'd'])} is ${next.one(['', 'not '])}distinct from ${next.one(['null', 'r'])}`
    default: return `${number(0)} ${op} ${number(0)}`
  }
}
function formula(): string {
  const only = next.below(3) === 0 ? ` filter (where ${condition(1)})` : ''
  switch (next.below(8)) {
    case 0: return `count(*)${only}`
    case 1: return `count(${number(1)})${only}`
    case 2: return `count(distinct ${next.one(['s', 'a', `case when ${condition(1)} then s end`])})${only}`
    case 3: return `avg(${number(2)})${only}`
    case 4: return `${next.one(['min', 'max'])}(${next.one(['a', 'b', `case when ${condition(1)} then a end`, 'a * c'])})${only}`
    case 5: return `sum(${number(1)})${only} / nullif(sum(${number(1)}), 0)`
    default: return `sum(${number(2)})${only}`
  }
}

/** The map gives 0 for the sum of nothing where SQL has no value. */
const same = (ours: number | null, theirs: number | null, text: string): boolean => (ours === null || theirs === null ? ours === theirs || (theirs === null && ours === 0 && text.startsWith('sum')) : Math.abs(ours - theirs) < 1e-9 * Math.max(1, Math.abs(theirs)))

test('4,000 formulas give after the translation what the database gives for them', () => {
  const wrong: string[] = []
  const reasons = new Map<string, number>()
  let asked = 0
  for (let at = 0; at < 4_000; at++) {
    const text = formula()
    try {
      const names = { find: (name: readonly string[]) => ({ is: 'column' as const, column: { table: 't', field: name.at(-1)! } }) }
      const whole = new Formula('t', names, { kindOf: ({ field }) => KINDS[field], isKnown: () => true, canBeMissing: ({ field }) => field !== 'c', learn: () => undefined }, new Notes()).outside(readSql(text), yes(true))
      const made = withWhere(whole)
      const said = { formula: write(made.formula), ...(made.where ? { where: write(made.where) } : {}) }
      const { value: theirs } = database.query(`select ${text} as value from t`).get() as { value: number | null }
      const ours = worthOf(said, rows)
      asked++
      if (!same(ours, theirs, text)) wrong.push(`${text}\n  ${said.formula}${said.where ? ` where ${said.where}` : ''}\n  gives ${ours} and not ${theirs}`)
    } catch (error) {
      if (!(error instanceof Untold)) throw error
      reasons.set(error.why.code, (reasons.get(error.why.code) ?? 0) + 1)
    }
  }
  expect(wrong.slice(0, 5)).toEqual([])
  // and most of them can be said
  expect(asked).toBeGreaterThan(3_500)
  // `count(distinct case when … then s else …)` has two values to count
  expect([...reasons.keys()].sort()).toEqual(['changes_values'])
})
