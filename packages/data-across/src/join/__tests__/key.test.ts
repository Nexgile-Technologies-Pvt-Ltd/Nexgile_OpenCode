/** A key rule of the map gives the same key in the closed process, with columns as it makes them, as where the map is checked. `key-sql.test.ts` tries the SQL alone with more keys. */
import { afterAll, describe, expect, test } from 'bun:test'
import type { KeyReading, KeyRule } from '@nexgile/agent-spec/schema'
import { BLANKS, commonKeyMaker, OTHER_DIGITS, SIGNS, SMALL_LETTERS, UNSEEN } from '@nexgile/agent-spec/key-rules'
import { closedProcess, type ColumnType } from '../index.ts'
import { commonKeySql } from '@nexgile/agent-ontology/questions'

const closed = closedProcess({ ready: 0 })
afterAll(() => closed.rest())

interface Asked {
  rule: KeyReading
  numbers?: string[]
}
/** What the closed process makes of the rows with each of the rules. */
async function made(fields: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | null>>, asked: readonly Asked[], type: ColumnType): Promise<Array<Array<string | null>>> {
  const columns = fields.map((field) => ({ name: field, type: asked[0]!.numbers?.includes(field) ? 'number' as const : type }))
  const answer = await closed.ask({
    tables: [{ name: 't', columns: [{ name: 'line', type: 'bigint' }, ...columns], rows: [rows.map((row, at) => [String(at), ...row])] }],
    statements: asked.map(({ rule, numbers = [] }) => {
      const values: string[] = []
      const key = commonKeySql('duckdb', fields.map((field) => ({ field, name: field, sort: numbers.includes(field) ? { kind: 'decimal' as const, type: 'number' } : { kind: 'text' as const, type } })), rule, (value) => `$${values.push(value)}`)
      return { sql: `select ${key} from t order by line`, values, limit: rows.length }
    }),
  })
  if (!answer.ok) throw new Error(JSON.stringify(answer))
  return answer.answers.map((one) => one.rows.map(([key]) => key!))
}
/** How many keys are others than those of `key-rules`. The first ones are shown. */
async function different(fields: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | null>>, asked: readonly Asked[], type: ColumnType = 'varchar'): Promise<unknown[]> {
  const keys = await made(fields, rows, asked, type)
  return asked.flatMap(({ rule, numbers }, at) => {
    const wanted = commonKeyMaker(fields, rule, new Set(numbers))
    return rows.flatMap((row, line) => (keys[at]![line] === wanted(row) ? [] : [{ rule, row, here: keys[at]![line], there: wanted(row) }]))
  }).slice(0, 5)
}

/** The same ones each time. */
function chance(seed: number): (most: number) => number {
  let state = seed
  return (most) => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return Math.floor((state / 2 ** 31) * most)
  }
}
const PIECES = ['C-', 'c-', '0', '00', '4711', '47 11', '-', '/', '.', '.0', ' ', '\t', '\u00a0', '\u200b', '\u0000', 'ß', 'é', 'É', 'ÿ', 'İ', 'ı', '٤٧', '４７', '北', '👩‍👩‍👧', "'", '"', '\\', '$1', '%', '_', '*', '[', ';', 'DE', 'x', 'X', '\n']
const keysOf = (next: (most: number) => number, many: number): string[] => Array.from({ length: many }, () => Array.from({ length: next(7) }, () => PIECES[next(PIECES.length)]!).join(''))
function ruleOf(next: (most: number) => number): KeyRule {
  const may = <T>(list: readonly T[]): T | undefined => (next(3) === 0 ? list[next(list.length)] : undefined)
  return {
    capitals: may([true as const]),
    strip: may(['C-', 'c-', 'DE', '0', "'", '\\', '👩‍👩‍👧', '$1']),
    strip_end: may(['.0', '0', '-', '北', '"', '%']),
    after: may(['-', '/', '.', '_']),
    before: may(['-', '/', '*', '[']),
    only: may(['digits', 'letters_and_digits'] as const),
    zeros: may(['none', 2, 10, 18] as const),
    values: may([[{ from: '4711', to: '北' }, { from: '0', to: "no'ne" }, { from: 'DE', to: 'never' }, { from: 'X', to: '' }]]),
  }
}

describe('a key rule in the closed process', () => {
  test('300 rules by chance and 500 keys by chance: the same key for each, or none in both places', async () => {
    const next = chance(2_457)
    const rows = [...keysOf(next, 498), '', null].map((key) => [key])
    const rules = Array.from({ length: 300 }, (): Asked => ({ rule: ruleOf(next) }))
    for (let at = 0; at < rules.length; at += 50) expect(await different(['a'], rows, rules.slice(at, at + 50))).toEqual([])
  }, 60_000)

  test('every sign that a rule changes, alone and between two others', async () => {
    const signs = [...new Set(UNSEEN + BLANKS + OTHER_DIGITS + SMALL_LETTERS + SIGNS)]
    const rows = signs.flatMap((sign) => [[sign], [`a${sign}7`], [`${sign}7${sign}`]])
    const rules: KeyRule[] = [{}, { capitals: true }, { only: 'digits' }, { only: 'letters_and_digits' }, { capitals: true, only: 'letters_and_digits', zeros: 10 }]
    expect(await different(['a'], rows, rules.map((rule) => ({ rule })))).toEqual([])
  })

  test('numbers: no zeros behind the point, and none in front', async () => {
    const rows = ['4711', '4711.00', '-0.50', '0', '-0', '0.000', '12345678901234567890123456789012', null, '100', '0.10', '-4711'].map((one) => [one])
    const rules: KeyRule[] = [{}, { zeros: 10 }, { only: 'digits' }, { before: '.' }]
    expect(await different(['a'], rows, rules.map((rule) => ({ rule, numbers: ['a'] })))).toEqual([])
  })

  test('a key of several fields, each with a rule of its own, and one of them without a value', async () => {
    const next = chance(7)
    const rows = keysOf(next, 200).map((key, at) => [key, at % 9 === 0 ? null : `0${at}`])
    const asked: Asked[] = ['-', '', "'; select 1; --"].flatMap((join) => [{ rule: { join, zeros: 'none' as const } }, { rule: { ...ruleOf(next), join, by_field: { b: { zeros: 5 } } } }])
    expect(await different(['a', 'b'], rows, asked)).toEqual([])
  })

  test('where capitals do not count, the rule still sees each letter as it is', async () => {
    const rows = ['c-4711', 'C-4711', 'x', 'X', 'ab c-1'].map((one) => [one])
    const rules: KeyRule[] = [{ strip: 'C-' }, { after: 'C' }, { values: [{ from: 'x', to: 'one' }] }, { strip_end: 'X' }]
    expect(await different(['a'], rows, rules.map((rule) => ({ rule })), 'varchar collate nocase')).toEqual([])
  })

  test('a text that is too long is no key, and its length counts letters as where the map is checked', async () => {
    const rows = [199, 200, 201, 5_000].flatMap((many) => ['7', '0', 'é', '👩'].flatMap((sign) => [[sign.repeat(many)], [` ${sign.repeat(many)}  `], [`C-${sign.repeat(many)}`], [`${sign.repeat(many)}\u200b`]]))
    const rules: KeyRule[] = [{}, { capitals: true }, { strip: 'C-' }, { zeros: 'none' }, { zeros: 10 }, { only: 'digits' }]
    expect(await different(['a'], rows, rules.map((rule) => ({ rule })))).toEqual([])
  })

  test('no text of a rule stands in the SQL', () => {
    const columns = [{ field: 'a', name: 'a', sort: { kind: 'text' as const, type: 'varchar' } }, { field: 'b', name: 'b', sort: { kind: 'decimal' as const, type: 'number' } }]
    const rule: KeyReading = { strip: 'PLANTED', strip_end: 'PLANTED', after: '§', before: '§', values: [{ from: 'PLANTED', to: 'PLANTED' }], join: 'PLANTED', by_field: { b: { strip: 'PLANTED' } } }
    expect(commonKeySql('duckdb', columns, rule, () => '$1')).not.toMatch(/PLANTED|§/)
  })
})
