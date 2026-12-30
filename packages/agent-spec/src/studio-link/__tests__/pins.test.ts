/** FLW-10: which answers can be pinned in a try, and what a step is called there. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { mayBePinned, PIN_LIMITS, placeOfKey, problemOfPin, readOrder, stepAtPlace, TryPins } from '@nexgile/agent-spec/studio-link'
import fifth from './messages-5.json'

const EXAMPLE = join(import.meta.dir, '../../../fixtures/v1/refund')

const amount = { type: 'object', properties: { amount: { type: 'string', format: 'decimal' } }, required: ['amount'] }
const letter = { type: 'object', properties: { letter: { type: 'string', format: 'file' } } }
const pkg = {
  agents: { reader: { output: amount } },
  reads: {
    invoices: { output: { type: 'array', items: amount }, call: { list: 'invoices' } },
    terms: { output: { type: 'array', items: amount }, call: { search: '${input.words}' } },
    letters: { output: letter, call: { list: 'letters' } },
  },
  rules: { decide: { output: amount } },
  actions: {},
  workflows: {
    refund: {
      steps: [
        { id: 'read', kind: 'agent', agent: 'reader' },
        { id: 'all', kind: 'each', items: '${input.all}', max: 5, steps: [{ id: 'check', kind: 'rule', rule: 'decide' }, { id: 'twice', kind: 'repeat', max: 2, steps: [{ id: 'deep', kind: 'data' }] }], on_failure: { steps: [{ id: 'after', kind: 'data' }], then: 'stop' } },
        { id: 'ask', kind: 'ask', form: [{ id: 'reason', title: 'Why', kind: 'text' }] },
        { id: 'pay', kind: 'workflow', workflow: 'pay' },
        { id: 'pause', kind: 'wait', time: '1 d' },
      ],
      on_failure: { steps: [{ id: 'sorry', kind: 'read', read: 'letters' }] },
    },
    pay: { steps: [{ id: 'book', kind: 'action', action: 'book' }, { id: 'look', kind: 'read', read: 'invoices' }] },
  },
} as unknown as AgentPackage

const whyNot = (place: string, output: unknown = { amount: '1.00' }) => problemOfPin(pkg, 'refund', { step: place, output: output as never })?.why ?? null

describe('a step', () => {
  test('is found by its place: in loops with its rounds, and in the workflow that another step starts', () => {
    const idOf = (place: string) => stepAtPlace(pkg.workflows, 'refund', place)?.id ?? null
    expect(['read', 'all/check', 'check/0', 'twice/3', 'deep/3/1', 'after', 'pay>look', 'sorry'].map(idOf)).toEqual(['read', null, 'check', 'twice', 'deep', 'after', 'look', 'sorry'])
    // a round too many or too few, a name that is none, a way through a step that starts nothing
    for (const wrong of ['read/0', 'check', 'check/0/1', 'check/x', 'deep/3', 'nothing', '', 'read>look', 'pay>nothing', 'pay>look>look', '>', 'constructor']) expect([wrong, idOf(wrong)]).toEqual([wrong, null])
    expect(stepAtPlace(pkg.workflows, 'nothing', 'read')).toBeNull()
  })

  test('has the same place however often it was done again', () => {
    expect(['book', 'read/back-1', 'check/2/back-3', 'pay/back-1>look/back-2', 'back-1'].map(placeOfKey)).toEqual(['book', 'read', 'check/2', 'pay>look', 'back-1'])
  })

  test('that changes something has no pin, nor one that gives nothing', () => {
    expect(whyNot('pay>book')).toBe('changes')
    expect(whyNot('pause')).toBe('changes')
    expect((['action', 'remember', 'keep-in-knowledge', 'choose', 'parallel', 'end', 'wait'] as const).filter((kind) => mayBePinned({ kind }))).toEqual([])
    expect(mayBePinned({ kind: 'wait', event: 'paid' })).toBe(true)
  })

  test('takes an answer in the shape that the draft says now, and says where another one does not fit', () => {
    expect(['read', 'check/0'].map((place) => whyNot(place))).toEqual([null, null])
    expect(whyNot('ask', { reason: 'late' })).toBeNull()
    // the steps inside of it make its shape
    expect(['pay', 'all', 'deep/0/0'].map((place) => whyNot(place, ['x']))).toEqual([null, null, null])
    expect(problemOfPin(pkg, 'refund', { step: 'read', output: { total: '1.00' } })).toMatchObject({ why: 'shape', problems: [{ path: ['amount'] }, { path: ['total'] }] })
    expect(whyNot('nothing')).toBe('gone')
    // a try of one agent alone has no steps of a workflow
    expect(problemOfPin(pkg, null, { step: 'read', output: { amount: '1.00' } })).toEqual({ why: 'gone' })
  })
})

test('a read of a system takes an answer, without a file in it and not one of documents, whose sources stand beside it', () => {
  const why = (read: string, output: unknown) => problemOfPin(pkg, null, { read, output: output as never })?.why ?? null
  expect(why('invoices', [{ amount: '1.00' }])).toBeNull()
  expect([why('invoices', { amount: '1.00' }), why('terms', []), why('letters', { letter: '0194b6a2-0000-7000-8000-0000000000f1' }), why('letters', { letter: null }), why('nothing', []), why('constructor', [])]).toEqual(['shape', 'documents', 'file', 'shape', 'gone', 'gone'])
})

test('they come with the order of a try, the messages of the number 5', () => {
  expect(readOrder(fifth.order)).toEqual({ id: fifth.order.id, order: fifth.order as never })
  const { pins } = fifth.order
  for (const wrong of [{ ...pins, actions: [] }, { steps: pins.steps }, { ...pins, steps: [{ step: '', output: 1 }] }, { ...pins, reads: [{ read: 'List invoices', output: [] }] }, { ...pins, steps: Array.from({ length: PIN_LIMITS.count + 1 }, () => pins.steps[0]) }]) {
    const read = TryPins.safeParse(wrong)
    expect([Object.keys(wrong), read.success && !Object.hasOwn(read.data, 'actions')]).toEqual([Object.keys(wrong), 'actions' in wrong])
  }
})

test('no package has a place for one: the check refuses it with the reason, at a step, in a file of its own and anywhere else', () => {
  const files = new Map<string, Uint8Array>([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((path) => [path.replaceAll('\\', '/'), readFileSync(join(EXAMPLE, path))]))
  const text = new TextDecoder().decode(files.get('workflows/refund.yaml'))
  const at = text.search(/\n {4}kind: /)
  const says = (path: string, content: string) => {
    const result = readPackage(new Map([...files, [path, new TextEncoder().encode(content)]]))
    return result.ok ? [] : result.problems.map(({ file, message }) => [file, message])
  }
  expect([at > 0, says('workflows/refund.yaml', text)]).toEqual([true, []])
  for (const name of ['pin', 'pins', 'pinned']) {
    expect(says('workflows/refund.yaml', `${text.slice(0, at)}\n    ${name}: { amount: "1.00" }${text.slice(at)}`)).toEqual([['workflows/refund.yaml', `There is no field "${name}" here. An answer is pinned in a try in Studio, and never in a package: a release always asks.`]])
  }
  expect(says('pins.yaml', 'steps: {}')).toEqual([['pins.yaml', expect.stringContaining('A package has no file here.')]])
})
