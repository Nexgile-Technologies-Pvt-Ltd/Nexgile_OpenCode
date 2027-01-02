/** Each code has a package that has only this mistake. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import type { ExprCode } from '../../expr/index.ts'
import { pathText } from '../../schema/index.ts'
import { EXAMPLE_APPS, EXAMPLES, filesWith, SAFETY_EXAMPLES } from '../examples/index.ts'
import { NEVER_IN_A_CHECK } from '../expressions.ts'
import { checkPackage, CODES, EXPRESSION_CODES, FILE_CODES } from '../index.ts'
import { good } from './helpers.ts'

describe('a package with one mistake has one finding', () => {
  for (const example of EXAMPLES) {
    const { code, name, base, at } = example
    test(`${code}: ${name}`, () => {
      const { ok, findings, rest, errors, warnings } = checkPackage(filesWith(good(base), example, example.changes), { cedar, apps: EXAMPLE_APPS })
      expect(findings.map((finding) => ({ code: finding.code, file: finding.file }))).toEqual([{ code, file: at.file }])
      const [finding] = findings
      if (at.path !== undefined) expect(pathText(finding!.path)).toBe(at.path)
      const isError = finding!.severity === 'error'
      expect({ ok, rest, errors, warnings }).toEqual({ ok: !isError, rest: 0, errors: isError ? 1 : 0, warnings: isError ? 0 : 1 })

      // the sentences are for a person or a model that sees nothing else
      expect(finding!.message.length).toBeGreaterThan(15)
      expect(finding!.fix.length).toBeGreaterThan(20)
      expect(`${finding!.message} ${finding!.fix}`).not.toMatch(/\b(?:[Ii]nvalid|undefined|NaN)\b|\[object/)
      expect(finding!.fix.endsWith('.') || finding!.fix.endsWith(';')).toBe(true)
      if (code !== 'too_large' && !at.file.startsWith('templates/')) expect(finding!.line).toBeGreaterThan(0)
    })
  }
})

test('what the page shows as the repair leaves no finding', () => {
  const repaired = EXAMPLES.filter(({ repair }) => repair)
  expect(repaired.length).toBeGreaterThan(5)
  for (const example of repaired) {
    const files = filesWith(filesWith(good(example.base), example, example.changes), example, example.repair!)
    expect([example.code, checkPackage(files, { cedar, apps: EXAMPLE_APPS }).findings]).toEqual([example.code, []])
  }
})

test('every code has an example, and each safety code has five', () => {
  const inExpressions = {
    empty: 1, too_long: 1, too_deep: 1, unexpected: 1, unfinished: 1, bad_number: 1, bad_text: 1, bad_date: 1, bad_reference: 1, hidden_value: 1, other_notation: 1, mixed_and_or: 1, chained_comparison: 1, unknown_reference: 1, unknown_field: 1, unknown_function: 1,
    wrong_type: 1, wrong_arguments: 1, wrong_currency: 1, wrong_tax: 1, wrong_unit: 1, made_twice: 1, never_equal: 1, not_allowed: 1, bad_pattern: 1, may_be_missing: 1, may_be_too_long: 1, never_filled: 1, too_many_values: 1, odd_blank: 1, like_thousands: 1, value_too_large: 1, missing: 1, wrong_value: 1, division_by_zero: 1, endless_number: 1, too_large: 1, too_much_work: 1, bad_time_zone: 1,
  } satisfies Record<ExprCode, 1>
  const ofFiles = Object.keys(FILE_CODES)
  expect(Object.keys(EXPRESSION_CODES).sort()).toEqual(Object.keys(inExpressions).filter((code) => !NEVER_IN_A_CHECK.includes(code as ExprCode)).sort())
  const wanted = new Set([...Object.keys(CODES), ...ofFiles, ...Object.keys(inExpressions).filter((code) => !NEVER_IN_A_CHECK.includes(code as ExprCode))])
  expect([...new Set(EXAMPLES.map(({ code }) => code))].sort()).toEqual([...wanted].sort())

  const safety = Object.entries(CODES).flatMap(([code, { group }]) => (group === 'safety' ? [code] : []))
  expect(safety).toHaveLength(10)
  for (const code of safety) expect([code, SAFETY_EXAMPLES.filter((example) => example.code === code).length]).toEqual([code, 5])
  // the ten of the issue are errors, not warnings
  expect(Object.values(CODES).filter(({ group, severity }) => group === 'safety' && severity !== 'error')).toEqual([])
  const names = EXAMPLES.map(({ code, name }) => `${code} ${name}`)
  expect(new Set(names).size).toBe(names.length)
})
