/** #2276: which messages of a chat no session may have read (`notRead`): what the person wrote since the last answer of which anything came. */
import { expect, test } from 'bun:test'
import { notRead } from '../conversation.ts'
import type { AgentChatMessageRow } from '../store.ts'

type Short = [role: 'person' | 'agent', text: string, more?: Partial<AgentChatMessageRow>]
const rows = (...all: Short[]) => all.map(([role, text, more], i) => ({ id: `m${i}`, role, text, status: 'done', stepCount: 0, ...more }) as unknown as AgentChatMessageRow)
const wordsOf = (all: AgentChatMessageRow[], question = 'Go on.') => notRead(all, all.filter((m) => m.status !== 'failed').map((m) => ({ id: m.id, role: m.role, text: m.text })), question).map((m) => m.text)

test('a message whose answer never began, and all of them since the last answer that did', () => {
  expect(wordsOf(rows(['person', 'one'], ['agent', 'yes'], ['person', 'two'], ['agent', '', { status: 'canceled' }]))).toEqual(['two'])
  expect(wordsOf(rows(['person', 'one'], ['agent', 'yes'], ['person', 'two'], ['agent', '', { status: 'failed' }], ['person', 'three'], ['agent', '', { status: 'canceled' }]))).toEqual(['two', 'three'])
  // the very first one
  expect(wordsOf(rows(['person', 'one'], ['agent', '', { status: 'failed' }]))).toEqual(['one'])
})

test('nothing after an answer, whatever became of it, once a word or a step of it was there', () => {
  expect(wordsOf(rows(['person', 'one'], ['agent', 'yes']))).toEqual([])
  expect(wordsOf(rows(['person', 'one'], ['agent', 'Half an', { status: 'canceled' }]))).toEqual([])
  expect(wordsOf(rows(['person', 'one'], ['agent', '', { status: 'failed', stepCount: 2 }]))).toEqual([])
  expect(wordsOf([])).toEqual([])
})

test('the same words sent again are said once, and at most five messages come along', () => {
  expect(wordsOf(rows(['person', ' Go on. '], ['agent', '', { status: 'failed' }]))).toEqual([])
  const many = Array.from({ length: 8 }, (_, i): Short[] => [['person', `try ${i}`], ['agent', '', { status: 'failed' }]]).flat()
  expect(wordsOf(rows(...many))).toEqual(['try 3', 'try 4', 'try 5', 'try 6', 'try 7'])
})
