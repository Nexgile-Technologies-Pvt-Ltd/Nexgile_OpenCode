import { expect, test } from 'bun:test'
import { fillFromInput } from '../index.ts'
import type { Json } from '../index.ts'

const input: Json = { id: 'INV-1', count: 3, amount: '10.50', open: false, lines: [{ sku: 'a' }], none: null, inner: { deep: 'x ${input.id}' } }

test('a call is filled with the input at every depth, and a lone reference keeps its form', () => {
  expect(fillFromInput({ a: '${input.id}', b: ['${input.count}', 'no ${input.count} of ${input.amount}', { c: '${input.lines}' }], d: 5, e: null, f: '${input.open}' }, input)).toEqual({
    ok: true,
    value: { a: 'INV-1', b: [3, 'no 3 of 10.50', { c: [{ sku: 'a' }] }], d: 5, e: null, f: false },
  })
  expect(fillFromInput('${input}', input)).toEqual({ ok: true, value: input })
})

test('what stands in a value is only written, never read as a reference again', () => {
  expect(fillFromInput(['${input.inner.deep}', '<${input.inner.deep}>'], input)).toEqual({ ok: true, value: ['x ${input.id}', '<x ${input.id}>'] })
})

test('a missing value: a field is left out, everything else stops', () => {
  expect(fillFromInput({ a: '${input.nothing}', b: 1, c: '${input.none}' }, input)).toEqual({ ok: true, value: { b: 1 } })
  expect(fillFromInput('${input.nothing}', input)).toMatchObject({ ok: false, code: 'missing', message: '${input.nothing} is missing.' })
  expect(fillFromInput({ a: ['${input.none}'] }, input)).toMatchObject({ ok: false, code: 'missing', path: ['a', 0] })
  expect(fillFromInput({ a: { b: 'no ${input.nothing}' } }, input)).toMatchObject({ ok: false, code: 'missing', path: ['a', 'b'] })
  expect(fillFromInput({ a: 'all ${input.lines}' }, input)).toMatchObject({ ok: false, code: 'wrong_value', path: ['a'] })
  // names that every object of JavaScript has are not there
  expect(fillFromInput('${input.constructor}', input)).toMatchObject({ ok: false, code: 'missing' })
  for (const field of ['lines.length', 'id.length', 'count.toFixed', 'none.x', 'open.x']) expect(fillFromInput(`\${input.${field}}`, input)).toMatchObject({ ok: false, code: 'missing' })
  expect(JSON.stringify(fillFromInput({ a: 'no ${input.lines}' }, { lines: ['secret'] }))).not.toContain('secret')
})

test('nothing else than the input can be named', () => {
  for (const text of ['${run.id}', 'a ${steps.x.output}', '${input.a + 1}', '${input.a', '${}', '${item}']) expect(() => fillFromInput(text, input)).toThrow(TypeError)
})
