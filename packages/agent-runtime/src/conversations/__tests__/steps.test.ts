/** The lines of what an agent did for an answer: from the events while it works, and from the ledger and the record afterwards. */
import { describe, expect, test } from 'bun:test'
import type { UsedTool } from '../../contracts/index.ts'
import type { TurnTool } from '../../store/index.ts'
import { type AnswerSteps, fitTo, hasSteps, NO_STEPS, toolParts, withStep } from '../steps.ts'

const at = (second: number) => new Date(Date.UTC(2026, 11, 28, 9, 0, second))
const INVOICE: UsedTool = { kind: 'read', id: 'get-invoice' }
const BOOK: UsedTool = { kind: 'action', id: 'book-refund' }
const began = (call: string, tool: UsedTool, second: number) => ({ type: 'tool.began', turn: 1, at: at(second), facts: { call, tool, title: tool.id } })
const ended = (call: string, tool: UsedTool, second: number, more: object = {}) => ({ type: 'tool.ended', turn: 1, at: at(second), facts: { call, tool, title: tool.id, state: 'done', id: null, ms: 40, ...more } })
const over = (kind: 'approval' | 'question', after: number | undefined, more: object = {}) => ({ type: kind, turn: 1, at: at(9), facts: { call: 'c', id: 'a', state: 'over', ...(after !== undefined && { after }), ...more } })
const all = (events: object[], length = 0): AnswerSteps => events.reduce<AnswerSteps>((steps, event) => withStep(steps, event as Parameters<typeof withStep>[1], length), NO_STEPS)
const kept = (more: Partial<TurnTool>): TurnTool => ({ runId: 'r', id: 'o1', call: null, tool: { kind: 'read', id: 'get-invoice' }, state: 'read', at: at(3), ms: null, same: ['o1'], ...more })
const NAMES = { titleOf: ({ id }: UsedTool) => `The title of ${id}`, asksTables: (read: string) => read === 'ask-figures' }

describe('the events of an answer', () => {
  test('make one line for each call, with when it began and how long it worked', () => {
    const { tools } = all([began('c1', INVOICE, 1), began('c2', BOOK, 2), ended('c1', INVOICE, 5, { id: 'o1' })])
    expect(tools).toEqual([
      { call: 'c2', tool: BOOK, title: 'book-refund', state: 'works', id: null, at: at(2).toISOString(), ms: null },
      { call: 'c1', tool: INVOICE, title: 'get-invoice', state: 'done', id: 'o1', at: at(1).toISOString(), ms: 40 },
    ])
  })

  test('that come twice, or only with their end, or from a program of before without a time, make one line too', () => {
    expect(all([began('c1', INVOICE, 1), began('c1', INVOICE, 2)]).tools).toHaveLength(1)
    expect(all([ended('c1', INVOICE, 5, { ms: undefined })]).tools).toMatchObject([{ state: 'done', at: at(5).toISOString(), ms: null }])
    expect(all([ended('c1', INVOICE, 5), ended('c1', INVOICE, 6, { state: 'not_done' })]).tools).toMatchObject([{ state: 'not_done', at: at(5).toISOString() }])
  })

  test('say where the answer goes on behind a later message, and only there', () => {
    expect(all([over('approval', 3)], 12).later).toEqual([{ from: 12, after: 3 }])
    expect(all([over('question', 2), over('approval', 3)], 12).later).toEqual([{ from: 12, after: 3 }])
    // nobody wrote in between, a program of before did not say it, and it only begins to wait
    for (const event of [over('approval', 1), over('approval', undefined), over('approval', 3, { state: 'open' })]) expect(all([event], 12).later).toEqual([])
    const twice = withStep(all([over('approval', 2)], 5), over('question', 4) as Parameters<typeof withStep>[1], 20)
    expect(twice.later).toEqual([{ from: 5, after: 2 }, { from: 20, after: 4 }])
    expect([hasSteps(NO_STEPS), hasSteps(twice)]).toEqual([false, true])
  })

  test('say how far the answer had come when a person was asked, and keep the first time', () => {
    const open = (id: string) => over('approval', undefined, { id, state: 'open' }) as Parameters<typeof withStep>[1]
    const steps = withStep(withStep(all([open('a')], 7), open('b'), 20), open('a'), 30)
    expect(steps).toEqual({ ...NO_STEPS, asked: [{ id: 'a', from: 7 }, { id: 'b', from: 20 }] })
    expect(hasSteps(steps)).toBe(true)
    expect(fitTo(steps, 12).asked).toEqual([{ id: 'a', from: 7 }, { id: 'b', from: 12 }])
    expect(fitTo(all([over('approval', 3)], 12), 100)).not.toHaveProperty('asked')
  })

  test('of words are none of them', () => {
    expect(all([{ type: 'text', turn: 1, at: at(1), facts: { from: 0, text: 'x' } }])).toEqual(NO_STEPS)
  })

  test('fit to the answer that is kept, also when it is another one than the person has read', () => {
    const steps: AnswerSteps = { tools: [], later: [{ from: 5, after: 2 }, { from: 20, after: 4 }] }
    expect(fitTo(steps, 100)).toEqual(steps)
    expect(fitTo(steps, 12).later).toEqual([{ from: 5, after: 2 }, { from: 12, after: 4 }])
    // both came where the new answer begins to differ: it stands behind the later one
    expect(fitTo(steps, 3).later).toEqual([{ from: 3, after: 4 }])
  })
})

describe('the lines of an answer', () => {
  test('take the state of an action from the ledger, whatever the conversation has heard', () => {
    const steps = all([began('c1', BOOK, 1)])
    for (const state of ['claimed', 'sent', 'done', 'failed', 'unknown'] as const) {
      expect(toolParts(steps, [kept({ id: 'x', call: 'c1', tool: { kind: 'action', id: 'book-refund' }, state, ms: 90, same: [] })], NAMES, true)).toMatchObject([{ id: 'x', call: 'c1', title: 'book-refund', state, ms: 90 }])
    }
  })

  test('say that something was done before when the ledger gave what another run has done, and name nothing of it', () => {
    const lineOf = (kind: UsedTool, more: object, there: TurnTool[] = []) => toolParts(all([ended('c1', kind, 5, more)]), there, NAMES, true).map(({ state, id }) => [state, id])
    expect(lineOf(BOOK, { id: 'x' })).toEqual([['before', null]])
    expect(lineOf(BOOK, { id: 'x', state: 'unknown' })).toEqual([['unknown', null]])
    expect(lineOf(BOOK, { id: 'x' }, [kept({ id: 'x', tool: { kind: 'action', id: 'book-refund' }, state: 'done', same: [] })])).toEqual([['done', 'x']])
    // a program of before did not write down of which attempt it was, and a read has none
    expect(lineOf(BOOK, { id: null })).toEqual([['done', null]])
    expect(lineOf(INVOICE, { id: 'o1' })).toEqual([['read', 'o1']])
  })

  test('that never ended did not happen once the answer is over, and work before that', () => {
    const steps = all([began('c1', INVOICE, 1)])
    expect(toolParts(steps, [], NAMES, false)).toMatchObject([{ state: 'works' }])
    expect(toolParts(steps, [], NAMES, true)).toMatchObject([{ state: 'not_done' }])
  })

  test('are there for the answers of before too, which have only what the ledger and the record keep', () => {
    const parts = toolParts(NO_STEPS, [kept({ at: at(4) }), kept({ id: 'x', call: 'c1', tool: { kind: 'action', id: 'book-refund' }, state: 'done', at: at(2), same: [] })], NAMES, true)
    expect(parts.map(({ title, state, call }) => [title, state, call])).toEqual([['The title of book-refund', 'done', 'c1'], ['The title of get-invoice', 'read', null]])
  })

  test('say which read has answered a question about tables, once it has', () => {
    const asked: UsedTool = { kind: 'read', id: 'ask-figures' }
    const steps = all([began('c1', asked, 1), ended('c1', asked, 3, { ofTables: true }), began('c2', asked, 4), ended('c2', asked, 5, { state: 'not_done', id: null }), ended('c3', INVOICE, 6)])
    expect(toolParts(steps, [kept({ id: 'o9', tool: asked, at: at(9) })], NAMES, true).map(({ state, ofTables }) => [state, ofTables])).toEqual([['read', true], ['not_done', false], ['read', false], ['read', true]])
    expect(steps.tools.some((line) => 'ofTables' in line)).toBe(false)
  })

  test('tell a read once: when it was read twice, and when the record has it a moment before its line says so', () => {
    const twice = all([began('c1', INVOICE, 1), ended('c1', INVOICE, 2, { id: 'o1' }), began('c2', INVOICE, 3), ended('c2', INVOICE, 4, { id: 'o2' })])
    expect(toolParts(twice, [kept({ id: 'o2', same: ['o1', 'o2'] })], NAMES, true)).toMatchObject([{ id: 'o2', call: 'c1' }])
    expect(toolParts(all([began('c1', INVOICE, 1)]), [kept({})], NAMES, false)).toMatchObject([{ id: null, state: 'works' }])
    expect(toolParts(all([began('c1', INVOICE, 1)]), [kept({})], NAMES, true).filter(({ id }) => id === 'o1')).toHaveLength(1)
  })

  test('of a rule, a helper and a piece of know-how stand between them, in the order in which they began', () => {
    const steps = all([began('c1', { kind: 'rule', id: 'limit' }, 1), ended('c1', { kind: 'rule', id: 'limit' }, 9), ended('c2', { kind: 'helper', id: 'writer' }, 4), ended('c3', { kind: 'skill', id: 'letters' }, 2, { state: 'not_done' })])
    expect(toolParts(steps, [], NAMES, true).map(({ tool, state }) => [tool.kind, state])).toEqual([['rule', 'read'], ['skill', 'not_done'], ['helper', 'read']])
  })
})
