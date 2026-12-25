/** `may_be_too_long`: a step hands on a longer text or list than the next one takes. */
import { describe, expect, test } from 'bun:test'
import { checkValue, typeOfData, whyTooLong } from '../../expr/index.ts'
import type { DataSchema, ObjectData } from '../../schema/data.ts'
import { swap, write, type Change } from '../examples/index.ts'
import { found, good, text } from './helpers.ts'

const REFUND = 'workflows/refund.yaml'
const READER = 'agents/letter-reader.yaml'
const said = (...changes: [Change, ...Change[]]) => found('refund', ...changes).map(({ code, severity, file, line, path, message, fix }) => ({ code, severity, file, line, path: path.join('.'), message, fix }))
const letter = (file: string, how: string) => swap(file, 'letter: { type: string, maxLength: 20000 }', `letter: { ${how} }`)

describe('a text', () => {
  test('is said at the place that hands it on, with both numbers and what to write', () => {
    expect(said(letter(READER, 'type: string, maxLength: 5000'))).toEqual([{
      code: 'may_be_too_long', severity: 'warning', file: REFUND, line: 27, path: 'steps.0.with.letter',
      message: 'This text can have 20000 characters, and only 5000 are taken here. A longer one stops the run. Write "maxLength: 5000" in the schema where it comes from, or a larger number in the schema that takes it.',
      fix: `At "steps[0].with.letter" in ${REFUND}: write "maxLength: 5000" in the schema where it comes from, or a larger number in the schema that takes it.`,
    }])
  })

  test('nothing is said of the same length, of a larger one, and when one of the two says none', () => {
    for (const how of ['type: string, maxLength: 20000', 'type: string, maxLength: 20001', 'type: string']) expect([how, said(letter(READER, how))]).toEqual([how, []])
    expect(said(letter(REFUND, 'type: string'))).toEqual([])
    expect(said(letter(REFUND, 'type: string, maxLength: 200'))).toEqual([])
  })

  test('that is written into a longer text says nothing, because nobody knows how long that is', () => {
    expect(said(letter(READER, 'type: string, maxLength: 5000'), swap(REFUND, 'letter: ${input.letter}', 'letter: "A letter: ${input.letter}"'))).toEqual([])
  })
})

describe('lists and groups', () => {
  const TEXTS = (maxItems: number, maxLength: number): DataSchema => ({ type: 'array', maxItems, items: { type: 'object', properties: { words: { type: 'string', maxLength }, kind: { type: 'string', enum: ['a', 'b'] }, count: { type: 'integer' } } } })
  const from: ObjectData = { type: 'object', properties: { lines: TEXTS(50, 100), one: { type: 'object', properties: { words: { type: 'string', maxLength: 100 } } } }, required: ['lines', 'one'] }
  const warns = (into: ObjectData, value: Record<string, string>) => checkValue(value, { input: typeOfData(from) }, into).warnings.map(({ code, path, message }) => [code, path.join('.'), message.split(' A longer')[0]])
  const into = (lines: DataSchema): ObjectData => ({ type: 'object', properties: { lines } })

  test('a list with more items, and items with longer texts', () => {
    expect(warns(into(TEXTS(50, 100)), { lines: '${input.lines}' })).toEqual([])
    expect(warns(into(TEXTS(49, 100)), { lines: '${input.lines}' })).toEqual([['may_be_too_long', 'lines', 'This list can have 50 items, and only 49 are taken here.']])
    expect(warns(into(TEXTS(50, 99)), { lines: '${input.lines}' })).toEqual([['may_be_too_long', 'lines', 'In its items: in its field "words": this text can have 100 characters, and only 99 are taken here.']])
  })

  test('a field of a group, by its name and with the whole group', () => {
    const words: DataSchema = { type: 'string', maxLength: 10 }
    expect(warns({ type: 'object', properties: { words } }, { words: '${input.one.words}' })).toEqual([['may_be_too_long', 'words', 'This text can have 100 characters, and only 10 are taken here.']])
    expect(warns({ type: 'object', properties: { one: { type: 'object', properties: { words } } } }, { one: '${input.one}' })).toEqual([['may_be_too_long', 'one', 'In its field "words": this text can have 100 characters, and only 10 are taken here.']])
  })

  test('a value that does not fit at all is only an error', () => {
    const { errors, warnings } = checkValue({ lines: '${input.one}' }, { input: typeOfData(from) }, into(TEXTS(1, 1)))
    expect([errors.map(({ code }) => code), warnings]).toEqual([['wrong_type'], []])
  })

  test('what has no length', () => {
    for (const schema of [{ type: 'string', enum: ['a'] }, { type: 'string', format: 'decimal' }, { type: 'string', format: 'date' }, { type: 'integer', maximum: 5 }, { type: 'boolean' }] as DataSchema[]) expect(whyTooLong(typeOfData(schema), { type: 'string', maxLength: 1 })).toBeNull()
  })
})

test('a list that "each" goes through: "max" counts', () => {
  const each = (max: number) => write(REFUND, `id: refund
title: Refund some letters
time_zone: Europe/Berlin
case: { key: "\${input.day}" }
triggers: []
input:
  type: object
  properties:
    day: { type: string, minLength: 1, maxLength: 40 }
    letters: { type: array, maxItems: 100, items: { type: string, maxLength: 20000 } }
  required: [day, letters]
steps:
  - id: all
    title: Read each letter
    kind: each
    items: "\${input.letters}"
    max: ${max}
    at_once: 2
    steps:
      - { id: read-letter, title: Read the letter, kind: agent, agent: letter-reader, with: { invoiceId: a, letter: "\${item}" }, retry: { attempts: 2, wait: 10s, errors: any_error } }
deadline: 1d
`)
  const lengths = (...changes: [Change, ...Change[]]) => said(...changes).filter(({ code }) => code === 'may_be_too_long').map(({ line, path, message }) => [line, path, message.split(' A longer')[0]])
  expect(text(good('refund').get(READER))).toContain('letter: { type: string, maxLength: 20000 }')
  expect(lengths(each(100))).toEqual([])
  expect(lengths(each(99))).toEqual([[16, 'steps.0.items', 'This list can have 100 items, and "max" is 99.']])
  // the length of an item is known inside
  expect(lengths(each(100), letter(READER, 'type: string, maxLength: 5000'))).toEqual([[20, 'steps.0.steps.0.with.letter', 'This text can have 20000 characters, and only 5000 are taken here.']])
})
