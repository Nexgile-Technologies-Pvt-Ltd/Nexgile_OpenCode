import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '../../../schema/package.ts'
import { TestSchema, type PackageTest } from '../../../schema/tests.ts'
import { choicesOfRun, endOfRun, type EndOfRun, inputToShow, isAsItCame, problemOfEnd, sameEnd, withRight } from '../right.ts'

const pkg = {
  agents: {}, rules: {},
  workflows: { refund: { id: 'refund', title: 'Refund', input: { type: 'object', properties: { letter: { type: 'string', title: 'Letter' } } }, steps: [{ id: 'paid', kind: 'end', title: 'Paid', result: 'paid' }, { id: 'refused', kind: 'end', title: 'Refused', result: 'refused' }] } },
  actions: { 'pay-refund': { id: 'pay-refund', title: 'Pay a refund', input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal', title: 'Amount' }, pieces: { type: 'integer' } } } }, 'write-letter': { id: 'write-letter', title: 'Write a letter', input: { type: 'object', properties: {} } } },
} as unknown as AgentPackage
const run = (over: Partial<PackageTest['expect']> = {}): PackageTest => TestSchema.parse({
  id: 'case-1', title: 'A refund', workflow: 'refund', input: { letter: 'I sent back 1.200 screws.' }, recorded: [{ action: 'pay-refund', with: { pieces: 1 }, gave: {} }],
  expect: { result: 'paid', state: 'done', actions: [{ action: 'pay-refund', times: 1, with: { pieces: 1 } }, { action: 'write-letter', times: 2 }], kept: [{ name: 'open-cases', has: ['a'] }], ...over },
})
const came: EndOfRun = { result: 'paid', actions: [{ action: 'pay-refund', times: 1, with: { pieces: 1 } }, { action: 'write-letter', times: 2 }] }

describe('what came out, and what would have been right', () => {
  test('a run says how it ended and what it did', () => {
    expect(endOfRun(run())).toEqual(came)
    expect(endOfRun(run({ result: undefined, state: 'failed', actions: undefined }))).toEqual({ state: 'failed' })
  })

  test('when it was right, the test stays as it came, in whatever order that is said', () => {
    const one = run()
    for (const right of [came, { ...came, actions: came.actions!.toReversed() }, { ...came, text: '' }, { ...came, actions: [...came.actions!, { action: 'delete', times: 0 }] }]) {
      expect(isAsItCame(came, right)).toBe(true)
      expect(withRight(one, right)).toBe(one)
    }
    expect(isAsItCame(came, { ...came, text: 'x' })).toBe(false)
    expect(sameEnd({ state: 'failed' }, {})).toBe(false)
  })

  test('something else was right: the test expects that, and what is not named must not happen', () => {
    const right: EndOfRun = { result: 'refused', actions: [{ action: 'pay-refund', times: 0, with: { pieces: 1 } }], text: 'Ask for a photo first.' }
    const next = TestSchema.parse(withRight(run(), right))
    expect(next).toMatchObject({ id: 'case-1', description: 'Ask for a photo first.', input: run().input, recorded: run().recorded })
    expect(next.expect).toEqual({ result: 'refused', state: 'done', actions: [{ action: 'pay-refund', times: 0 }, { action: 'write-letter', times: 0 }], kept: [{ name: 'open-cases', has: ['a'] }] })
    expect(withRight(run(), { ...came, actions: [{ action: 'pay-refund', times: 1, with: { pieces: 1_200 } }, { action: 'write-letter', times: 2 }] }).expect).toMatchObject({ result: 'paid', actions: [{ with: { pieces: 1_200 } }, { times: 2 }] })
    expect(withRight(run(), { state: 'failed' }).expect).toMatchObject({ state: 'failed', actions: [{ times: 0 }, { times: 0 }] })
  })

  test('whatever was right, the judges of every test look where they looked', () => {
    const judges = [{ judge: 'polite', of: '${steps.write.output.letter}' }]
    for (const right of [{ result: 'refused' }, { ...came, text: 'Says that it is sorry.' }] satisfies EndOfRun[]) expect(TestSchema.parse(withRight(run({ judges }), right)).expect.judges).toEqual(judges)
  })

  test('only its words were wrong: a model looks at them', () => {
    const next = TestSchema.parse(withRight(run(), { ...came, text: `Says that it is sorry. ${'x'.repeat(5_000)}`.slice(0, 1_000) }))
    expect(next.expect).toMatchObject({ result: 'paid', state: 'done', actions: came.actions! })
    expect(next.expect.judge).toHaveLength(1)
    expect(next.expect.judge![0]).toContain('Says that it is sorry.')
    expect(next.expect.judge![0]!.length).toBeLessThanOrEqual(1_000)
  })
})

test('an end that no test of the package can expect is refused with a sentence', () => {
  const of = (right: EndOfRun, test = run()) => problemOfEnd(pkg, test, right)
  expect(of(came)).toBeNull()
  expect(of({ result: 'refused' })).toBeNull()
  expect(of({ text: 'Another tone.' })).toBeNull()
  expect(of({})).toContain('Say what would have been right')
  expect(of({ result: 'lost' })).toBe('This workflow has no result "lost".')
  expect(of({ actions: [{ action: 'delete', times: 1 }] })).toBe('The package has no action "delete".')
  expect(of({ actions: [{ action: 'pay-refund', times: 1, with: { amount: 'much' } }] })).toStartWith('"Amount" of "Pay a refund": ')
  expect(of({ actions: [{ action: 'pay-refund', times: 1, with: { colour: 'red' } }] })).toBe('The action "Pay a refund" has no field "colour".')
  // what the run did with an older package is possible, also when this one does not know it any more
  const old = run({ result: 'gone', actions: [{ action: 'old-action', times: 1 }, { action: 'pay-refund', times: 1, with: { euro: '5' } }] })
  expect(of(endOfRun(old), old)).toBeNull()
  expect(problemOfEnd({ ...pkg, workflows: {} }, run(), came)).toBeNull()
})

test('what can be chosen for a run', () => {
  expect(choicesOfRun(pkg, 'refund')).toMatchObject({ title: 'Refund', input: [{ id: 'letter', title: 'Letter' }], results: ['paid', 'refused'], actions: [{ id: 'pay-refund', fields: [{ id: 'amount', type: 'decimal' }, { id: 'pieces', type: 'integer' }] }, { id: 'write-letter', fields: [] }] })
  expect(choicesOfRun(pkg, 'gone')).toBeNull()
})

test('a long input is shown in part', () => {
  const input = { letter: 'é'.repeat(30_000), list: [{ a: 'b'.repeat(25_000) }], amount: '1.00', count: 3 }
  expect(inputToShow(input, 1_000_000)).toMatchObject({ isCut: true, input: { letter: `${'é'.repeat(20_000)}…`, amount: '1.00', count: 3 } })
  expect(inputToShow({ letter: 'short' }, 1_000)).toEqual({ isCut: false, input: { letter: 'short' } })
  expect(JSON.stringify(inputToShow(input, 5_000)).length).toBeLessThan(5_100)
  expect(inputToShow(input, 10)).toEqual({ isCut: true, input: {} })
})
