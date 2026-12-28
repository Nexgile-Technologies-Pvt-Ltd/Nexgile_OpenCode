/** A test of a try that began in the middle (STU-10) begins at the beginning: what the tries before it did, as far as it was taken over, belongs to it. */
import { describe, expect, test } from 'bun:test'
import type { Step } from '@nexgile/agent-spec/schema'
import { testOf } from '../as-test'
import type { SeenTry } from '../try-store'
import { wholeTry } from '../whole-try'
import { AT, DONE, INPUT, LATER, MODEL, question, REFUND, said, seen, step, tried } from './made-up'

const ids = { first: '00000000-0000-4000-8000-00000000a001', second: '00000000-0000-4000-8000-00000000a002', third: '00000000-0000-4000-8000-00000000a003' }
const ask = (id: string) => ({ id, title: id, kind: 'ask' }) as unknown as Step
const book = (id: string) => ({ id, title: id, kind: 'action' }) as unknown as Step
/** A question for each item, a workflow of its own, two branches, and the end. */
const model = {
  ...MODEL,
  workflows: { ...MODEL.workflows, refund: { ...MODEL.workflows.refund!, steps: [
    { id: 'items', title: 'items', kind: 'each', items: '', at_once: 2, max: 5, steps: [ask('ask-item')] }, { id: 'pay', title: 'pay', kind: 'workflow', workflow: 'other' },
    { id: 'ways', title: 'ways', kind: 'choose', branches: [{ id: 'one', title: 'one', when: 'true', steps: [ask('ask-way')] }] }, book('book'), ask('ask-last'),
  ] as unknown as Step[] } },
} as typeof MODEL
const asked = (key: string, id = key) => step({ key, id, kind: 'ask', asks: [question({}, {}, { id: key, role: 'finance-lead', state: 'answered' })] })
const taken = (key: string) => step({ key, state: 'taken_over', startedAt: null, endedAt: null })
const booked = (key: string) => step({ key, id: 'book', kind: 'action', tools: [{ key, kind: 'action', id: 'book-refund', input: { value: {} }, state: 'done', output: null, problem: null }] })
/** Each request has an id of its own, also when a later try asks the same again. */
const one = (id: keyof typeof ids, from: { tryId: string | null; step: string } | null, steps: SeenTry['steps'], ...keys: string[]): SeenTry => seen({
  try: tried({ ...DONE, id: ids[id], from, startedAt: id === 'first' ? AT : LATER }),
  steps: steps.map((step) => ({ ...step, asks: step.asks.map((ask) => ({ ...ask, id: `${id} ${step.key}` })) })), said: keys.map((key, index) => said(index + 1, { do: 'answer', ask: `${id} ${key}`, answer: { note: `${key}-${id}` } })),
})

const first = one('first', null, [asked('ask-item/2', 'ask-item'), asked('ask-item/1', 'ask-item'), step({ key: 'items' }), asked('pay>ask-inner', 'ask-inner'), booked('pay>book'), step({ key: 'pay' }), asked('ask-way'), step({ key: 'ways' }), booked('book'), asked('ask-last')], 'ask-item/2', 'ask-item/1', 'pay>ask-inner', 'ask-way', 'ask-last')
const second = one('second', { tryId: ids.first, step: 'ways' }, [taken('items'), taken('pay'), asked('ask-way'), step({ key: 'ways' }), booked('book'), asked('ask-last')], 'ask-way', 'ask-last')
const third = one('third', { tryId: ids.second, step: 'ask-last' }, [taken('items'), taken('pay'), taken('ways'), taken('ask-way'), taken('book'), asked('ask-last')], 'ask-last')
const reads = (...tries: SeenTry[]) => {
  const read: string[] = []
  return { read, by: async (id: string) => { read.push(id); return tries.find(({ try: { id: known } }) => known === id) ?? null } }
}
const keysOf = ({ steps }: SeenTry) => steps.map(({ key }) => key)

describe('a try with what it took over', () => {
  test('one that began at the beginning is as it is, and nothing is read', async () => {
    const { read, by } = reads()
    expect(await wholeTry(first, model, by)).toEqual({ seen: first, isComplete: true })
    expect(read).toEqual([])
  })

  test('has the steps of the try before it that it took over, with all inside of them, and its own for the rest', async () => {
    const { read, by } = reads(first)
    const { seen: whole, isComplete } = await wholeTry(second, model, by)
    expect(isComplete).toBe(true)
    expect(read).toEqual([ids.first])
    expect(keysOf(whole)).toEqual(['ask-item/2', 'ask-item/1', 'items', 'pay>ask-inner', 'pay>book', 'pay', 'ask-way', 'ways', 'book', 'ask-last'])
    expect(whole.steps.slice(-4)).toEqual(second.steps.slice(-4))
    // the clock of a test begins with the first step
    expect(whole.try).toEqual({ ...second.try, startedAt: AT })
  })

  test('also through several tries, each with the part that is from it', async () => {
    const { read, by } = reads(first, second)
    const { seen: whole, isComplete } = await wholeTry(third, model, by)
    expect([isComplete, read]).toEqual([true, [ids.second, ids.first]])
    expect(keysOf(whole)).toEqual(['ask-item/2', 'ask-item/1', 'items', 'pay>ask-inner', 'pay>book', 'pay', 'ask-way', 'ways', 'book', 'ask-last'])
    expect(whole.steps.find(({ key }) => key === 'ask-way')).toBe(second.steps[2]!)
    expect(whole.steps.at(-1)).toBe(third.steps.at(-1)!)
  })

  test('says that something is missing when one of them is gone, however far back', async () => {
    const gone = { ...second, try: { ...second.try, from: { tryId: null, step: 'ways' } } }
    expect(await wholeTry(gone, model, reads(first).by)).toEqual({ seen: gone, isComplete: false })
    const { seen: whole, isComplete } = await wholeTry(third, model, reads(second).by)
    expect(isComplete).toBe(false)
    expect(keysOf(whole)).toEqual(['items', 'pay', 'ask-way', 'ways', 'book', 'ask-last'])
  })

  test('of a workflow that the package does not have any more, or an agent alone: by the names of the steps', async () => {
    for (const start of [{ kind: 'workflow' as const, id: 'gone' }, { kind: 'agent' as const, id: 'constructor' }]) {
      const again = { ...second, try: { ...second.try, start }, steps: [taken('pay'), ...second.steps.slice(2)] }
      expect(keysOf((await wholeTry(again, model, reads(first).by)).seen)).toEqual(['pay>ask-inner', 'pay>book', 'pay', 'ask-way', 'ways', 'book', 'ask-last'])
    }
  })

  test('a helper with the name of a later step takes nothing over for it', async () => {
    const helped = [step({ key: 'items', kind: 'agent' }), step({ key: 'items/book/1', id: 'book', kind: 'agent' }), booked('book')]
    const again = { ...second, steps: [taken('items'), { ...taken('items/book/1'), id: 'book' }, booked('book')] }
    const { seen: whole } = await wholeTry(again, model, reads({ ...first, steps: helped }).by)
    expect(keysOf(whole)).toEqual(['items', 'items/book/1', 'book'])
    expect(whole.steps.at(-1)).toBe(again.steps.at(-1)!)
  })

  test('its test has each answer once and in its place, and all that was done', async () => {
    const { seen: whole } = await wholeTry(third, model, reads(first, second).by)
    const made = testOf({ model, files: REFUND.package.files }, whole, { input: INPUT, files: [] }, 'Whole', () => null)
    if (!made.text.ok) throw new Error(made.text.problem)
    expect([...made.text.text.matchAll(/step: (\S+)|note: (\S+) |times: (\d)|at: (\S+)/g)].map(([, ...parts]) => parts.find((part) => part !== undefined))).toEqual([
      AT.replace('.000Z', 'Z'), 'ask-item', 'ask-item/1-first', 'ask-item', 'ask-item/2-first', 'ask-inner', 'pay>ask-inner-first', 'ask-way', 'ask-way-second', 'ask-last', 'ask-last-third', '2',
    ])
    expect(made.hasInnerAnswers).toBe(true)
  })
})
