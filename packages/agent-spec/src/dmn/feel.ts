/**
 * The part of FEEL, the language of DMN, that says the same as a cell of our tables: values, ranges, lists of them, and `not(...)`. All else
 * is `null`: whoever reads a table then asks a person, because a condition that is read nearly right decides wrongly without a word.
 */
import type { DataSchema } from '../schema/data.ts'
import { checkData } from '../schema/data-check.ts'
import type { Cell, Range } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import { lineOf } from '../tables/axes.ts'
import { exceptedIn, readCondition, readResult, writeCondition, writeResult } from '../tables/cell-text.ts'
import { quoted } from '../make-tests/expect.ts'

export type FeelKind = 'text' | 'number' | 'yesNo' | 'day' | 'moment' | 'nothing'
export interface FeelValue { kind: FeelKind; value: string }

const ESCAPES: Readonly<Record<string, string>> = { '"': '"', "'": "'", '\\': '\\', n: '\n', r: '\r', t: '\t' }
const TEXT = /^"((?:[^"\\]|\\(?:["'\\nrt]|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{6}))*)"$/s
const NUMBER = /^-?\s?(?:\d+(?:\.\d+)?|\.\d+)$/
const DAY = /^-?\d{4,9}-\d{2}-\d{2}$/

const textIn = (inside: string): string => inside.replaceAll(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{6})|(.))/gs, (_, short?: string, long?: string, one?: string) => {
  const code = short ?? long
  return code === undefined ? ESCAPES[one!]! : Number.parseInt(code, 16) > 0x10ffff ? '\ufffd' : String.fromCodePoint(Number.parseInt(code, 16))
})

/** One value that is written out. Null for a name, a calculation and everything else. */
export function readLiteral(source: string): FeelValue | null {
  const text = source.trim()
  const inside = TEXT.exec(text)?.[1]
  if (inside !== undefined) return { kind: 'text', value: textIn(inside) }
  if (NUMBER.test(text)) return { kind: 'number', value: text.replace(/^-\s/, '-').replace(/^(-?)\./, '$10.').replace(/^(-?)0+(?=\d)/, '$1') }
  if (text === 'true' || text === 'false') return { kind: 'yesNo', value: text }
  if (text === 'null') return { kind: 'nothing', value: text }
  const made = /^(?:date|date and time)\s*\(\s*("(?:[^"\\])*")\s*\)$/.exec(text)?.[1] ?? /^@\s*("(?:[^"\\])*")$/.exec(text)?.[1]
  if (made === undefined) return null
  const when = made.slice(1, -1).trim()
  if (/^date\s*\(/.test(text)) return DAY.test(when) ? { kind: 'day', value: when } : null
  if (/^date and time/.test(text)) return DAY.test(when) ? null : /^-?\d{4,9}-\d{2}-\d{2}T/.test(when) ? { kind: 'moment', value: when } : null
  return DAY.test(when) ? { kind: 'day', value: when } : /^-?\d{4,9}-\d{2}-\d{2}T/.test(when) ? { kind: 'moment', value: when } : null
}

export type FeelTest = { is: FeelValue } | { from?: FeelValue; isFrom?: boolean; to?: FeelValue; isTo?: boolean }
export type FeelTests = { any: true } | { any?: false; isNot: boolean; tests: FeelTest[] }

/** Cuts at the commas that stand in no text and in no bracket. Null when a bracket or a text has no end. */
function parts(text: string): string[] | null {
  const all = ['']
  let depth = 0
  for (let at = 0; at < text.length; at++) {
    const sign = text[at]!
    if (sign === '"') {
      const end = /"(?:[^"\\]|\\.)*"/sy
      end.lastIndex = at
      const found = end.exec(text)?.[0]
      if (found === undefined) return null
      all[all.length - 1] += found
      at += found.length - 1
      continue
    }
    // a range opens and closes with a bracket of any kind, so only those of a function have a depth that can be counted
    if (sign === '(' && /[a-z]\s*$/i.test(all.at(-1)!)) depth++
    else if (sign === ')' && depth > 0) depth--
    if (sign === ',' && depth === 0) all.push('')
    else all[all.length - 1] += sign
  }
  return all.map((one) => one.trim())
}

const RANGE = /^([[\](])\s*(?!\s)(.*?\S)\s*\.\.\s*(?!\s)(.*\S)\s*([\])[])$/s
const COMPARED = /^(<=|>=|<|>|=)\s*(.+)$/s

function readTest(text: string): FeelTest | null {
  const range = RANGE.exec(text)
  if (range) {
    const [from, to] = [readLiteral(range[2]!), readLiteral(range[3]!)]
    return from && to && from.kind === to.kind && from.kind !== 'text' && from.kind !== 'yesNo' ? { from, isFrom: range[1] === '[', to, isTo: range[4] === ']' } : null
  }
  const compared = COMPARED.exec(text)
  const value = readLiteral(compared?.[2] ?? text)
  if (!value) return null
  if (!compared || compared[1] === '=') return { is: value }
  if (value.kind === 'text' || value.kind === 'yesNo' || value.kind === 'nothing') return null
  return compared[1]!.startsWith('>') ? { from: value, isFrom: compared[1] === '>=' } : { to: value, isTo: compared[1] === '<=' }
}

export function readTests(source: string): FeelTests | null {
  const text = source.trim()
  if (text === '' || text === '-') return { any: true }
  const inside = /^not\s*\((.*)\)$/s.exec(text)?.[1]
  const all = parts(inside ?? text)
  if (!all || all.some((one) => one === '')) return null
  const tests = all.map(readTest)
  return tests.every((one) => one !== null) ? { isNot: inside !== undefined, tests } : null
}

// --- Into a cell ------------------------------------------------------------------------------------------------------------------------

/** The value in a field of this kind. `undefined`: it has no such value. */
export function valueIn({ kind, value }: FeelValue, schema: DataSchema): Json | undefined {
  const fits = (one: Json): Json | undefined => (checkData(schema, one).length === 0 ? one : undefined)
  if (schema.type === 'boolean') return kind === 'yesNo' ? value === 'true' : undefined
  if (schema.type === 'integer') return kind === 'number' && /^-?\d+(?:\.0+)?$/.test(value) ? fits(Number(value)) : undefined
  if (schema.type !== 'string') return undefined
  if (schema.format === 'decimal') return kind === 'number' ? fits(value) : undefined
  if (schema.format === 'date') return kind === 'day' ? fits(value) : undefined
  if (schema.format === 'date-time') return kind === 'moment' ? fits(value) : undefined
  return kind === 'text' ? fits(value) : undefined
}

/** An end may lie outside of what the field allows. */
const withoutEnds = (schema: DataSchema): DataSchema => {
  const { minimum: _minimum, maximum: _maximum, enum: _enum, ...rest } = schema as { minimum?: unknown; maximum?: unknown; enum?: unknown }
  return rest as DataSchema
}

/** The text of a cell that means the same as these tests. Null when there is none, and a person has to look at it. */
export function cellOf(source: string, name: string, schema: DataSchema): string | null {
  const read = readTests(source)
  if (!read) return null
  if (read.any) return 'any'
  const reference = `\${input.${name}}`
  const { isNot, tests } = read
  const values = tests.map((test) => ('is' in test ? valueIn(test.is, schema) : undefined))
  const isEach = values.every((value) => value !== undefined)
  let cell: Cell
  if (isEach && !isNot) cell = (values.length === 1 ? values[0] : [...new Set(values)]) as Cell
  else {
    const written = (value: Json): string | null => (typeof value === 'string' && lineOf(schema) === null ? quoted(value) : String(value))
    const said: string[] = []
    for (const [index, test] of tests.entries()) {
      if ('is' in test) {
        const value = values[index]
        const text = value === undefined ? null : written(value)
        if (text === null) return null
        said.push(text)
        continue
      }
      const ends = ([['from', test.isFrom ? 'at_least' : 'more', test.isFrom ? '>=' : '>'], ['to', test.isTo ? 'at_most' : 'less', test.isTo ? '<=' : '<']] as const).flatMap(([end, key, sign]) => {
        const value = test[end]
        return value === undefined ? [] : [{ key, sign, value: valueIn(value, withoutEnds(schema)) }]
      })
      if (ends.some(({ value }) => value === undefined)) return null
      if (tests.length === 1 && !isNot) return checked(name, Object.fromEntries(ends.map(({ key, value }) => [key, value])) as Range, schema)
      said.push(`(${ends.map(({ sign, value }) => `${reference} ${sign} ${String(value)}`).join(' and ')})`)
    }
    if (isEach) cell = { expr: said.length === 1 ? `${reference} != ${said[0]}` : `not one_of(${[reference, ...said].join(', ')})` }
    else {
      const any = said.map((one, index) => ('is' in tests[index]! ? `${reference} == ${one}` : one)).join(' or ')
      cell = { expr: isNot ? `not (${any})` : any }
    }
  }
  return checked(name, cell, schema)
}

/** The same value: `1.234` is written as `1.2340` in a cell, so that nobody reads a thousand in it. */
const plainly = (value: unknown, schema: DataSchema): string =>
  JSON.stringify(value, (_, one: unknown) => (typeof one === 'string' && schema.type === 'string' && schema.format === 'decimal' && NUMBER.test(one) ? one.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : one))

/** The text of the cell, if whoever reads it gets this same cell again. */
function checked(name: string, cell: Cell, schema: DataSchema): string | null {
  const text = writeCondition(name, cell, schema)
  const again = readCondition(name, text, schema)
  return again.ok && plainly(again.cell, schema) === plainly(cell, schema) ? text : null
}

/** The text of a result. `undefined`: the row gives none. */
export function resultOf(source: string, schema: DataSchema): string | null | undefined {
  if (source.trim() === '') return undefined
  const read = readLiteral(source)
  if (!read) return null
  if (read.kind === 'nothing') return schema.nullable ? 'null' : undefined
  const value = valueIn(read, schema)
  // a text with ${…} would take values of the case, which the file does not say
  if (value === undefined || (typeof value === 'string' && value.includes('${'))) return null
  const text = writeResult(value, schema)
  const again = readResult(text, schema)
  return again.ok && plainly(again.value, schema) === plainly(value, schema) ? text : null
}

// --- Out of a cell ----------------------------------------------------------------------------------------------------------------------

export const feelText = (text: string): string => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t')}"`

/** Null: FEEL has no plain word for it. */
export function feelValue(value: Json, schema: DataSchema): string | null {
  if (value === null) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value !== 'string' || schema.type !== 'string') return null
  if (schema.format === 'decimal') return NUMBER.test(value) ? value : null
  if (schema.format === 'date') return `date("${value}")`
  if (schema.format === 'date-time') return `date and time("${value}")`
  return feelText(value)
}

/** The tests that mean the same as a cell. Null for a formula. `isRequired`: the field always has a value. */
export function testsOf(name: string, cell: Cell | undefined, schema: DataSchema, isRequired = false): string | null {
  if (cell === undefined) return '-'
  const each = (values: readonly Json[]): string | null => {
    const all = values.map((value) => feelValue(value, schema))
    return all.includes(null) ? null : all.join(', ')
  }
  if (typeof cell !== 'object') return each([cell])
  if (Array.isArray(cell)) return each(cell)
  if ('expr' in cell) {
    const values = exceptedIn(name, cell.expr, schema)
    // some programs calculate `not(true)` and look for a field with "false" in the test "false": they find none
    if (values?.length === 1 && typeof values[0] === 'boolean' && isRequired && !schema.nullable) return String(!values[0])
    const all = values && each(values)
    return all === null ? null : `not(${all})`
  }
  const [low, high] = [cell.at_least ?? cell.more, cell.at_most ?? cell.less].map((end) => (end === undefined ? undefined : feelValue(end, schema)))
  if (low === null || high === null) return null
  if (low !== undefined && high !== undefined) return `${cell.at_least === undefined ? '(' : '['}${low}..${high}${cell.at_most === undefined ? ')' : ']'}`
  return low === undefined ? `${cell.at_most === undefined ? '<' : '<='} ${high}` : `${cell.at_least === undefined ? '>' : '>='} ${low}`
}
