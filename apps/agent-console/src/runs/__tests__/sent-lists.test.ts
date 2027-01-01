/** Which lists the models of a run had, out of its events (STP-4): each with the answer of the tool that it came from, in the order in which the model read it. */
import { describe, expect, test } from 'bun:test'
import type { Json, RunEvent } from '@nexgile/agent-runtime/contracts'
import { linesOfList, listsOf } from '../sent-lists.ts'
import type { RunEventView, ValueState } from '../types.ts'

const views = (...events: Array<object | [object, ValueState]>): RunEventView[] =>
  events.map((one, at) => {
    const [event, values] = Array.isArray(one) ? one : [one, 'shown' as const]
    return { number: at + 1, at: '2027-01-02T10:00:00Z', actor: { kind: 'agent', id: 'planner' }, event: event as RunEvent, values }
  })
/** The record keeps the names of the fields in the order of the alphabet. */
const rows = (count: number, from = 1): Json => Array.from({ length: count }, (_, at) => ({ day: '2027-03-01', id: `I-${from + at}`, total: '1.50' }))
const asked = (key: string, id = 'list-invoices', step = 'plan') => ({ type: 'action.asked', v: 1, step, requestKey: key, tool: { kind: 'read', id }, input: {} })
const done = (key: string, output: Json) => ({ type: 'action.done', v: 6, requestKey: key, output })
const list = (count: number, more: object = {}) => ({ place: 'tools', source: 'read list-invoices', setting: 'itself', rows: count, form: 'table', tokens: 100, asJson: 300, ...more })
const sent = (lists: object[], more: object = {}) => ({ type: 'lists.sent', v: 1, step: 'plan', lists, of: lists.length, tokens: 100, asJson: 300, savedUsd: '0.01', order: ['id', 'day', 'total'], ...more })

describe('the lists of a run', () => {
  test('each has what its tool has answered, also when the same tool was asked twice', () => {
    const { lists } = listsOf(views(asked('a'), asked('b'), done('a', rows(12)), done('b', rows(30, 100)), sent([list(12), list(30)])))
    expect(lists.map(({ key, from }) => [key, from?.number])).toEqual([['5/0', 3], ['5/1', 4]])
  })

  test('an answer without a list, one of another step and one of another tool are not taken for it', () => {
    const { lists } = listsOf(views(asked('a'), done('a', { found: 'none' }), asked('b', 'list-orders'), done('b', rows(12)), asked('c', 'list-invoices', 'later'), done('c', rows(12)), sent([list(12)])))
    expect(lists).toMatchObject([{ from: null }])
  })

  test('one that this person may not see is found all the same, and stays unseen', () => {
    const { lists } = listsOf(views(asked('a'), [done('a', null), 'hidden'], sent([list(12)], { order: [] })))
    expect(lists[0]!.from).toMatchObject({ number: 2, values: 'hidden' })
  })

  test('every call that saved something counts, and without a price nobody says how much money it was', () => {
    const calls = [sent([list(12)]), sent([]), sent([], { tokens: 300 })]
    expect(listsOf(views(...calls)).saved).toEqual({ calls: 2, tokens: 400, usd: '0.02' })
    expect(listsOf(views(...calls, sent([], { savedUsd: null }))).saved).toEqual({ calls: 3, tokens: 600, usd: null })
  })
})

describe('the text of a list', () => {
  const order = ['id', 'day', 'total']
  test('has the fields as the model read them, and not as the record keeps them', () => {
    expect(linesOfList(rows(2), 'table', order)).toEqual(['[2]{id,day,total}:', '  I-1,2027-03-01,"1.50"', '  I-2,2027-03-01,"1.50"'])
    expect(JSON.parse(linesOfList(rows(2), 'json', order).join('\n'))).toEqual(rows(2) as never)
    expect(linesOfList(rows(1), 'json', order).slice(1, 4)).toEqual(['  {', '    "id": "I-1",', '    "day": "2027-03-01",'])
  })

  test('a list inside of an object, and a name that nobody has told, stand at their place', () => {
    expect(linesOfList({ items: rows(2), note: 'x' }, 'table', ['note', 'items', 'total'])).toEqual(['note: x', 'items[2]{total,day,id}:', '  "1.50",2027-03-01,I-1', '  "1.50",2027-03-01,I-2'])
  })
})
