/** A test made from a try answers in the place of the other packages, as they did in the try (docs/agents/other-packages.md#tests). */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import { testOf } from '../as-test'
import { DONE, REFUND, seen, step, tried } from './made-up'

const folder = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1/new-offer')
const files = new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).map((path) => [relative(folder, path).split(sep).join('/'), new Uint8Array(readFileSync(path))] as const))
const read = readPackage(files)
if (!read.ok) throw new Error(read.problems[0]!.message)
const OFFER = { model: read.package.model, files }

const INPUT = { enquiryId: 'E-1', customerId: 'C-1', total: '7200.00', wishes: 'Twelve oak tables.' }
const CHECK = { package: 'credit-check', workflow: 'check-customer' }
const EXPERT = { package: 'credit-check', agent: 'credit-expert' }
const value = (value: unknown) => ({ value })
const checked = (more: Partial<TryStep> = {}) => step({ key: 'check-customer', kind: 'workflow', input: value({ customerId: 'C-1', amount: '7200.00' }), output: value({ onAccount: false }), ...more })
const asked = (key: string, question: string, more: Partial<TryStep> = {}) =>
  step({ key, id: 'credit-check/credit-expert', kind: 'agent', input: value({ customerId: 'C-1', question }), output: value({ why: 'Two of the last ten payments came late.' }), ...more })
const start = { kind: 'workflow', id: 'new-offer' }

/** The file as somebody reads it, and what stands in it for the check of the whole package. */
function made(steps: TryStep[], state: 'done' | 'failed' = 'done', of = OFFER) {
  const { path, text } = testOf(of, seen({ try: tried({ ...DONE, state, start }), steps, said: [] }), { input: INPUT, files: [] }, 'An offer', () => null)
  if (!text.ok) throw new Error(text.problem)
  const whole = readPackage(new Map([...of.files, [path, new TextEncoder().encode(text.text)]]))
  if (!whole.ok) throw new Error(whole.problems[0]!.message)
  return { text: text.text, others: whole.package.model.tests['an-offer']!.others }
}

describe('a test made from a try', () => {
  test('has the answers of the flow and of the agent of the other package, and a question only when somebody else worded it', () => {
    const { others, text } = made([checked(), step({ key: 'write', kind: 'agent' }), asked('write/credit-expert/1', 'Why does this customer pay first?')])
    expect(others).toEqual([
      { ...CHECK, with: { customerId: 'C-1', amount: '7200.00' }, gave: { onAccount: false } },
      // the agent asks in other words each time
      { ...EXPERT, with: { customerId: 'C-1' }, gave: { why: 'Two of the last ten payments came late.' } },
    ])
    expect(text).toStartWith('# Made from a try in Studio. Before it can pass, say in "start" what the business systems hold')
    expect(text).toContain('\n# "others" holds what flows and agents of other packages answered. None of them works in this test.\n# Then look at "expect"')
  })

  test('has a failure in the words of the try, and an answer that came after one counts more', () => {
    const problem = { code: 'budget_used_up', message: 'The budget of this case is used up.' }
    expect(made([checked({ state: 'failed', output: null, problem })], 'failed').others).toEqual([{ ...CHECK, with: { customerId: 'C-1', amount: '7200.00' }, refused: problem }])
    const twice = [asked('write/credit-expert/1', 'Why?', { state: 'failed', output: null, problem }), asked('write/credit-expert/2', 'Why?'), asked('write/credit-expert/3', 'Why?', { state: 'failed', output: null, problem })]
    expect(made(twice).others).toEqual([{ ...EXPERT, with: { customerId: 'C-1', question: 'Why?' }, gave: { why: 'Two of the last ten payments came late.' } }])
  })

  test('puts the answer first that asks for more, and leaves out what was too long to be shown whole or did not end', () => {
    const { others } = made([
      asked('write/credit-expert/1', 'What about the last invoice?'), asked('write/credit-expert/2', 'C-1', { output: value({ why: 'It is new.' }) }),
      checked({ output: { cut: '{"onAccount":', bytes: 90_000 } }), checked({ key: 'check-customer/back-1', state: 'canceled', output: null }),
    ])
    expect(others).toEqual([{ ...EXPERT, with: { customerId: 'C-1', question: 'C-1' }, gave: { why: 'It is new.' } }, { ...EXPERT, with: { customerId: 'C-1' }, gave: { why: 'Two of the last ten payments came late.' } }])
  })

  test('says nothing of others when the package asks none, and nothing of business systems when it has none', () => {
    const own = testOf(REFUND.package, seen({ try: tried(DONE), steps: [step({ key: 'ask-clerk/clerk/1', id: 'clerk', kind: 'agent', input: value({ letter: 'Broken.' }), output: value({ says: 'Pay.' }) })], said: [] }), { input: {}, files: [] }, 'Mine', () => null)
    expect(own.text.ok && own.text.text).not.toContain('others')
    const { connections: _, ...model } = OFFER.model
    const bare = testOf({ model, files }, seen({ try: tried({ ...DONE, start }), steps: [checked()], said: [] }), { input: INPUT, files: [] }, 'Mine', () => null)
    expect(bare.text.ok && bare.text.text).toStartWith('# Made from a try in Studio.\n# "others" holds what flows and agents of other packages answered.')
  })
})
