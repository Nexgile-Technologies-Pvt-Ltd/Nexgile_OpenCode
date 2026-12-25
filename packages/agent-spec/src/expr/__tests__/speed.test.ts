import { describe, expect, test } from 'bun:test'
import { MAX_EXPRESSION_LENGTH, checkExpression, evaluate } from '../index.ts'
import type { ExprTypes, ExprValues } from '../index.ts'

const names = Array.from({ length: 200 }, (_, i) => `field-${i}`)
const types: ExprTypes = {
  input: {
    kind: 'object',
    fields: {
      ...Object.fromEntries(names.map((name) => [name, { type: { kind: 'decimal' as const }, optional: true }])),
      t: { type: { kind: 'text' } },
      l: { type: { kind: 'list', of: { kind: 'text' } } },
    },
  },
}
const values: ExprValues = {
  input: { ...Object.fromEntries(names.map((name, i) => [name, `${i}123456789012345.123456`])), t: `${'ab '.repeat(300)}é`, l: Array.from({ length: 1_000 }, (_, i) => `é ${i}`) },
  run: { id: 'r', caseId: 'c', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' },
}

/** As many parts as fit into the longest expression. */
function filled(part: (i: number) => string, between: string, around: (inside: string) => string = (inside) => inside): string {
  let inside = part(0)
  for (let i = 1; around(`${inside}${between}${part(i)}`).length <= MAX_EXPRESSION_LENGTH; i++) inside += between + part(i)
  return around(inside)
}

const SHAPES: Record<string, string> = {
  'a long sum': filled(() => '1', '+'),
  'a long product': filled((i) => `${(i % 8) + 2}.5`, '*', (inside) => `${inside} > 0`),
  'fractions of odd numbers': filled((i) => `1/${2 * i + 3}`, '+', (inside) => `${inside} > 1`),
  'the same fraction': filled(() => '1/3', '+', (inside) => `${inside} > 1`),
  'many fields that may be missing': filled((i) => `is_missing(\${input.field-${i % 200}})`, ' or ', (inside) => `not (${inside})`),
  'many fields': filled((i) => `\${input.field-${i % 200}}>0`, ' and '),
  'wrong names': filled((i) => `\${input.feild-${i}}>0`, ' and '),
  'wrong functions': filled(() => 'fo(1)', '+'),
  'one_of with many values': filled((i) => `"${i}"`, ',', (inside) => `one_of(\${input.t},${inside})`),
  'searches in a text': filled((i) => `contains(\${input.t},"${i}")`, ' or '),
  'searches in a list': filled((i) => `contains(\${input.l},"${i}")`, ' or '),
  'many patterns': filled((i) => `matches(\${input.t},"(a|b)*${i}$")`, ' or '),
  'a pattern that needs much': `matches(\${input.t}, "[ab ]*a[ab ]{150}c")`,
  'days in a time zone': filled(() => 'days_between(${run.startedAt},today())', '+'),
  'nested brackets': filled(() => `${'('.repeat(49)}1${')'.repeat(49)}`, '+'),
  'nested calls': filled((i) => `${'lower('.repeat(49)}\${input.t}${')'.repeat(49)} == "${i}"`, ' or '),
  'signs that are wrong': filled(() => '(', ''),
  'one long text': `"${'é'.repeat(MAX_EXPRESSION_LENGTH - 2)}"`,
}

/** The fastest of several runs: what the work needs, without what else the machine does. */
function fastest(work: () => void): number {
  let best = Infinity
  for (let i = 0; i < 8; i++) {
    const start = performance.now()
    work()
    best = Math.min(best, performance.now() - start)
  }
  return best
}

describe('an expression of up to 2,000 characters is checked in under 20 and evaluated in under 5 milliseconds', () => {
  test.each(Object.entries(SHAPES))('%s', (name, text) => {
    expect(text.length).toBeLessThanOrEqual(MAX_EXPRESSION_LENGTH)
    const { expression } = checkExpression(text, types)
    const check = fastest(() => checkExpression(text, types))
    const evaluation = expression ? fastest(() => evaluate(expression, values)) : 0
    if (process.env.SHOW_SPEED) console.log(`${name}: ${check.toFixed(2)} ms to check, ${evaluation.toFixed(2)} ms to evaluate`)
    expect(check).toBeLessThan(20)
    expect(evaluation).toBeLessThan(5)
  })
})
