import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FUNCTION_NAMES, checkExpression, functionOf } from '../index.ts'
import type { ExprTypes } from '../index.ts'

const page = readFileSync(join(import.meta.dir, '../../../../../docs/agents/expressions.md'), 'utf8')

const types: ExprTypes = {
  input: {
    kind: 'object',
    fields: { lines: { type: { kind: 'list', of: { kind: 'object', fields: { customerId: { type: { kind: 'text' } }, amount: { type: { kind: 'money', currency: 'EUR' } } } } } }, amount: { type: { kind: 'text' } }, country: { type: { kind: 'text' } }, invoiceDate: { type: { kind: 'date' } }, limit: { type: { kind: 'decimal' }, optional: true } },
  },
}

test('docs/agents/expressions.md describes every function in the words of the code', () => {
  for (const name of FUNCTION_NAMES) {
    const { usage, help } = functionOf(name)!
    expect(page).toContain(`| \`${usage}\` | ${help} |`)
  }
})

test('every example of the page is right and warns about nothing', () => {
  const examples = [...page.matchAll(/```expr\n([\s\S]*?)\n```/g)].map((match) => match[1]!)
  expect(examples.length).toBeGreaterThan(3)
  for (const example of examples) {
    const { type, errors, warnings } = checkExpression(example, types)
    expect({ example, type, errors, warnings }).toEqual({ example, type: { kind: 'boolean' }, errors: [], warnings: [] })
  }
})
