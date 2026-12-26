import { MemoryHiddenValues } from '@nexgile/agent-runtime/content-checks'
import { CONTENT_KINDS } from '@nexgile/agent-runtime/contracts'
import { lettersIn, MISFIT, named, ownValues, RECORDING_FORMAT, type AskedOfModel, type AskedOfSystem, type RecordedCall, type Recording } from '@nexgile/agent-spec/recording'
import { describe, expect, test } from 'bun:test'
import { Player } from '../player.ts'
import { stepOf } from '../tape.ts'

const INPUT = { invoiceId: 'INV-1' }
const model: AskedOfModel = { role: 'main', instructions: 'i', tools: 't', messages: [{ role: 'user', digest: 'letter' }] }
const second: AskedOfModel = { ...model, messages: [...model.messages, { role: 'assistant', digest: 'asks' }, { role: 'tool', by: 'get-invoice', digest: 'paid' }] }
const system: AskedOfSystem = { connection: 'ledgerly', operation: { method: 'GET', path: '/invoices' }, input: { invoiceId: 'INV-1', amount: '900.00' } }
const said = (text: string) => ({ kind: 'answer', message: { role: 'assistant', text } })
const place = (step: string, root = 'r1') => ({ root, step, own: ownValues({ id: root, caseId: 'c1', at: '2027-01-01T00:00:00.000Z' }) })

function player(...calls: RecordedCall[]): Player {
  const recording: Recording = {
    format: RECORDING_FORMAT, package: { name: 'refund', version: '1' }, settings: { time_zone: 'UTC' },
    runs: [{ workflow: 'refund', at: '2026-12-25T09:04:12.106Z', started_by: null, input: INPUT, calls, people: [], events: [], steps: [], result: 'done', output: null }],
  }
  const made = new Player(recording)
  made.begins({ run: 'r1', workflow: 'refund', input: INPUT })
  return made
}
const textOf = (answer: unknown): string => (answer as { message: { text: string } }).message.text

describe('the same question', () => {
  test('gets its answers one after the other, and then the last one again; a run beside it begins with the first', () => {
    const one = player({ step: 'read', kind: 'model', asked: model, answer: said('first') }, { step: 'read', kind: 'model', asked: model, answer: said('second') })
    one.begins({ run: 'r2', workflow: 'refund', input: { ...INPUT } })
    expect(['r1', 'r1', 'r1', 'r2'].map((root) => textOf(one.askModel(place('read', root), structuredClone(model), '')))).toEqual(['first', 'second', 'second', 'first'])
  })

  test('is found first at its own step, and else at one with another name', () => {
    const one = player({ step: 'a', kind: 'model', asked: model, answer: said('of a') }, { step: 'b', kind: 'model', asked: model, answer: said('of b') })
    expect(['b', 'a', 'renamed'].map((step) => textOf(one.askModel(place(step), model, '')))).toEqual(['of b', 'of a', 'of b'])
  })

  test('has the ids and the letters of the run that asks in its answer', () => {
    const one = player({ step: 'read', kind: 'model', asked: model, answer: said('Case ${run.caseId}: charge [card 1 ${letters}]') }, { step: 'invoice', kind: 'read', asked: system, answer: { kind: 'done', output: { ref: '${run.id}' } } })
    const sign = '[card 1 bcdfg]'
    expect(textOf(one.askModel(place('read'), model, `The letter says ${sign}`))).toBe(`Case c1: charge ${sign}`)
    expect(one.askSystem(place('invoice'), 'read', system, '')).toEqual({ kind: 'done', output: { ref: 'r1' } } as never)
  })

  test('the most that a call can cost is that of then, and one that is not there leaves the word to the call itself', () => {
    const one = player({ step: 'read', kind: 'cost', asked: model, answer: { kind: 'cost', usd: '0.02' } })
    expect(one.costOf(place('read'), model)).toEqual({ kind: 'cost', usd: '0.02' })
    expect(one.costOf(place('read'), second)).toEqual({ kind: 'cost', usd: '0' })
  })
})

describe('without an answer', () => {
  const calls: RecordedCall[] = [
    { step: 'read', kind: 'model', asked: model, answer: said('1') }, { step: 'read', kind: 'model', asked: second, answer: said('2') },
    { step: 'invoice', kind: 'read', asked: system, answer: { kind: 'done' } },
  ]
  const whyModel = (asked: AskedOfModel, step = 'read'): string => {
    const answer = player(...calls).askModel(place(step), asked, '')
    expect(answer).toMatchObject({ kind: 'failed', code: 'not_set_up', costUsd: '0', tries: [] })
    return (answer as { message: string }).message
  }

  test.each<[string, AskedOfModel, string]>([
    ['the instructions', { ...model, instructions: 'x' }, 'the model gets something else now: its instructions, which the package writes.'],
    ['the tools', { ...model, tools: 'x', instructions: 'x' }, 'the model gets something else now: its instructions, which the package writes and its tools.'],
    ['the input', { ...model, messages: [{ role: 'user', digest: 'x' }] }, 'the model gets something else now: the input of the step.'],
    ['what a tool gave', { ...second, messages: [...second.messages.slice(0, 2), { role: 'tool', by: 'get-invoice', digest: 'open' }] }, 'the model gets something else now: what get-invoice gave it.'],
    ['one question more', { ...second, messages: [...second.messages, { role: 'assistant', digest: 'more' }] }, 'the model is asked more often than then.'],
    ['another role', { ...model, role: 'judge' }, 'the model for judge is asked now, and it was the one for main then.'],
  ])('the model is told apart by %s', (_, asked, why) => {
    expect(whyModel(asked)).toBe(`${MISFIT} At the step read, ${why}`)
  })

  test('a step that asked nobody then says so', () => {
    expect(whyModel({ ...model, instructions: 'x' }, 'other')).toBe(`${MISFIT} At the step other, no model was asked then.`)
  })

  test('a call of a system says which field is another one, or which call; a change is never done', () => {
    const one = player(...calls)
    expect(one.askSystem(place('invoice'), 'read', { ...system, input: { invoiceId: 'INV-1', amount: '950.00', note: 'x'.repeat(200) } }, '')).toEqual({
      kind: 'refused', code: 'no_replay', message: `${MISFIT} At the step invoice, the call has another input now: amount is "950.00" and was "900.00", note is "${'x'.repeat(78)}… and was nothing.`,
    })
    expect(one.askSystem(place('invoice'), 'read', { ...system, operation: { method: 'GET', path: '/v2/invoices' } }, '')).toMatchObject({ message: expect.stringContaining('the call is another one now: {"connection":"ledgerly","method":"GET","path":"/v2/invoices"} and not {"connection":"ledgerly","method":"GET","path":"/invoices"}') })
    expect(one.askSystem(place('invoice'), 'write', system, '')).toEqual({ kind: 'refused', code: 'no_replay', message: `${MISFIT} At the step invoice, nothing was changed then.` })
    expect(one.askFunction(place('sum'), system, '')).toEqual({ kind: 'failed', code: 'no_replay', message: `${MISFIT} At the step sum, no function was called then.`, again: false })
  })

  test('a run with another input is not in the recording', () => {
    const one = player(...calls)
    one.begins({ run: 'r9', workflow: 'refund', input: { invoiceId: 'INV-9' } })
    expect(one.askSystem(place('invoice', 'r9'), 'read', system, '')).toMatchObject({ kind: 'refused', message: `${MISFIT} It has no run with this input.` })
  })
})

test('every sign that the Runtime puts in place of a hidden value is known to a recording', async () => {
  const signs = await new MemoryHiddenValues().signsFor({ areaId: 'a', caseId: 'c' }, CONTENT_KINDS.map((kind) => ({ kind, key: kind, value: 'x' })))
  const letters = new Set(signs.map(lettersIn))
  expect([letters.size, letters.has(null)]).toEqual([1, false])
  expect(named(signs, {}).every((sign) => /^\[[a-z]+ 1 \$\{letters\}\]$/.test(sign))).toBe(true)
})

test('the parts of a step belong to it', () => {
  const steps = (...keys: string[]) => keys.map(stepOf)
  expect(steps('book', 'book/3', 'book/3@end', 'read/model-2', 'read/2/attempt-3/tool-1', 'book/approval-1', 'ask/again-2@end', 'model-1', 'read/2/1')).toEqual(['book', 'book/3', 'book/3', 'read', 'read/2', 'book', 'ask', 'model-1', 'read/2/1'])
  expect(steps('read/tool-3/after-stop-1', 'read/2/tool-3/approval-1/after-away-2', 'read/source-1-2', 'read/model-1/content', 'tell/2/back-1/attempt-2/model-1')).toEqual(['read', 'read/2', 'read', 'read', 'tell/2/back-1'])
  // a helper has a step of its own, also after its agent began anew, and whatever its name is
  expect(steps('work/clerk/1/model-2/again-2', 'work/2/attempt-2/clerk/1/tool-1/approval-1', 'work/attempt-2/clerk/12@asked', 'work/model-1/3/model-1', 'work/back-1/clerk/1/tool-1/after-stop-1')).toEqual([
    'work/clerk/1', 'work/2/attempt-2/clerk/1', 'work/attempt-2/clerk/12', 'work/model-1/3', 'work/back-1/clerk/1',
  ])
})
