/** What a run that ended in the middle has not done any more, for each form of a workflow in which an action can stand. How far a step came, the store says (`run-left.integration.ts`). */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage, Workflow } from '@nexgile/agent-spec/schema'
import type { PlacesOfStep } from '@nexgile/agent-runtime/store'
import { notDone, stepsToAsk } from '../not-done.ts'

const step = (id: string, kind: string, more: object = {}) => ({ id, title: `The ${id}`, kind, ...more })
const book = step('book', 'action', { action: 'book-refund' })
const mail = step('mail', 'action', { action: 'send-mail' })
const look = step('look', 'read', { read: 'get-invoice' })
const workflow = (steps: object[], more: object = {}) => ({ id: 'refund', title: 'Refund', steps, ...more }) as unknown as Workflow
const pack = (steps: object[], others: Record<string, object[]> = {}) =>
  ({
    agents: { writer: { mode: 'act' }, reader: { mode: 'read' } },
    workflows: { refund: workflow(steps), ...Object.fromEntries(Object.entries(others).map(([id, inside]) => [id, { ...workflow(inside), id }])) },
  }) as unknown as AgentPackage

const at = (one: string, begun = 1, over = begun, more: Partial<PlacesOfStep> = {}): PlacesOfStep => ({ step: one, begun, over, failed: 0, items: 0, branches: [], ...more })
const left = (steps: object[], places: PlacesOfStep[], others?: Record<string, object[]>, more?: object): string[] => {
  const all = pack(steps, others)
  return notDone(all, workflow(steps, more), places).map(({ step: id, state, isPossible, items }) => [id, state, ...(isPossible ? ['possible'] : []), ...(items ? [`${items.left} of ${items.of}`] : [])].join(' '))
}

describe('one after the other', () => {
  const steps = [look, book, mail]
  test('what did not begin is missing, and what only reads is not named', () => {
    expect(left(steps, [])).toEqual(['book not_begun', 'mail not_begun'])
    expect(left(steps, [at('look'), at('book')])).toEqual(['mail not_begun'])
    expect(left(steps, [at('book'), at('mail')])).toEqual([])
  })
  test('what was broken off or has failed is missing too, with its word', () => {
    expect(left(steps, [at('book', 1, 0)])).toEqual(['book not_finished', 'mail not_begun'])
    expect(left(steps, [at('book', 1, 0, { failed: 1 })])).toEqual(['book failed', 'mail not_begun'])
  })
  test('the title and what the step uses come along', () => {
    expect(notDone(pack(steps), workflow(steps), [at('book')])).toEqual([{ step: 'mail', title: 'The mail', kind: 'action', uses: 'send-mail', state: 'not_begun', isPossible: false, items: null }])
  })
  test('a step with a condition is only possible, once it has begun it is not', () => {
    expect(left([{ ...book, when: 'true' }, mail], [])).toEqual(['book not_begun possible', 'mail not_begun'])
    expect(left([{ ...book, when: 'true' }, mail], [at('book', 1, 0)])).toEqual(['book not_finished', 'mail not_begun'])
  })
  test('agents and workflows count when they may change something', () => {
    const more = [step('write', 'agent', { agent: 'writer' }), step('read', 'agent', { agent: 'reader' }), step('pay', 'workflow', { workflow: 'pay' }), step('count', 'workflow', { workflow: 'count' })]
    const others = { pay: [look, step('inner', 'workflow', { workflow: 'deep' })], deep: [book], count: [look] }
    expect(left(more, [], others)).toEqual(['write not_begun', 'pay not_begun'])
    expect(left(more, [at('write', 1, 0), at('read')], others)).toEqual(['write not_finished', 'pay not_begun'])
    // of another package, its own word counts
    const foreign = (changes: boolean) => [step('other', 'workflow', { package: 'shipping', workflow: 'send', expects: { changes } })]
    expect([left(foreign(true), []), left(foreign(false), [])]).toEqual([['other not_begun'], []])
  })
})

describe('the end of the workflow', () => {
  const end = step('enough', 'end', { result: 'refused' })
  test('an `end` says that nothing more comes', () => {
    expect(left([step('ask', 'choose', { branches: [{ id: 'no', title: 'No', steps: [end] }] }), book], [at('ask', 1, 1, { branches: ['no'] }), at('enough')])).toEqual([])
    expect(left([{ ...book, on_failure: { then: 'stop', steps: [end] } }, mail], [at('book', 1, 0, { failed: 1 }), at('enough')])).toEqual([])
  })
  test('one after the failure of the run does not, and what is done then is not missing', () => {
    const more = { on_failure: { steps: [step('tell', 'action', { action: 'send-mail' }), { ...end, id: 'over' }] } }
    expect(left([book, mail], [at('book', 1, 0, { failed: 1 }), at('over')], {}, more)).toEqual(['book failed', 'mail not_begun'])
    expect(left([{ ...book, on_failure: { then: 'stop', steps: [step('tell', 'action', { action: 'send-mail' })] } }, mail], [at('book', 1, 0, { failed: 1 })])).toEqual(['book failed', 'mail not_begun'])
  })
})

describe('branches', () => {
  const steps = [step('size', 'choose', { branches: [{ id: 'small', title: 'Small', steps: [book] }, { id: 'large', title: 'Large', steps: [mail] }], otherwise: { steps: [step('note', 'action', { action: 'send-mail' })] } })]
  test('before the choice all of them are possible', () => expect(left(steps, [])).toEqual(['book not_begun possible', 'mail not_begun possible', 'note not_begun possible']))
  test('after it only those of the branch that was taken', () => {
    expect(left(steps, [at('size', 1, 0, { branches: ['small'] })])).toEqual(['book not_begun'])
    expect(left(steps, [at('size', 1, 0, { branches: ['otherwise'] })])).toEqual(['note not_begun'])
    expect(left(steps, [at('size', 1, 1, { branches: ['small'] }), at('book')])).toEqual([])
  })
  test('of those that go on side by side, each one that is not over', () => {
    const both = [step('both', 'parallel', { branches: [{ id: 'a', title: 'A', steps: [book] }, { id: 'b', title: 'B', steps: [mail] }] })]
    expect(left(both, [at('both', 1, 0), at('book')])).toEqual(['mail not_begun'])
    expect(left(both, [])).toEqual(['book not_begun', 'mail not_begun'])
  })
})

describe('lists and rounds', () => {
  const each = (inside: object[]) => [step('all', 'each', { items: '${input.invoices}', steps: inside })]
  test('how many items are left', () => {
    expect(left(each([book]), [at('all', 1, 0, { items: 5 }), at('book', 3, 3)])).toEqual(['book partly 2 of 5'])
    expect(left(each([book]), [at('all', 1, 0, { items: 5 }), at('book', 4, 3)])).toEqual(['book partly 2 of 5'])
    expect(left(each([book]), [at('all', 1, 0, { items: 5 })])).toEqual(['book not_begun 5 of 5'])
    expect(left(each([book]), [])).toEqual(['book not_begun'])
  })
  test('nothing when the list is done, when every item of it is, and when it was empty', () => {
    expect(left(each([book]), [at('all', 1, 1, { items: 5 }), at('book', 5, 4, { failed: 1 })])).toEqual([])
    expect(left(each([book, look]), [at('all', 1, 0, { items: 5 }), at('book', 5, 5)])).toEqual([])
    expect(left([...each([book]), mail], [at('all', 1, 1, { items: 0 })])).toEqual(['mail not_begun'])
  })
  test('what not every item needs has no number', () => {
    const some = each([step('size', 'choose', { branches: [{ id: 'small', title: 'Small', steps: [book] }] })])
    expect(left(some, [at('all', 1, 0, { items: 5 }), at('size', 3, 3, { branches: ['small'] }), at('book', 2, 2)])).toEqual(['book partly possible'])
    expect(left(each([{ ...book, when: 'item.open' }]), [at('all', 1, 0, { items: 5 }), at('book', 3, 3)])).toEqual(['book partly possible 2 of 5'])
  })
  test('a list in a list, and rounds', () => {
    const inner = each([step('lines', 'each', { items: 'x', steps: [book] })])
    expect(left(inner, [at('all', 1, 0, { items: 2 }), at('lines', 1, 1, { items: 3 }), at('book', 3, 3)])).toEqual(['book partly'])
    const rounds = [step('again', 'repeat', { until: 'x', max: 3, steps: [book, mail] })]
    expect(left(rounds, [at('again', 1, 0), at('book', 2, 2), at('mail', 1, 1)])).toEqual([])
    expect(left(rounds, [at('again', 1, 0), at('book', 2, 1, { failed: 1 }), at('mail', 1, 1)])).toEqual(['book partly'])
  })
})

test('asked is for what can change something, for what stands around it, and for each end', () => {
  const steps = [look, step('all', 'each', { items: 'x', steps: [look, step('size', 'choose', { branches: [{ id: 'small', title: 'Small', steps: [book] }] })] }), step('over', 'end', { result: 'x' })]
  expect(stepsToAsk(pack(steps), workflow(steps)).sort()).toEqual(['all', 'book', 'over', 'size'])
})
