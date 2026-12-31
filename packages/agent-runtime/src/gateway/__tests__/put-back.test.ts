/** What a tool gets in the place of a sign, in the kind that it takes: whole numbers, and since GRD-7 days. */
import { expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { inputPutBack } from '../put-back.ts'

const DAY = { type: 'string', format: 'date' }
const schema = { type: 'object', required: [], properties: { on: DAY, days: { type: 'array', items: DAY }, note: { type: 'string' }, count: { type: 'integer' } } } as unknown as DataSchema
const back = (value: Json, ...paths: string[]): Json => inputPutBack(schema, { value, revealed: paths.map((path) => ({ path, kind: 'date' as const, count: 1 })) } as never)

test('a day of the text is one that the tool understands, and in a text it stays as it was written', () => {
  expect(back({ on: '3 May 2026', days: ['3. Mai 2026', '2026-05-10'], note: '3 May 2026' }, '/on', '/days/0', '/days/1', '/note')).toEqual({ on: '2026-05-03', days: ['2026-05-03', '2026-05-10'], note: '3 May 2026' })
})

test('what is no whole day, or can be two, stays: the check of the tool says so', () => {
  for (const words of ['May 2026', '3 May', '04/05/2026', 'on Monday', '']) expect(back({ on: words }, '/on')).toEqual({ on: words })
})

test('what no sign stood for is not touched, and a number is a number again', () => {
  expect(back({ on: '3 May 2026', count: '42', note: 'x' }, '/note')).toEqual({ on: '3 May 2026', count: '42', note: 'x' })
  expect(back({ on: '3 May 2026', count: '42' }, '/count')).toEqual({ on: '3 May 2026', count: 42 })
})
