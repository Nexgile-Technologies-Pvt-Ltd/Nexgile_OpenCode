import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { OfferedFunction, WorkerRow } from '../../store/index.ts'
import { whyNobody } from '../exchange.ts'
import { gives, inputFits, misfit, offers } from '../fits.ts'
import { shape, TAX } from './world.ts'

const text: DataSchema = { type: 'string' }
const amount: DataSchema = { type: 'string', format: 'decimal' }
const object = (properties: Record<string, DataSchema>, required = Object.keys(properties)): DataSchema => ({ type: 'object', properties, required })

describe('what a function gives, and what a release needs', () => {
  test.each<[string, DataSchema, DataSchema, boolean]>([
    ['the same', object({ tax: amount }), object({ tax: amount }), true],
    ['more fields than needed', object({ tax: amount, rate: amount }), object({ tax: amount }), true],
    ['a needed field is missing', object({ tax: amount }), object({ tax: amount, rate: amount }), false],
    ['a field that may be missing is missing', object({ tax: amount }), object({ tax: amount, rate: amount }, ['tax']), true],
    ['a needed field may be missing', object({ tax: amount }, []), object({ tax: amount }), false],
    ['another type', object({ tax: { type: 'integer' } }), object({ tax: amount }), false],
    ['another format', object({ day: { type: 'string', format: 'date' } }), object({ day: { type: 'string', format: 'date-time' } }), false],
    ['a text where a day is needed', object({ day: text }), object({ day: { type: 'string', format: 'date' } }), false],
    ['a day where a text is needed', object({ day: { type: 'string', format: 'date' } }), object({ day: text }), true],
    ['SQL of another database', object({ a: { type: 'string', format: 'sql', database: 'mysql' } }), object({ a: { type: 'string', format: 'sql', database: 'oracle' } }), false],
    ['SQL of the same database', object({ a: { type: 'string', format: 'sql', database: 'mysql' } }), object({ a: { type: 'string', format: 'sql', database: 'mysql' } }), true],
    ['null where it is not possible', object({ tax: { ...amount, nullable: true } }), object({ tax: amount }), false],
    ['never null where it is possible', object({ tax: amount }), object({ tax: { ...amount, nullable: true } }), true],
    ['another kind of items', { type: 'array', items: text }, { type: 'array', items: { type: 'integer' } }, false],
    ['a field of the items is missing', { type: 'array', items: object({ a: text }) }, { type: 'array', items: object({ a: text, b: text }) }, false],
    ['other limits: only the answer shows it', object({ a: { ...text, maxLength: 10 } }), object({ a: { ...text, maxLength: 5 } }), true],
    ['a name that every object has', object({ a: text }), object({ constructor: text }), false],
  ])('%s', (_, offered, needed, fits) => {
    expect(gives(offered, needed)).toBe(fits)
  })
})

describe('what a release gives, and what a function takes', () => {
  const offered = { ...TAX, input: shape({ amount: { type: 'string', format: 'decimal' }, note: { type: 'string', maxLength: 3 } }, ['amount']) }
  test.each([
    [{ amount: '1.00' }, true],
    [{ amount: '1.00', note: 'abc' }, true],
    [{ amount: '1.00', note: 'abcd' }, false],
    [{ note: 'abc' }, false],
    [{ amount: '1.00', country: 'AT' }, false],
    [{ amount: 1 }, false],
  ])('%j: %p', (input, fits) => {
    expect(inputFits(offered, input)).toBe(fits)
    expect(inputFits(TAX, input)).toBeTrue()
  })

  test('an amount that the package sends as a number fits to a function that takes one', () => {
    expect(inputFits({ ...TAX, input: shape({ amount: { type: 'string', format: 'decimal', sent_as: 'number' } }) }, { amount: 1.5 })).toBeTrue()
  })
})

describe('why nobody takes a call', () => {
  const worker = (functions: OfferedFunction[], name = 'w-1'): WorkerRow => ({ name, functions, keyId: 'k', connection: 'prices', firstAt: new Date(), seenAt: new Date() })
  const needs = shape({ tax: { type: 'string', format: 'decimal' } })
  test.each<[string, WorkerRow[], object | null, RegExp]>([
    ['nobody is there', [], null, /^No worker of this connection is there\. Start one/],
    ['others are there', [worker([{ ...TAX, name: 'other' }]), worker([{ ...TAX, name: 'other' }], 'w-2')], null, /^The workers that are there \("w-1", "w-2"\) do not offer it\.$/],
    ['other versions', [worker([{ ...TAX, version: '1' }, { ...TAX, version: '2' }])], null, /offer it in the versions "1", "2"\.$/],
    ['another kind', [worker([{ ...TAX, kind: 'action' }])], null, /offer it as "action", and the package uses it as "read"\.$/],
    ['another output', [worker([{ ...TAX, output: shape({ rate: { type: 'string' } }) }])], null, /gives something else than the release needs/],
    ['another input', [worker([{ ...TAX, input: shape({ a: { type: 'string' } }) }])], { b: 'x' }, /takes another input than the release gives/],
    ['all are busy', [worker([TAX])], { b: 'x' }, /^The workers that offer it \("w-1"\) had no free place, or do not begin what they get\. Start more of them, or look into what they wrote\.$/],
    ['many of them', Array.from({ length: 7 }, (_, i) => worker([TAX], `w-${i}`)), null, /"w-4" and 2 more\)/],
  ])('%s', (_, here, input, says) => {
    const offered = (here as Array<{ functions: OfferedFunction[] }>).flatMap(({ functions }) => functions.filter((one) => offers(one, TAX)))
    expect(whyNobody({ ...TAX, outputSchema: needs }, input as never, here, offered)).toMatch(says)
  })
  test('nothing is said about its input and output when the Runtime does not know them yet', () => {
    expect(whyNobody({ ...TAX, outputSchema: needs }, null, [worker([TAX])], [])).toMatch(/had no free place/)
  })

  test('one of several functions is enough, and an input that nobody knows yet is no reason', () => {
    const takesA = { ...TAX, output: needs, input: shape({ a: { type: 'string' } }) }
    const call = { ...TAX, outputSchema: needs }
    expect(misfit(call, null, [takesA])).toBeNull()
    expect(misfit(call, { b: 'x' }, [{ ...TAX, version: '1' }, takesA, { ...TAX, output: needs }])).toBeNull()
    // one gives the right output and the other takes the right input: neither can take the call
    expect(misfit(call, { b: 'x' }, [takesA, { ...TAX, output: shape({ rate: { type: 'string' } }) }])).toMatch(/^The workers that are there say that it takes another input/)
    expect(misfit(call, null, [])).toBe('The workers that are there do not offer it.')
  })
})
