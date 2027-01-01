/** What a person said counts as a source (new-product.ts, `saidIn`): messages as they are, and of a card each answer that holds now, under its question (EAS-2). */
import { describe, expect, test } from 'bun:test'
import type { AgentChatAnswers, AgentChatQuestion } from '@nexgile/platform-client'
import { saidIn } from '../new-product.ts'

const Q: AgentChatQuestion[] = [
  { id: 'q1', kind: 'choice', text: 'Who approves?', options: [{ id: 'a', label: 'Two people' }, { id: 'b', label: 'The manager' }], recommended: 'a', other: true },
  { id: 'q2', kind: 'text', text: 'Who owns the refunds?' },
]
const CARD = '0193a1b2-0000-7000-8000-00000000a115'
const day = (n: number) => new Date(Date.UTC(2026, 11, n))
/** The rows are read the newest first. */
const rows = (...said: Array<{ text?: string; answers?: Partial<AgentChatAnswers> }>) =>
  said.map(({ text = 'as written', answers }, i) => ({ text, at: day(i + 1), answers: answers ? { messageId: CARD, skipped: false, answers: [], ...answers } : null, questions: answers ? Q : null })).toReversed()

describe('saidIn', () => {
  test('a message as it is, and each answer under its question, in the order in which they were said', () => {
    const said = saidIn(rows({ text: ' We build an app for invoices. ' }, { answers: { answers: [{ questionId: 'q1', optionId: 'b' }, { questionId: 'q2', text: ' Marta ' }], note: 'Ask me about the rest' } }))
    expect(said).toEqual([
      { text: 'We build an app for invoices.', at: day(1) },
      { text: 'The manager', at: day(2), question: 'Who approves?' },
      { text: 'Marta', at: day(2), question: 'Who owns the refunds?' },
      { text: 'Ask me about the rest', at: day(2) },
    ])
  })

  test('of an answer that was changed only the last one, and what the other questions of the card say stays', () => {
    const said = saidIn(rows({ answers: { answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', text: 'Marta' }] } }, { answers: { changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] } }))
    expect(said.map((s) => [s.question, s.text])).toEqual([['Who owns the refunds?', 'Marta'], ['Who approves?', 'The manager']])
  })

  test('what is no answer says nothing, also in place of one that was given before', () => {
    const asked = { questionId: 'q2', as: 'ask' as const, personId: CARD, text: 'You were there.' }
    expect(saidIn(rows({ answers: { answers: [{ questionId: 'q1', as: 'decide' }, asked] } }, { answers: { skipped: true } }))).toEqual([])
    expect(saidIn(rows({ answers: { answers: [{ questionId: 'q1', optionId: 'a' }] } }, { answers: { changed: true, answers: [{ questionId: 'q1', as: 'unknown' }] } }))).toEqual([])
    // an option that the card does not have
    expect(saidIn(rows({ answers: { answers: [{ questionId: 'q1', optionId: 'f' }, { questionId: 'q9', text: 'x' }] } }))).toEqual([])
  })

  test('a secret that somebody typed is masked', () => {
    const [one] = saidIn(rows({ answers: { answers: [{ questionId: 'q2', text: `The key is ghp_${'a1B2'.repeat(9)}` }] } }))
    expect(one!.text).toStartWith('The key is ')
    expect(one!.text).not.toContain('a1B2a1B2')
  })
})
