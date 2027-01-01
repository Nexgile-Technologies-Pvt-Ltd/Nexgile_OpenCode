/** EAS-2 without React (course.ts): what is chosen, what is sent, where a question stands, what is decided, and what this browser keeps. */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, type AgentChatAnswers, type AgentChatMessage, type AgentChatQuestion } from '@nexgile/platform-client'
import { KEPT_ANSWERS_PREFIX } from '../../../../security/clear-browser-data'
import { answerOfPick, chosenOf, courseAnswers, decisionsOf, hasWays, isSameAnswer, isTooLong, keepDraft, keptDraft, NO_DRAFT, OWN, pickOfAnswer, standOf, unsentWords, wentOnWith, type CourseDraft } from '../course'

const APPROVES: AgentChatQuestion = {
  id: 'q1',
  kind: 'choice',
  text: 'Who approves?',
  topic: 'Who decides',
  options: [{ id: 'a', label: 'Two people', pro: 'Safe', con: 'Slow' }, { id: 'b', label: 'The manager' }],
  recommended: 'a',
  other: true,
}
const OWNER: AgentChatQuestion = { id: 'q2', kind: 'text', text: 'Who owns the refunds?', why: 'Nobody is named.' }
const GO_ON: AgentChatQuestion = { id: 'q1', kind: 'choice', text: 'Shall I write the next page?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }], recommended: 'a', other: true }

let made = 0
const id = () => `01a2273d-97a2-7000-9e62-${String(++made).padStart(12, '0')}`
const message = (more: Partial<AgentChatMessage>): AgentChatMessage => ({ id: id(), role: 'agent', status: 'done', text: '', proposals: [], ...more }) as AgentChatMessage
const card = (questions: AgentChatQuestion[] = [APPROVES], more: Partial<AgentChatMessage> = {}) => message({ questions, ...more })
const answers = (of: AgentChatMessage, given: Partial<AgentChatAnswers>) => message({ role: 'person', answers: { messageId: of.id, skipped: false, answers: [], ...given } })

test('#2231: the own words of a card that closed before they were sent', () => {
  const draft = (q1: CourseDraft['picks'][string], q2?: CourseDraft['picks'][string]): CourseDraft => ({ at: 0, picks: { q1, ...(q2 ? { q2 } : {}) } })
  const both = [APPROVES, OWNER]
  expect(unsentWords(both, draft({ choice: OWN, text: ' Three people ' }, { text: 'Marta', done: true }), [])).toEqual(['Three people', 'Marta'])
  // one of them arrived; the other tab said something else to the other
  expect(unsentWords(both, draft({ choice: OWN, text: 'Three people' }, { text: 'Marta' }), [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', text: 'Marta' }])).toEqual(['Three people'])
  // went past it themselves, chose an answer after typing, or typed nothing
  for (const pick of [{ choice: OWN, text: 'Three people', instead: { as: 'unknown' as const } }, { choice: 'b', text: 'Three people' }, { choice: OWN, text: ' ' }, { text: '' }]) expect(unsentWords(both, draft(pick), [])).toEqual([])
  expect(unsentWords(both, NO_DRAFT, [])).toEqual([])
})

describe('what is chosen', () => {
  test('the recommended answer, until the person chooses one or types; words that are gone choose nothing', () => {
    expect(chosenOf(APPROVES)).toBe('a')
    expect(chosenOf({ ...APPROVES, recommended: null })).toBeNull()
    expect(chosenOf(APPROVES, { choice: 'b', text: '' })).toBe('b')
    expect(chosenOf(APPROVES, { text: 'Three people' })).toBe(OWN)
    // typed, and then an answer was chosen: the last press holds, the words stay
    expect(chosenOf(APPROVES, { choice: 'b', text: 'Three people' })).toBe('b')
    expect(chosenOf(APPROVES, { choice: OWN, text: ' \n ' })).toBe('a')
    expect(chosenOf(APPROVES, { choice: 'f', text: '' })).toBe('a')
    expect(chosenOf(OWNER, { text: 'Marta' })).toBe(OWN)
    expect(chosenOf(OWNER)).toBeNull()
  })

  test('the answer that "Take it" gives, and the pick that stands for an answer', () => {
    expect(answerOfPick(APPROVES)).toEqual({ questionId: 'q1', optionId: 'a' })
    expect(answerOfPick(APPROVES, { text: ' 両方 🙂 ' })).toEqual({ questionId: 'q1', text: '両方 🙂' })
    expect(answerOfPick(OWNER)).toBeNull()
    expect(answerOfPick(APPROVES, { text: 'typed before', instead: { as: 'decide' } })).toEqual({ questionId: 'q1', as: 'decide' })
    for (const answer of [{ questionId: 'q1', optionId: 'b' }, { questionId: 'q1', text: 'Three' }]) expect(answerOfPick(APPROVES, pickOfAnswer(answer))).toEqual(answer)
    expect(pickOfAnswer({ questionId: 'q1', as: 'unknown' })).toEqual({ text: '' })
    expect(isSameAnswer({ questionId: 'q1', optionId: 'b' }, { questionId: 'q1', optionId: 'b' })).toBe(true)
    expect(isSameAnswer({ questionId: 'q1', optionId: 'b' }, { questionId: 'q1', text: 'b' })).toBe(false)
    expect(isSameAnswer(null, null)).toBe(false)
  })

  test('too long is counted as a person counts letters', () => {
    expect(isTooLong({ text: '🙂'.repeat(AGENT_CHAT_LIMITS.answerChars) })).toBe(false)
    expect(isTooLong({ text: 'x'.repeat(AGENT_CHAT_LIMITS.answerChars + 1) })).toBe(true)
  })
})

describe('what is sent', () => {
  const both = [APPROVES, OWNER]
  const draft = (picks: CourseDraft['picks']): CourseDraft => ({ at: 0, picks })

  test('what the person went on from; a question that was skipped is left out, and with none answered the card is skipped', () => {
    expect(courseAnswers('m', both, draft({ q1: { text: '', done: true }, q2: { text: 'Marta' } }))).toEqual({ messageId: 'm', answers: [{ questionId: 'q1', optionId: 'a' }] })
    expect(courseAnswers('m', both, NO_DRAFT)).toEqual({ messageId: 'm', skipped: true })
  })

  test('"Enough" takes what was chosen or typed, and nothing that only stood there chosen', () => {
    expect(courseAnswers('m', both, NO_DRAFT, true)).toEqual({ messageId: 'm', answers: [], enough: true })
    expect(courseAnswers('m', both, draft({ q1: { text: '', done: true }, q2: { text: 'Marta' } }), true)).toEqual({ messageId: 'm', answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', text: 'Marta' }], enough: true })
    expect(courseAnswers('m', both, draft({ q1: { choice: 'b', text: '' } }), true).answers).toEqual([{ questionId: 'q1', optionId: 'b' }])
  })
})

describe('where a question stands', () => {
  test('its number in the course, and about how many come; nothing where the agent does not say', () => {
    const [one, two, three] = [card(), card([APPROVES, OWNER]), card([{ ...APPROVES, more: 4 }])]
    const all = [one, answers(one, { answers: [{ questionId: 'q1', optionId: 'a' }] }), two, answers(two, { skipped: true }), three]
    expect(standOf(all, three, 0)).toEqual({ n: 4, more: 4 })
    expect(standOf(all.slice(0, 3), two, 0)).toEqual({ n: 2, more: 1 })
    expect(standOf(all.slice(0, 1), one, 0)).toEqual({ n: 1, more: null })
    // a card that is not in the list yet
    expect(standOf([], one, 0)).toEqual({ n: 1, more: null })
  })

  test('how the person went on without answering', () => {
    const one = card()
    expect(wentOnWith([one], one)).toBeUndefined()
    expect(wentOnWith([one, message({ role: 'person', text: 'Later' })], one)).toBe('message')
    expect(wentOnWith([card(), one, answers(card(), { changed: true })], one)).toBe('change')
  })
})

describe('what is decided', () => {
  test('each question about the product once, with what holds now; a card that only asks how to go on is none', () => {
    const [one, next] = [card([APPROVES, OWNER]), card([GO_ON])]
    const all = [one, answers(one, { answers: [{ questionId: 'q1', optionId: 'a' }] }), next, answers(next, { answers: [{ questionId: 'q1', optionId: 'a' }] }), answers(one, { changed: true, answers: [{ questionId: 'q1', text: 'Three people' }] })]
    expect(decisionsOf(all).map((d) => [d.messageId, d.question.id, d.answer])).toEqual([[one.id, 'q1', { questionId: 'q1', text: 'Three people' }], [one.id, 'q2', null]])
    expect(decisionsOf([one])).toEqual([])
    expect([hasWays([GO_ON]), hasWays([APPROVES]), hasWays([GO_ON, { ...GO_ON, id: 'q2' }])]).toEqual([false, true, true])
  })
})

describe('what this browser keeps', () => {
  const storage = (entries: Record<string, string> = {}) => {
    const map = new Map(Object.entries(entries))
    return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) }
  }
  const draft: CourseDraft = { at: 1, picks: { q1: { choice: 'b', text: '', done: true }, q2: { text: 'Mar' } } }
  const both = [APPROVES, OWNER]
  const NOW = Date.UTC(2026, 11, 31)
  const DAY = 86_400_000

  test('for this person only, until it is sent', () => {
    const kept = storage()
    keepDraft('m1', draft, NOW, 'u1', kept)
    expect(keptDraft('m1', both, 'u1', kept)).toEqual(draft)
    expect(keptDraft('m1', both, 'u2', kept)).toBe(NO_DRAFT)
    expect(keptDraft('m2', both, 'u1', kept)).toBe(NO_DRAFT)
    keepDraft('m1', null, NOW, 'u1', kept)
    expect([...kept.map.keys()]).toEqual([])
    keepDraft('m1', draft, NOW, undefined, kept)
    expect(kept.map.size).toBe(0)
  })

  test('the last 20 cards, for 30 days', () => {
    const kept = storage()
    for (let n = 0; n < 25; n++) keepDraft(`m${n}`, draft, NOW + n, 'u1', kept)
    expect(Object.keys(JSON.parse(kept.map.get(`${KEPT_ANSWERS_PREFIX}u1`)!))).toHaveLength(20)
    expect([keptDraft('m4', both, 'u1', kept), keptDraft('m5', both, 'u1', kept)]).toEqual([NO_DRAFT, draft])
    keepDraft('late', draft, NOW + 31 * DAY, 'u1', kept)
    expect(Object.keys(JSON.parse(kept.map.get(`${KEPT_ANSWERS_PREFIX}u1`)!))).toEqual(['late'])
  })

  test('something else in its place is nothing kept', () => {
    const key = `${KEPT_ANSWERS_PREFIX}u1`
    for (const bad of ['', 'x', '[]', 'null', '{"m1":null}', '{"m1":{"at":1}}', '{"m1":{"at":1,"draft":{"at":9,"picks":{}}}}', '{"m1":{"at":1,"draft":{"at":0,"picks":null}}}', '{"m1":{"at":1,"draft":{"at":0,"picks":{"q1":{"text":4}}}}}']) expect([bad, keptDraft('m1', both, 'u1', storage({ [key]: bad }))]).toEqual([bad, NO_DRAFT])
    const broken = storage({ [key]: '{"m9":null,"m8":7}' })
    keepDraft('m1', draft, NOW, 'u1', broken)
    expect(keptDraft('m1', both, 'u1', broken)).toEqual(draft)
  })
})
