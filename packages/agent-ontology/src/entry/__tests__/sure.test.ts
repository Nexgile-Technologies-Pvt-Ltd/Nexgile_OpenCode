import { describe, expect, test } from 'bun:test'
import type { Source } from '@nexgile/agent-spec/schema'
import type { EntryKind } from '../../kinds.ts'
import { againstIn, ANSWERED_BY_A_LOOK, KEEPS, keepsAlone, SURE, sureOf, type Evidence, type MapEntry, type OpenPoint } from '../index.ts'
import { content, draft, table } from './helpers.ts'

type Given = Parameters<typeof keepsAlone>[0]
const entry = (kind: EntryKind, open: OpenPoint[] = [], more: Record<string, unknown> = {}, rest: Partial<Given> = {}): Given => ({ kind, content: content('one', more), state: 'draft', open, ...rest })
const guess = (evidence?: Evidence, risk: OpenPoint['risk'] = 'middle'): OpenPoint => ({ kind: 'guess', code: 'guessed_link', risk, text: 'x', ...(evidence && { evidence }) })
const point = (kind: 'question' | 'warning', code = 'x', risk: OpenPoint['risk'] = 'low'): OpenPoint => ({ kind, code, risk, text: 'x' })
const found = (share?: number) => ({ source: table('public.one', 'stockly', { found_by: { method: 'match', ...(share !== undefined && { share }) } } as Partial<Source>) })
const checks = (outcome: 'passed' | 'failed') => ({ checks: { digest: 'x', at: '2027-01-01T00:00:00.000Z', results: [{ name: 'x', outcome }] } as unknown as NonNullable<MapEntry['checks']> })

describe('how sure a proposal is', () => {
  test('as sure as the guess in it that is the least sure', () => {
    expect(sureOf(entry('link', [guess({ sure: 0.97 })]))).toBe(0.97)
    expect(sureOf(entry('thing', [guess({ sure: 0.97 }), guess(), guess({ sure: 0.81 })]))).toBe(0.81)
  })
  test('a draft of before has it in its source', () => {
    expect(sureOf(entry('link', [guess()], found(95)))).toBe(0.95)
    expect(sureOf(entry('link', [guess()], { source: [found(95).source, found(88).source, found().source] }))).toBe(0.88)
  })
  test('nobody guessed, or nobody can say it', () => {
    expect([sureOf(entry('link', [], found(95))), sureOf(entry('link', [point('question')], found(95))), sureOf(entry('link', [guess()]))]).toEqual([null, null, null])
  })
})

describe('what is decided by itself', () => {
  test('everything that is the risk of somebody, whatever a machine says about it', () => {
    const sure = [guess({ sure: 1 })]
    expect(keepsAlone(entry('action', sure))).toBe('action')
    expect(keepsAlone(entry('number', sure, { unit: 'EUR' }))).toBe('money')
    expect(keepsAlone(entry('link', [guess({ sure: 1 }, 'high')]))).toBe('risk')
    expect(keepsAlone(entry('object', [], { questions: { connection: 'crm' }, fields: { street: { personal: true, agents_may: ['show'] } } }))).toBe('risk')
  })
  test('what something speaks against', () => {
    expect(keepsAlone(entry('link', [guess({ sure: 1 }), point('warning', 'speaks_against')]))).toBe('against')
    expect(keepsAlone(entry('word', [point('warning')]))).toBe('against')
    expect(keepsAlone(entry('word', [], {}, checks('failed')))).toBe('against')
    expect(keepsAlone(entry('word', [], {}, { state: 'outdated' }))).toBe('against')
  })
  test('how something was looked at speaks against nothing', () => {
    const open = [guess({ sure: 0.96 }), point('warning', 'only_a_part')]
    expect([keepsAlone(entry('link', open)), againstIn(open)]).toEqual([null, []])
    expect(againstIn([...open, point('warning', 'looks_the_same')])).toHaveLength(1)
  })
  test('what only a person knows, and what nobody is sure enough of', () => {
    expect(keepsAlone(entry('object', [point('question', 'time_zone')], { questions: { connection: 'crm' } }))).toBe('asks')
    // fifty of them go with one press: at nine out of ten, and not before
    expect(SURE).toBe(0.9)
    expect(keepsAlone(entry('link', [guess({ sure: 0.89 })]))).toBe('unsure')
    expect(keepsAlone(entry('link', [guess()]))).toBe('unsure')
    // one of its guesses is sure, and about the other one nobody says anything
    expect(keepsAlone(entry('thing', [guess({ sure: 1 }), guess()], found(99)))).toBe('unsure')
    expect(keepsAlone(entry('link', [guess({ keys: { found: 9, of: 9 } })], found(99)))).toBe('unsure')
  })
  test('nothing else: a table without a question, a word, a sure link, also one of before', () => {
    for (const one of [
      entry('object', [], { questions: { connection: 'crm' } }), entry('word'), entry('link', [guess({ sure: SURE })]), entry('link', [guess()], found(95)), entry('word', [], {}, checks('passed')), { ...draft('word', content('one')), open: undefined },
    ] as Given[]) expect([one.kind, keepsAlone(one)]).toEqual([one.kind, null])
  })
  test('a look at one of them answers what is asked and what is unsure, and nothing that is a risk', () => {
    expect(KEEPS.filter((why) => ANSWERED_BY_A_LOOK.has(why))).toEqual(['asks', 'unsure'])
  })
})
