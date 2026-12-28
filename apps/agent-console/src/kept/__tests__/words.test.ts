import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { inputOf } from '../../starts/input.ts'
import { draftOf, formOf } from '../draft.ts'
import { fieldsIn, inOneLine, keptName, workflowName } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')
const line = (value: unknown, texts = en, schema: DataSchema | null = null) => inOneLine(texts, { value, entries: null }, fieldsIn(schema))
const ADDRESS = {
  type: 'object', required: ['street', 'price'],
  properties: { street: { type: 'string', title: 'Street' }, price: { type: 'string', format: 'decimal', title: 'Price' }, isPaid: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } }, note: { type: 'string', nullable: true } },
} as unknown as DataSchema

describe('a value in one line', () => {
  test('a number, a text, yes and no, and a long list, in both languages', () => {
    expect([108, 'letter-108', true, false, '', []].map((value) => line(value))).toEqual(['108', 'letter-108', 'yes', 'no', 'an empty text', 'an empty list'])
    expect([inOneLine(en, { value: null, entries: 1 }), inOneLine(en, { value: null, entries: 412 }), inOneLine(de, { value: null, entries: 412 })]).toEqual(['1 entry', '412 entries', '412 Einträge'])
  })

  test('a short list stands there, a longer one says how much is in it, and nothing is longer than a line', () => {
    expect([line(['C-1', 'C-2']), line(['C-1', 'C-2', 'C-3', 'C-4']), line(['x'.repeat(100)])]).toEqual(['C-1, C-2', '4 entries', '1 entry'])
    expect(line('x'.repeat(500))).toBe(`${'x'.repeat(79)}…`)
    // no half of a sign at the end
    expect(line(`${'x'.repeat(78)}😀${'y'.repeat(20)}`)).toBe(`${'x'.repeat(78)}…`)
  })

  test('a group has the titles and the amounts of its shape, and a sign that nobody sees is seen', () => {
    expect(line({ street: 'Main', price: '1250.50' }, de, ADDRESS)).toBe('Street: Main, Price: 1250,50')
    expect(line('a\u202eb')).toBe('a[U+202E]b')
  })
})

test('a value is called by its name and its key, and a workflow by its title', () => {
  const key = (is: 'plain' | 'hidden' | 'long', value: string | null = null) => ({ is, value })
  expect([null, key('plain', 'C-1'), key('hidden'), key('long')].map((one) => keptName(en, { name: 'letters', key: one }))).toEqual([
    'letters', 'letters · C-1', 'letters · for a value that this area hides', 'letters · for a very long value',
  ])
  expect([workflowName({ workflow: 'one-letter', title: 'One letter' }), workflowName({ workflow: 'one-letter', title: null })]).toEqual(['One letter', 'one-letter'])
  for (const language of LANGUAGES) expect(textsOf(language).t('keeps.title')).not.toContain('keeps.')
})

test('what stands in the form of a value gives the same value again', () => {
  const cases: Array<[DataSchema, unknown]> = [
    [{ type: 'integer' }, 107], [{ type: 'integer' }, 0], [{ type: 'integer' }, -3], [{ type: 'boolean' }, false], [{ type: 'string', format: 'decimal' }, '1250.50'], [{ type: 'string' }, 'letter-108'],
    [{ type: 'array', items: { type: 'string' } }, ['C-1', 'C-2']], [{ type: 'array', items: { type: 'string' } }, []], [{ type: 'array', items: { type: 'string', enum: ['a', 'b'] } }, ['b']],
    [ADDRESS, { street: 'Main', price: '3.10', isPaid: true, tags: ['a'] }], [{ type: 'array', items: ADDRESS }, [{ street: 'Main', price: '3.10' }, { street: 'Side', price: '4', note: 'x' }]],
  ] as Array<[DataSchema, unknown]>
  for (const [schema, value] of cases) {
    const form = formOf(schema, 'New value')
    expect(inputOf(form, { value: draftOf(schema, value) }).input).toEqual({ value })
  }
})

test('a value of another shape leaves the form empty instead of breaking it', () => {
  expect([draftOf({ type: 'integer' }, { a: 1 }), draftOf({ type: 'array', items: { type: 'string' } } as DataSchema, 'x'), draftOf(ADDRESS, ['x']), draftOf({ type: 'integer' }, null)]).toEqual([undefined, undefined, undefined, undefined])
})
