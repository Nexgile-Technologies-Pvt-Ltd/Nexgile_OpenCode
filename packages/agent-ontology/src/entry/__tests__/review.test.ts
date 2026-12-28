import { describe, expect, test } from 'bun:test'
import type { Source } from '@nexgile/agent-spec/schema'
import type { EntryKind } from '../../kinds.ts'
import { ALONE, aloneBecause, hasMoney, reviewRank, riskOf, type MapEntry, type OpenPoint } from '../index.ts'
import { content, draft, table } from './helpers.ts'

type Reviewed = Pick<MapEntry, 'kind' | 'content' | 'open'>
const entry = (kind: EntryKind, more: Record<string, unknown> = {}, open?: OpenPoint[]): Reviewed => ({ kind, content: content('one', more), ...(open && { open }) })
const found = (method: 'model' | 'match' | 'description' | 'person' | 'key') => ({ source: table('public.one', 'stockly', { found_by: { method } } as Partial<Source>) })
const point = (kind: 'guess' | 'question', risk: 'high' | 'middle' | 'low'): OpenPoint => ({ kind, code: 'x', risk, text: 'x' }) as OpenPoint

describe('money in what an entry says', () => {
  test('an amount with a currency, an exact number, and an expression that counts with one', () => {
    for (const value of [
      { type: 'string', format: 'decimal' }, { max: '5.00', currency: 'EUR' }, { fields: { total: { currency_field: 'currency' } } }, { limit: { sum_of: '${input.amount}' } }, { rows: [{ if: 'decimal(${input.x}) > 500' }] }, 'money ( ${a}, "EUR" )',
    ]) expect([value, hasMoney(value)]).toEqual([value, true])
  })
  test('nothing else is money, not even the word', () => {
    for (const value of [null, undefined, 5, true, 'The money of a customer', 'decimals', { title: 'Currency' }, { format: 'date' }, { decimal: 1 }, [], {}]) expect([value, hasMoney(value)]).toEqual([value, false])
  })
})

describe('what is decided alone', () => {
  test('each action, a rule or a number about money, who may ask what of a table, and what a machine guessed', () => {
    expect(ALONE).toEqual(['action', 'money', 'access', 'guess'])
    expect(aloneBecause(entry('action'))).toBe('action')
    expect(aloneBecause(entry('rule', { input: { properties: { amount: { type: 'string', format: 'decimal' } } } }))).toBe('money')
    expect(aloneBecause(entry('number', { unit: 'EUR' }))).toBe('money')
    // who sees which rows, and what nobody may use
    expect(aloneBecause(entry('object', { questions: { connection: 'warehouse', rows: [] } }))).toBe('access')
    expect(aloneBecause(entry('object', {}, [point('guess', 'low')]))).toBe('guess')
    expect(aloneBecause(entry('action', {}, [point('guess', 'high')]))).toBe('action')
  })
  test('nothing else: another rule, an object with amounts, an open question', () => {
    expect(aloneBecause(entry('rule'))).toBeNull()
    expect(aloneBecause(entry('number', { unit: '%' }))).toBeNull()
    expect(aloneBecause(entry('object', { questions: null }))).toBeNull()
    expect(aloneBecause(entry('object', { fields: { total: { type: 'string', format: 'decimal' } } }))).toBeNull()
    expect(aloneBecause(entry('link', {}, [point('question', 'high')]))).toBeNull()
    // the words of a document are not what the rule says
    expect(aloneBecause(entry('rule', { source: { kind: 'document', ref: 'a.pdf', quote: 'We count with decimal(x) and money(y).' } }))).toBeNull()
  })
})

describe('the order of a review', () => {
  test('the risk: what a mistake can break, and never less than an open point says', () => {
    expect(riskOf(entry('action'))).toBe('high')
    expect(riskOf(entry('rule', { currency: 'EUR' }))).toBe('high')
    expect(riskOf(entry('rule'))).toBe('middle')
    expect(riskOf(entry('number', found('key')))).toBe('middle')
    expect(riskOf(entry('number', { unit: 'EUR' }))).toBe('high')
    const asked = (name: object) => riskOf(entry('object', { ...found('key'), questions: { rows: [] }, fields: { id: { type: 'string', agents_may: ['show'] }, name } }))
    expect(asked({ type: 'string', personal: true, agents_may: 'never' })).toBe('middle')
    expect(asked({ type: 'string', personal: true, agents_may: ['show'] })).toBe('high')
    expect(riskOf(entry('object', found('key')))).toBe('low')
    expect(riskOf(entry('object', found('model')))).toBe('middle')
    expect(riskOf(entry('object', found('key'), [point('question', 'low'), point('guess', 'high'), point('question', 'middle')]))).toBe('high')
    expect(riskOf(entry('rule', {}, [point('question', 'low')]))).toBe('middle')
  })
  test('actions, rules about money, guesses, links, names. In each of them what a model wrote comes before what a key proves', () => {
    const inOrder: Array<[string, Reviewed]> = [
      ['an action of a model', entry('action', found('model'))],
      ['an action from a description', entry('action', found('description'))],
      ['a rule about money', entry('rule', { currency: 'EUR', ...found('person') })],
      ['a dangerous guess about an object', entry('object', found('match'), [point('guess', 'high')])],
      ['a rule', entry('rule', found('match'))],
      ['a number', entry('number', found('match'))],
      ['a link of a model', entry('link', found('model'))],
      ['a link with a question', entry('link', found('match'), [point('question', 'middle')])],
      ['an object of a model', entry('object', found('model'))],
      ['a link that the numbers show', entry('link', found('match'))],
      ['a link that a key proves', entry('link', found('key'))],
      ['a read', entry('read', found('key'))],
      ['an object that a key proves', entry('object', found('key'))],
    ]
    const ranks = inOrder.map(([, one]) => reviewRank(one))
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    expect(new Set(ranks).size).toBe(ranks.length)
    expect(Math.min(...ranks)).toBeGreaterThanOrEqual(0)
  })
  test('an entry without a source, with several, or with one that makes no sense has a place too', () => {
    for (const source of [undefined, [], [table('a'), table('b')], 'here', { kind: 'person' }]) expect(Number.isInteger(reviewRank(entry('object', { source })))).toBe(true)
    // the first source counts
    expect(reviewRank(entry('object', { source: [found('model').source, found('key').source] }))).toBe(reviewRank(entry('object', found('model'))))
    expect(reviewRank(draft())).toBe(reviewRank(entry('object', found('key'))))
  })
})
