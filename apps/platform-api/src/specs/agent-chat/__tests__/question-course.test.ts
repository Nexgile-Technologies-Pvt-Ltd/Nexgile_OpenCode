/** EAS-2: where a chat stands in a course of questions, and which answers hold. */
import { describe, expect, test } from 'bun:test'
import { AgentChatAnswers, answersByCard, courseOf, isAnswered, type AgentChatQuestion, type CourseMessage } from '@nexgile/platform-client'

const q = (id = 'q1'): AgentChatQuestion => ({ id, kind: 'text', text: `Question ${id}?` })
let made = 0
const id = () => `00000000-0000-7000-8000-${String(++made).padStart(12, '0')}`
const card = (more: Partial<CourseMessage> = {}): CourseMessage => ({ id: id(), role: 'agent', status: 'done', questions: [q()], ...more })
const says = (more: Partial<CourseMessage> = {}): CourseMessage => ({ id: id(), role: 'person', status: 'done', ...more })
const answers = (of: CourseMessage, more: Partial<AgentChatAnswers> = {}): CourseMessage => says({ answers: { messageId: of.id, skipped: false, answers: [{ questionId: 'q1', text: 'Both' }], ...more } })

describe('courseOf', () => {
  test('the cards that came one after the other, the first one first', () => {
    const [a, b, c] = [card(), card(), card()]
    expect(courseOf([says(), a, answers(a), b, answers(b), c])).toEqual([a, b, c])
    expect(courseOf([])).toEqual([])
    expect(courseOf([says()])).toEqual([])
  })

  test('it goes on where the person answers in the box of the chat, asks something back, or an answer failed', () => {
    const [a, b, c] = [card(), card(), card()]
    expect(courseOf([a, says(), b])).toEqual([a, b])
    expect(courseOf([a, says(), card({ questions: null }), says(), b])).toEqual([a, b])
    expect(courseOf([a, answers(a), card({ status: 'failed', questions: null }), card({ status: 'canceled', questions: null }), says(), b, answers(b), card({ status: 'streaming', questions: null })])).toEqual([a, b])
    // two answers without a card: the agent talked about something else
    expect(courseOf([a, says(), card({ questions: null }), says(), card({ questions: null }), says(), c])).toEqual([c])
  })

  test('it begins again after an answer that wrote, a skill or a button that was chosen, and "Enough"', () => {
    const [a, b] = [card(), card()]
    expect(courseOf([a, answers(a), card({ questions: null, proposals: [{}] }), says(), b])).toEqual([b])
    expect(courseOf([a, answers(a), card({ questions: null, changes: [{}] }), says(), b])).toEqual([b])
    // the answer that wrote ended with the first card of the next course
    const wrote = card({ proposals: [{}] })
    expect(courseOf([a, answers(a), wrote, answers(wrote), b])).toEqual([wrote, b])
    expect(courseOf([a, answers(a), says({ skills: [{}] }), b])).toEqual([b])
    expect(courseOf([a, answers(a), says({ task: 'check_design' }), b])).toEqual([b])
    expect(courseOf([a, answers(a, { enough: true }), b])).toEqual([b])
    expect(courseOf([a, answers(a), card({ questions: null, proposals: [{}] })])).toEqual([])
  })

  test('another answer to an earlier question does not end it', () => {
    const [a, b, c] = [card(), card(), card()]
    expect(courseOf([a, answers(a), b, answers(a, { changed: true }), c])).toEqual([a, b, c])
  })
})

describe('answersByCard', () => {
  test('the last answer to a question holds, and the others of the card stay', () => {
    const a = card({ questions: [q(), q('q2')] })
    const first = answers(a, { answers: [{ questionId: 'q1', text: 'One' }, { questionId: 'q2', text: 'Two' }] })
    const now = answersByCard([a, first, answers(a, { changed: true, answers: [{ questionId: 'q2', as: 'decide' }] })]).get(a.id)!
    expect([...now.answers.values()]).toEqual([{ questionId: 'q1', text: 'One' }, { questionId: 'q2', as: 'decide' }])
    expect(now.skipped).toBe(false)
  })

  test('a card that was skipped and answered later is not skipped any more', () => {
    const a = card()
    const skipped = answers(a, { skipped: true, answers: [] })
    expect(answersByCard([a, skipped]).get(a.id)).toEqual({ skipped: true, answers: new Map() })
    expect(answersByCard([a, skipped, answers(a, { changed: true })]).get(a.id)!.skipped).toBe(false)
    expect(answersByCard([a, says()]).size).toBe(0)
  })
})

test('who does not know, or lets the agent decide, has not answered; who asked somebody has', () => {
  expect([undefined, { questionId: 'q1', as: 'unknown' }, { questionId: 'q1', as: 'decide' }, { questionId: 'q1', as: 'ask', personId: id() }, { questionId: 'q1', optionId: 'a' }].map((a) => isAnswered(a as never))).toEqual([false, false, false, true, true])
})

test('the schema takes a way and a person, and nothing that nobody offers', () => {
  const messageId = id()
  const read = (answer: Record<string, unknown>) => AgentChatAnswers.safeParse({ messageId, answers: [{ questionId: 'q1', ...answer }] }).success
  expect([read({ as: 'unknown' }), read({ as: 'ask', personId: id() }), read({ as: 'later' }), read({ as: 'ask', personId: 'mia' }), read({ optionId: 'g' }), read({ because: 'x' })]).toEqual([true, true, false, false, false, false])
})
