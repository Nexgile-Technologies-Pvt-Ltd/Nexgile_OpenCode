import { NO_FIELDS } from '@nexgile/agent-spec/values'
import { describe, expect, test } from 'bun:test'
import { byQuestion, type Seen } from '../earlier.ts'

const seen = (receipt: string, data: unknown, newest: string | null = null, values: Seen['values'] = 'shown'): Seen =>
  ({ receipt, source: { kind: 'read', id: 'get-invoice' }, at: '2026-12-25T10:00:00.000Z', forPerson: null, values, question: {}, data, newest, questionFields: NO_FIELDS, fields: NO_FIELDS })
const short = (all: Seen[]) => byQuestion(all).map(({ seen: { receipt }, before }) => [receipt, ...before.map(({ seen: one, is }) => `${one.receipt} ${is}`)])

describe('the answers to the same question', () => {
  test('stand behind the newest one, the last one first, at the place of the newest', () => {
    expect(short([seen('customer', { name: 'Ada' }), seen('a', { open: '8' }, 'c'), seen('b', { open: '7' }, 'c'), seen('other', {}), seen('c', { open: '7' })]))
      .toEqual([['customer'], ['other'], ['c', 'b same', 'a other']])
  })

  test('are the same whatever the order of the fields is, and not when the order of a list is another one', () => {
    const one = { open: '7', lines: [{ a: 1, b: null }, { a: 2 }] }
    for (const [other, is] of [
      [{ lines: [{ b: null, a: 1 }, { a: 2 }], open: '7' }, 'same'], [{ ...one, lines: [{ a: 2 }, { a: 1, b: null }] }, 'other'], [{ ...one, hold: undefined }, 'other'],
      [{ open: '7' }, 'other'], [{ open: '7', lines: { 0: { a: 1, b: null }, 1: { a: 2 } } }, 'other'], [null, 'other'], ['7', 'other'], [{ ...one, open: 7 }, 'other'],
    ] as const) expect(short([seen('before', other, 'now'), seen('now', one)])).toEqual([['now', `before ${is}`]])
    expect(short([seen('before', null, 'now'), seen('now', null)])).toEqual([['now', 'before same']])
  })

  test('what is not here cannot be compared', () => {
    expect(short([seen('a', null, 'c', 'too_large'), seen('b', { open: '7' }, 'c'), seen('c', null, null, 'too_large')])).toEqual([['c', 'b unknown', 'a unknown']])
    expect(short([])).toEqual([])
  })
})
