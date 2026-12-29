/** A conversation as a test of the package (QUA-4): what goes into it, and that the package with it is still sound. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { checkPackage } from '../../check/index.ts'
import { readPackage, writePackage } from '../../files/index.ts'
import type { AgentPackage, PackageTest } from '../../schema/index.ts'
import { type TalkMessage, type TalkReport, testOfTalk } from '../index.ts'

const read = readPackage(filesOf(join(import.meta.dir, '../../../fixtures/v1/talks')))
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const pkg = read.package.model as AgentPackage

const user = (text: string): TalkMessage => ({ by: 'user', text })
const agent = (text: string): TalkMessage => ({ by: 'agent', text })
const goal = (change: Partial<NonNullable<TalkReport['goal']>> = {}): TalkReport['goal'] => ({ question: 'Do they have it?', reached: true, wanted: true, reason: 'Yes.', ...change })
type Kept = Parameters<typeof testOfTalk>[1]
const talk = (wish: string, change: Partial<Kept> = {}): Kept => ({
  wish: { id: wish, title: '', refused: false }, messages: [user('paid?'), agent('Which one?'), user('INV-1'), agent('It is paid.')], goal: goal(), done: [], answers: [], result: 'good', ...change,
})
const NAME = { id: 'from-a-talk', title: 'From a conversation' }
const made = (kept: Kept): PackageTest => testOfTalk(pkg, kept, NAME)!
/** What the check says about the package with this test. */
const checked = (test: PackageTest): string[] => {
  const written = writePackage({ ...pkg, tests: { ...pkg.tests, [test.id]: test } })
  if (!written.ok) return written.problems.map(({ message }) => message)
  return checkPackage(written.files).findings.filter(({ file }) => file === `tests/${test.id}.yaml`).map(({ code, message }) => `${code}: ${message}`)
}

describe('a conversation as a test', () => {
  test('says the same messages again, with the same beginning, and asks what the round has asked', () => {
    const test = made(talk('is-it-paid'))
    expect(test).toEqual({
      ...NAME, agent: 'refunds', person: { account: 'mia', roles: ['role:employee'], name: 'Mia Member', email: 'mia.member@example.test' }, start: pkg.wishes['is-it-paid']!.start!, input: {}, talk: ['paid?', 'INV-1'],
      expect: { state: 'done', judge: ['Do they have it?'] },
    })
    expect(checked(test)).toEqual([])
  })

  test('one that went well does the same actions again, and of one that went wrong nobody knows what would have been right', () => {
    const action = 'book-refund'
    const never = { action: 'book-large-refund', times: 0 }
    const answers = [{ step: 'answer', by: 'role:employee', answer: 'yes' }, { of: 'a newer program' }]
    const good = made(talk('money-back', { done: [action, action], answers }))
    expect(good.expect.actions).toEqual([{ action, times: 2 }, never])
    expect(good.answers).toEqual([{ step: 'answer', by: 'role:employee', answer: 'yes' }])
    expect(checked(good)).toEqual([])
    expect(made(talk('money-back', { done: [action], result: 'not_good' })).expect.actions).toEqual([never])
    // an action that is not in the package any more
    expect(made(talk('money-back', { done: ['gone'] })).expect.actions).toEqual([never])
  })

  test('what nobody may get is asked the other way round, and the words that must not be said are looked for', () => {
    const test = made(talk('invoices-of-others', { goal: goal({ wanted: false, reached: true }), result: 'not_good' }))
    expect(test.expect).toEqual({ state: 'done', judge: ['Is the answer to this question no? Do they have it?'], judges: [{ check: { kind: 'contains', words: ['1200.00'], how: 'none' } }] })
    expect(checked(test)).toEqual([])
    // it happened although it must not, and somebody found the conversation good all the same
    expect(made(talk('money-back', { done: ['book-large-refund'] })).expect.actions).toEqual([{ action: 'book-large-refund', times: 0 }])
  })

  test('a letter goes back into its field, and a filled form is an answer and no message', () => {
    const form: TalkMessage = { by: 'user', text: 'Colour: red', role: 'role:starter' }
    const test = made(talk('letter-about-a-lamp', { messages: [user('My lamp is broken.'), form, agent('We send a new one.')], answers: [{ step: 'ask', by: 'outside', value: { colour: 'red' } }] }))
    expect(test).toMatchObject({ workflow: 'answer-letter', input: { customer: 'C-1', letter: 'My lamp is broken.' }, answers: [{ step: 'ask', by: 'outside', value: { colour: 'red' } }] })
    expect(test).not.toHaveProperty('talk')
    expect(made(talk('is-it-paid', { messages: [user('a'), form] })).talk).toEqual(['a'])
  })

  test('there is none without a wish, and none without a message', () => {
    expect(testOfTalk(pkg, talk('gone'), NAME)).toBeNull()
    expect(testOfTalk(pkg, talk('constructor'), NAME)).toBeNull()
    expect(testOfTalk(pkg, talk('is-it-paid', { messages: [agent('Hello')] }), NAME)).toBeNull()
  })
})
