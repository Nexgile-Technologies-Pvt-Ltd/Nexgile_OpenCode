/** What several approved sources say about the fields of one answer: which fields count, when two values are the same, and which source holds. */
import { describe, expect, test } from 'bun:test'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { compareField, comparedFields, isSame, repeats, type Source, type SourceAnswer, type Statement, valueAt } from '../compare.ts'

const DAYS: DataSchema = { type: 'integer' }
const source = (key: string, holdsFor: Source['holdsFor'] = {}, version = '1.0'): Source => ({ key, version, title: key, address: null, changedAt: null, owner: `${key}-lead`, until: null, holdsFor, parts: [] })
const says = (key: string, value: Json): Statement => ({ source: key, value, quote: `${key} says ${JSON.stringify(value)}` })
const answer = (a: string, b: string, right: string | null, more: Partial<SourceAnswer> = {}): SourceAnswer => ({ field: 'days', between: [{ key: a, version: '1.0' }, { key: b, version: '1.0' }], right, ...more })
const compare = (statements: Statement[], sources: Source[] = statements.map((one) => source(one.source)), answers: SourceAnswer[] = [], schema = DAYS) =>
  compareField({ path: 'days', schema }, statements, new Map(sources.map((one) => [one.key, one])), answers)
const short = (result: ReturnType<typeof compare>) => ({
  kind: result.kind, ...(result.kind === 'decided' && { value: result.value, by: result.by.map((one) => one.source) }), ...(result.kind === 'conflict' && { between: result.between.map((one) => one.source) }),
  passedOver: result.passedOver.map((one) => `${one.source} ${one.why}`),
})

describe('the fields that are compared', () => {
  const output: ObjectData = {
    type: 'object',
    required: ['allowed', 'days', 'reason', 'terms', 'kinds', 'maybe'],
    properties: {
      allowed: { type: 'boolean' }, days: { type: 'integer' }, fee: { type: 'string', format: 'decimal' }, until: { type: 'string', format: 'date' }, way: { type: 'string', enum: ['mail', 'shop'] },
      reason: { type: 'string' }, mail: { type: 'string', format: 'email' }, maybe: { type: 'boolean', nullable: true },
      terms: { type: 'object', required: ['days'], properties: { days: { type: 'integer' }, note: { type: 'string' }, free: { type: 'boolean' } } },
      extra: { type: 'object', required: ['days'], properties: { days: { type: 'integer' } } },
      kinds: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } }, notes: { type: 'array', items: { type: 'string' } }, lines: { type: 'array', items: { type: 'object', properties: { days: { type: 'integer' } } } },
    },
  }

  test('are numbers, choices, yes or no, and days, also in a field and in a list, and never a free text', () => {
    expect(comparedFields(output).map(({ path, isNeeded }) => `${path}${isNeeded ? '!' : ''}`)).toEqual(['allowed!', 'days!', 'fee', 'until', 'way', 'maybe', 'terms.days!', 'terms.free', 'extra.days', 'kinds!'])
  })

  test('are found in an answer by their path', () => {
    const value = { terms: { days: 3, list: [1] }, no: null }
    expect(['terms.days', 'terms.free', 'no', 'no.days', 'terms.list.0', 'toString', 'terms.days.x'].map((path) => valueAt(value, path))).toEqual([3, undefined, null, undefined, undefined, undefined, undefined])
  })
})

describe('an answer that repeats what was decided', () => {
  const days: ObjectData = { type: 'object', properties: { days: { type: 'integer', nullable: true }, fee: { type: 'string', format: 'decimal' }, why: { type: 'string' } } }
  const text: ObjectData = { type: 'object', properties: { days: { type: 'string' } } }
  const is = (answer: Json, ...decided: Json[]) => repeats(answer, days, decided.map((one) => ({ output: days, answer: one })))
  test('has the same values, and may have fewer of them and a text beside them', () => {
    expect([is({ days: 14, fee: '5' }, { days: 14, fee: '5.00' }), is({ days: 14, why: 'So it stands there' }, { days: 14, fee: '5' }), is({ days: 14, fee: null }, { days: 14 })]).toEqual([true, true, true])
    expect(is({ days: 14, fee: '5' }, { days: 14 }, { days: 14, fee: '5' })).toBe(false)
  })
  test('does not when a value is another one, is new or was left open, or when there is none', () => {
    expect([is({ days: 30 }, { days: 14 }), is({ days: 14, fee: '5' }, { days: 14 }), is({ days: 14 }, { days: null }), is({ why: '14 days' }, { days: 14 }), is({}, { days: 14 }), is({ days: 14 })]).toEqual(Array(6).fill(false))
  })
  test('not when two decisions differ, and not when a text has the name', () => {
    expect(is({ days: 14 }, { days: 14 }, { days: 30 })).toBe(false)
    expect(repeats({ days: '14' }, text, [{ output: days, answer: { days: 14 } }])).toBe(false)
    expect(repeats({ days: 14 }, days, [{ output: text, answer: { days: '14' } }])).toBe(false)
  })
})

test.each<[string, DataSchema, Json, Json, boolean]>([
  ['an amount with more digits', { type: 'string', format: 'decimal' }, '50', '50.00', true],
  ['another amount', { type: 'string', format: 'decimal' }, '50.00', '50.01', false],
  ['a moment in another time zone', { type: 'string', format: 'date-time' }, '2027-01-04T10:00:00+01:00', '2027-01-04T09:00:00Z', true],
  ['a list in another order', { type: 'array', items: { type: 'integer' } }, [1, 2, 2], [2, 1, 2], true],
  ['a list with one twice', { type: 'array', items: { type: 'integer' } }, [1, 1, 2], [2, 1, 2], false],
  ['a longer list', { type: 'array', items: { type: 'integer' } }, [1], [1, 2], false],
  ['two choices', { type: 'string', enum: ['a', 'b'] }, 'a', 'b', false],
  ['no and nothing', { type: 'boolean' }, false, null, false],
])('%s', (_, schema, a, b, same) => {
  expect([isSame(a, b, schema), isSame(b, a, schema)]).toEqual([same, same])
})

describe('one field', () => {
  test('that nobody says anything about', () => expect(short(compare([]))).toEqual({ kind: 'nobody', passedOver: [] }))
  test('about which one source says something, or two the same', () => {
    expect(short(compare([says('a', 14)]))).toEqual({ kind: 'decided', value: 14, by: ['a'], passedOver: [] })
    expect(short(compare([says('a', 14), says('b', 14)]))).toEqual({ kind: 'decided', value: 14, by: ['a', 'b'], passedOver: [] })
  })
  test('about which two disagree is a conflict, whoever stands first', () => {
    expect(short(compare([says('a', 14), says('b', 30)]))).toEqual({ kind: 'conflict', between: ['a', 'b'], passedOver: [] })
    expect(short(compare([says('c', 14), says('b', 14), says('a', 30)]))).toEqual({ kind: 'conflict', between: ['c', 'a'], passedOver: [] })
  })

  test('the rule for Germany comes before the one for everywhere, and the reviewer sees both', () => {
    const sources = [source('all'), source('de', { country: ['DE'] })]
    expect(short(compare([says('all', 30), says('de', 14)], sources))).toEqual({ kind: 'decided', value: 14, by: ['de'], passedOver: ['all wider'] })
    // a closer one that says nothing about it takes nothing away
    expect(short(compare([says('all', 30)], sources))).toEqual({ kind: 'decided', value: 30, by: ['all'], passedOver: [] })
  })
  test('two for the same case, or for another part of it, are no closer than each other', () => {
    expect(short(compare([says('a', 14), says('b', 30)], [source('a', { country: ['DE'] }), source('b', { country: ['DE'] })])).kind).toBe('conflict')
    expect(short(compare([says('a', 14), says('b', 30)], [source('a', { country: ['DE'] }), source('b', { kind: ['bulky'] })])).kind).toBe('conflict')
  })

  test('about which a person has said which source is right', () => {
    const both = [says('a', 14), says('b', 30)]
    expect(short(compare(both, undefined, [answer('a', 'b', 'b')]))).toEqual({ kind: 'decided', value: 30, by: ['b'], passedOver: ['a other_is_right'] })
    expect(short(compare(both, undefined, [answer('b', 'a', 'a')]))).toEqual({ kind: 'decided', value: 14, by: ['a'], passedOver: ['b other_is_right'] })
    expect(short(compare(both, undefined, [answer('a', 'b', null)]))).toEqual({ kind: 'none_is_right', passedOver: [] })
  })
  test.each<[string, Partial<SourceAnswer>]>([
    ['another version of one of them', { between: [{ key: 'a', version: '1.0' }, { key: 'b', version: '2.0' }] }],
    ['another field', { field: 'fee' }],
    ['another two', { between: [{ key: 'a', version: '1.0' }, { key: 'c', version: '1.0' }] }],
  ])('an answer about %s does not count', (_, more) => {
    expect(short(compare([says('a', 14), says('b', 30)], undefined, [answer('a', 'b', 'b', more)])).kind).toBe('conflict')
  })
  test('with three sources needs an answer about each two that are left', () => {
    const three = [says('a', 14), says('b', 30), says('c', 60)]
    expect(short(compare(three, undefined, [answer('a', 'b', 'b')]))).toEqual({ kind: 'conflict', between: ['b', 'c'], passedOver: ['a other_is_right'] })
    expect(short(compare(three, undefined, [answer('a', 'b', 'b'), answer('b', 'c', 'c')]))).toEqual({ kind: 'decided', value: 60, by: ['c'], passedOver: ['a other_is_right', 'b other_is_right'] })
    // one that is out does not hold the others up
    expect(short(compare(three, undefined, [answer('a', 'b', 'b'), answer('b', 'c', 'c'), answer('a', 'c', null)])).kind).toBe('decided')
  })
  test('with answers that go around in a circle is not decided by them', () => {
    expect(short(compare([says('a', 14), says('b', 30), says('c', 60)], undefined, [answer('a', 'b', 'b'), answer('b', 'c', 'c'), answer('a', 'c', 'a')])).kind).toBe('conflict')
  })
})
