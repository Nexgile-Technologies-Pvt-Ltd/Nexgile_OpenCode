/**
 * GRN-2's Questions card without React (questions.ts): where a card stands in its chat, what Submit and Skip all send,
 * when they may be pressed, and the read-only card's lines.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, type AgentChatMessage, type AgentChatQuestion } from '@nexgile/platform-client'
import { answeredLine, cardStanding, checkDraft, emptyDraft, initialDraft, isPreselected, OTHER, skippedAnswers, submittedAnswers, type CardDraft } from '../questions'

const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const CARD = '01a2273d-97a2-7000-9e62-0000000000b2'
const AT = '2026-12-04T10:00:00.000Z'

const QUESTIONS: AgentChatQuestion[] = [
  { id: 'q1', kind: 'choice', text: 'Which database?', options: [{ id: 'a', label: 'PostgreSQL' }, { id: 'b', label: 'SQLite' }], recommended: 'a', other: true },
  { id: 'q2', kind: 'choice', text: 'Lock after how many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }], recommended: null, other: false },
  { id: 'q3', kind: 'text', text: 'Who signs off the design?' },
]

const message = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: CARD,
  chatId: CHAT,
  role: 'agent',
  text: 'Two designs fit.',
  status: 'done',
  errorCode: null,
  seq: 2,
  citations: [],
  proposals: [],
  toolsUnreachable: false,
  costUsd: 0.01,
  model: null,
  createdAt: AT,
  finishedAt: AT,
  questions: QUESTIONS,
  ...over,
})
const person = (id: string, over: Partial<AgentChatMessage> = {}) => message({ id, role: 'person', costUsd: null, questions: undefined, ...over })
const card = message()
const draft = (picks: CardDraft['picks'], note = ''): CardDraft => ({ picks, note })

describe('where a card stands', () => {
  test("open while it is the chat's last message and done; answered by the next message's answers; closed by any other", () => {
    const asked = person('01a2273d-97a2-7000-9e62-0000000000b1', { text: 'Design it.' })
    expect(cardStanding([asked, card], card)).toEqual({ kind: 'open' })
    const answers = { messageId: CARD, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }] }
    expect(cardStanding([asked, card, person('01a2273d-97a2-7000-9e62-0000000000c1', { answers })], card)).toEqual({ kind: 'answered', answers })
    // the person typed a new question instead: the card closed unanswered
    expect(cardStanding([asked, card, person('01a2273d-97a2-7000-9e62-0000000000c1', { text: 'Never mind.' })], card)).toEqual({ kind: 'closed' })
    // answers to another card do not answer this one
    const other = { ...answers, messageId: '01a2273d-97a2-7000-9e62-0000000000ff' }
    expect(cardStanding([asked, card, person('01a2273d-97a2-7000-9e62-0000000000c1', { answers: other })], card)).toEqual({ kind: 'closed' })
    // an answer that did not end done takes no answers (the server keeps no card on it)
    expect(cardStanding([asked, message({ status: 'canceled' })], message({ status: 'canceled' }))).toEqual({ kind: 'closed' })
    expect(cardStanding([], card)).toEqual({ kind: 'closed' })
  })
})

describe('Submit and Skip all', () => {
  test('nothing picked: Submit waits, Skip all may be pressed', () => {
    expect(checkDraft(QUESTIONS, emptyDraft())).toEqual({ tooLong: new Set(), noteTooLong: false, answered: 0, canSubmit: false, canSkip: true })
    // a blank box and "another answer" without words answer nothing
    const blank = checkDraft(QUESTIONS, draft({ q1: { choice: OTHER, text: '   ' }, q3: { choice: null, text: ' \n ' } }))
    expect([blank.answered, blank.canSubmit]).toEqual([0, false])
  })

  test('an option, another answer, words, or a note alone may be sent; in the card order, trimmed', () => {
    const d = draft({ q3: { choice: null, text: '  Priya 🙂\n' }, q1: { choice: OTHER, text: ' CockroachDB ' }, q2: { choice: 'b', text: '' } }, '  Keep it simple. ')
    expect(checkDraft(QUESTIONS, d)).toMatchObject({ answered: 3, canSubmit: true })
    expect(submittedAnswers({ id: CARD, questions: QUESTIONS }, d)).toEqual({
      messageId: CARD,
      answers: [
        { questionId: 'q1', text: 'CockroachDB' },
        { questionId: 'q2', optionId: 'b' },
        { questionId: 'q3', text: 'Priya 🙂' },
      ],
      note: 'Keep it simple.',
    })
    const noteOnly = draft({}, 'Use the defaults.')
    expect(checkDraft(QUESTIONS, noteOnly)).toMatchObject({ answered: 0, canSubmit: true })
    expect(submittedAnswers({ id: CARD, questions: QUESTIONS }, noteOnly)).toEqual({ messageId: CARD, answers: [], note: 'Use the defaults.' })
    // an option chosen after words in the box: the option goes, the box's words do not
    expect(submittedAnswers({ id: CARD, questions: QUESTIONS }, draft({ q1: { choice: 'b', text: 'typed first' } })).answers).toEqual([{ questionId: 'q1', optionId: 'b' }])
  })

  test('what the card does not offer is not sent: another answer where there is no box, an option it does not have', () => {
    const d = draft({ q2: { choice: OTHER, text: '4' }, q1: { choice: 'z', text: '' } })
    expect(checkDraft(QUESTIONS, d)).toMatchObject({ answered: 0, canSubmit: false })
    expect(submittedAnswers({ id: CARD, questions: QUESTIONS }, d).answers).toEqual([])
  })

  test('a box past 2,000 characters (emoji count as one) stops Submit; a note past it stops Skip all too', () => {
    const max = AGENT_CHAT_LIMITS.answerChars
    expect(checkDraft(QUESTIONS, draft({ q3: { choice: null, text: '😀'.repeat(max) } }))).toMatchObject({ tooLong: new Set(), canSubmit: true })
    const long = checkDraft(QUESTIONS, draft({ q3: { choice: null, text: 'x'.repeat(max + 1) }, q2: { choice: 'a', text: '' } }))
    expect([[...long.tooLong], long.canSubmit, long.canSkip]).toEqual([['q3'], false, true])
    // the words of another answer count only while the box is chosen
    expect(checkDraft(QUESTIONS, draft({ q1: { choice: 'a', text: 'x'.repeat(max + 1) } })).tooLong.size).toBe(0)
    expect([...checkDraft(QUESTIONS, draft({ q1: { choice: OTHER, text: 'x'.repeat(max + 1) } })).tooLong]).toEqual(['q1'])
    const note = checkDraft(QUESTIONS, draft({ q2: { choice: 'a', text: '' } }, 'n'.repeat(AGENT_CHAT_LIMITS.noteChars + 1)))
    expect([note.noteTooLong, note.canSubmit, note.canSkip]).toEqual([true, false, false])
  })

  test('Skip all sends the skip, with the note when there is one', () => {
    expect(skippedAnswers(card, emptyDraft())).toEqual({ messageId: CARD, skipped: true })
    expect(skippedAnswers(card, draft({ q2: { choice: 'a', text: '' } }, ' Go with your picks. '))).toEqual({ messageId: CARD, skipped: true, note: 'Go with your picks.' })
  })
})

describe('the read-only card', () => {
  test('each question shows the option chosen (marked when the agent recommended it), another answer, words, or nothing', () => {
    const sent = {
      skipped: false,
      answers: [
        { questionId: 'q1', optionId: 'a' },
        { questionId: 'q3', text: 'Priya' },
      ],
    }
    expect(QUESTIONS.map((q) => answeredLine(q, sent))).toEqual([{ kind: 'option', label: 'PostgreSQL', recommended: true, preselected: false }, { kind: 'none' }, { kind: 'text', text: 'Priya' }])
    expect(answeredLine(QUESTIONS[0]!, { skipped: false, answers: [{ questionId: 'q1', text: 'CockroachDB' }] })).toEqual({ kind: 'other', text: 'CockroachDB' })
    expect(answeredLine(QUESTIONS[1]!, { skipped: false, answers: [{ questionId: 'q2', optionId: 'b' }] })).toEqual({ kind: 'option', label: '5', recommended: false, preselected: false })
    // skipped: nothing is answered; an option the card no longer has shows as not answered
    expect(QUESTIONS.map((q) => answeredLine(q, { skipped: true, answers: [] }).kind)).toEqual(['none', 'none', 'none'])
    expect(answeredLine(QUESTIONS[1]!, { skipped: false, answers: [{ questionId: 'q2', optionId: 'f' }] })).toEqual({ kind: 'none' })
  })
})

describe('GRN-3.1: defaults the card shows chosen', () => {
  const DEFAULTS: AgentChatQuestion[] = [
    { id: 'q1', kind: 'choice', text: 'Can an Owner cancel an invitation?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }], recommended: 'a', other: true, preselected: true },
    { id: 'q2', kind: 'choice', text: 'Which subject line? 招待 🙂', options: [{ id: 'a', label: 'You are invited' }, { id: 'b', label: 'Join us' }], recommended: 'b', other: false, preselected: true },
    // recommended but not preselected, and a free-text question: nothing chosen
    { id: 'q3', kind: 'choice', text: 'Lock after how many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }], recommended: 'b', other: false },
    { id: 'q4', kind: 'text', text: 'Anything else?' },
  ]

  test('the card opens with each default chosen: Submit may be pressed at once and sends the defaults', () => {
    const d = initialDraft(DEFAULTS)
    expect(d).toEqual({ picks: { q1: { choice: 'a', text: '' }, q2: { choice: 'b', text: '' } }, note: '' })
    expect(checkDraft(DEFAULTS, d)).toMatchObject({ answered: 2, canSubmit: true, canSkip: true })
    expect(submittedAnswers({ id: CARD, questions: DEFAULTS }, d)).toEqual({ messageId: CARD, answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', optionId: 'b' }] })
    // a card without defaults opens empty, as before
    expect(initialDraft(QUESTIONS)).toEqual(emptyDraft())
  })

  test('a default changed, or replaced by another answer, sends what the person chose', () => {
    const d = initialDraft(DEFAULTS)
    const changed = { ...d, picks: { ...d.picks, q1: { choice: OTHER, text: ' Only before it is opened ' }, q2: { choice: 'a', text: '' } } }
    expect(submittedAnswers({ id: CARD, questions: DEFAULTS }, changed).answers).toEqual([
      { questionId: 'q1', text: 'Only before it is opened' },
      { questionId: 'q2', optionId: 'a' },
    ])
    // another answer chosen but left empty: that question is not answered, the other default still goes
    const blank = { ...d, picks: { ...d.picks, q1: { choice: OTHER, text: '  ' } } }
    expect(checkDraft(DEFAULTS, blank)).toMatchObject({ answered: 1, canSubmit: true })
  })

  test('only a choice whose recommended option it has is preselected; the read-only card says Default', () => {
    expect(DEFAULTS.map(isPreselected)).toEqual([true, true, false, false])
    // a stored card that says preselected without a recommendation it has (never written so) chooses nothing
    const odd: AgentChatQuestion = { id: 'q1', kind: 'choice', text: 'Odd?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], recommended: null, other: false, preselected: true }
    expect([isPreselected(odd), initialDraft([odd])]).toEqual([false, emptyDraft()])
    const sent = { skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', optionId: 'a' }, { questionId: 'q3', optionId: 'b' }] }
    expect(DEFAULTS.slice(0, 3).map((q) => answeredLine(q, sent))).toEqual([
      { kind: 'option', label: 'Yes', recommended: true, preselected: true },
      { kind: 'option', label: 'You are invited', recommended: false, preselected: false },
      { kind: 'option', label: '5', recommended: true, preselected: false },
    ])
  })
})
