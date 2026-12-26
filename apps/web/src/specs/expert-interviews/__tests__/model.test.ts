/** RUL-5: which question comes next, what is typed and not sent, the questions before they are sent, and refusals in words. */
import { describe, expect, test } from 'bun:test'
import { AGENT_JOB_ERRORS, EXPERT_INTERVIEW_LIMITS, PlatformApiError, WriteExpertQuestionsBody } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { bodyOf, draftOf, draftProblem, failureKey, interviewProblem, keepTyped, mayPass, moved, needsPlace, newQuestion, optionsOf, questionNow, questionWords, sameDraft, stoppedWords, typedFor } from '../model'
import { id, interview, LIMIT, MIA, ORDERS, question, statement, T0 } from './world'

describe('the question that is asked now', () => {
  const [one, two, three] = [question(1), question(2), question(3)]
  const at = (current: string | null, later: string[], waiting = [one, two, three]) => questionNow(waiting, current, later)?.id ?? null
  test('is the one the person is at, also when one before it comes back', () => {
    expect(at(null, [])).toBe(one.id)
    expect(at(two.id, [])).toBe(two.id)
    expect(at(two.id, [], [one, three])).toBe(one.id)
  })
  test('those that were put off come last, in the order in which they were', () => {
    expect(at(null, [one.id])).toBe(two.id)
    expect(at(one.id, [one.id])).toBe(two.id)
    expect(at(null, [two.id, one.id, three.id])).toBe(two.id)
    // one of them was answered elsewhere
    expect(at(null, [two.id, one.id], [one])).toBe(one.id)
    expect(at(null, [], [])).toBeNull()
  })
  test('the last one is asked in the reader\'s language', () => {
    expect(questionWords(question(1, { kind: 'last', question: 'x' }), en)).toBe('What did we not ask?')
    expect(questionWords(question(1), en)).toBe('Question number 1?')
  })
})

test('what is typed stays until it is sent, and nothing typed is nothing', () => {
  expect(typedFor('q')).toEqual({ option: null, text: '' })
  keepTyped('q', { option: 'Purchasing', text: '' })
  keepTyped('r', { option: null, text: 'In May' })
  expect([typedFor('q').option, typedFor('r').text]).toEqual(['Purchasing', 'In May'])
  keepTyped('q', { option: null, text: '  ' })
  keepTyped('r', null)
  expect([typedFor('q'), typedFor('r')]).toEqual([{ option: null, text: '' }, { option: null, text: '' }])
})

describe('the questions before they are sent', () => {
  const loaded = interview({ state: 'draft', sentAt: null, questions: [{ ...question(1, { options: ['A', 'B'], rule: LIMIT, feature: ORDERS }), passedTo: null }, { ...question(2, { feature: ORDERS }), passedTo: null }, { ...question(3, { kind: 'last' }), passedTo: null }] })
  test('are those without the last one, with what each is about', () => {
    expect(draftOf(loaded).map((q) => [q.id, q.options, q.about])).toEqual([[id(101), 'A\nB', 'REQ-ORD-001: A customer orders up to 40 cakes a day.'], [id(102), '', 'Orders']])
  })
  test('go to the server without empty lines, and a new one without an id', () => {
    const body = bodyOf(T0, MIA.id, [...draftOf(loaded), { ...newQuestion('new-1'), question: '  Who\n bakes? ', options: ' The baker \n\nThe office\nThe baker' }])
    expect(body.questions.map((q) => 'id' in q)).toEqual([true, true, false])
    expect(body.questions[2]).toEqual({ question: 'Who bakes?', context: '', example: '', options: ['The baker', 'The office'] })
    expect(WriteExpertQuestionsBody.safeParse(body).success).toBe(true)
  })
  test('what is missing or too long is said before it is sent, with the same limits as the server\'s', () => {
    const of = (over: object) => draftProblem({ ...newQuestion('k'), question: 'Who?', ...over })
    const L = EXPERT_INTERVIEW_LIMITS
    expect([of({}), of({ question: ' \n ' }), of({ question: 'x'.repeat(L.questionChars + 1) }), of({ context: 'x'.repeat(L.contextChars + 1) }), of({ options: 'One' }), of({ options: 'One\nOne' }), of({ options: 'a\nb\nc\nd\ne\nf' }), of({ options: 'a\nb\nc\nd\ne\nf\ng' }), of({ options: `a\n${'x'.repeat(L.optionChars + 1)}` })]).toEqual([null, 'empty', 'long', 'long', 'oneOption', 'oneOption', null, 'options', 'options'])
  })
  test('are changed when what would be stored is', () => {
    const [draft] = [draftOf(loaded)]
    expect(sameDraft(draft, draftOf(loaded))).toBe(true)
    expect(sameDraft(draft, draft.map((q) => ({ ...q, options: `${q.options}\n` })))).toBe(true)
    expect(sameDraft(draft, moved(draft, 0, 1))).toBe(false)
    expect(sameDraft(draft, draft.slice(1))).toBe(false)
  })
  test('one is moved within the list only', () => {
    expect([moved([1, 2, 3], 0, 1), moved([1, 2, 3], 2, 0), moved([1, 2, 3], 0, -1), moved([1, 2, 3], 2, 3), moved([1, 2, 3], 7, 0)]).toEqual([[2, 1, 3], [3, 1, 2], [1, 2, 3], [1, 2, 3], [1, 2, 3]])
    expect(optionsOf('a\n a \n\nb')).toEqual(['a', 'b'])
  })
})

describe('what waits for the editor', () => {
  const q = (over: object) => ({ ...question(1), passedTo: null, ...over })
  test('a question goes to somebody else once its person does not answer it any more', () => {
    const sent = interview()
    expect(mayPass(sent, q({}))).toBe(false)
    expect(mayPass(sent, q({ state: 'unknown' }))).toBe(true)
    expect(mayPass(sent, q({ state: 'unknown', passedTo: MIA }))).toBe(false)
    expect(mayPass({ ...sent, expertActive: false }, q({}))).toBe(true)
    expect(mayPass({ ...sent, state: 'stopped' }, q({}))).toBe(true)
    expect(mayPass({ ...sent, state: 'stopped' }, q({ state: 'answered' }))).toBe(false)
    expect(mayPass({ state: 'draft', expertActive: false, sentAt: null }, q({}))).toBe(false)
  })
  test('#1118: questions that were stopped before anybody got them go to nobody else: the server refuses it', () => {
    expect(mayPass({ ...interview(), state: 'stopped', sentAt: null }, q({}))).toBe(false)
  })
  test('a sentence without a place, until it is left out', () => {
    expect([null, { kind: 'written' as const }, { kind: 'waiting' as const, problem: 'full' as const }, { kind: 'waiting' as const, problem: 'left' as const }].map((outcome) => needsPlace(statement(1, { state: 'confirmed', outcome })))).toEqual([false, false, true, false])
  })
})

describe('a refusal', () => {
  const refused = (code: string, details: unknown = {}) => {
    const p = interviewProblem(new PlatformApiError({ status: 409, code, message: 'x', routeId: 'r', details } as never))
    return en(p.key, p.values as Record<string, unknown>)
  }
  test('is said in words', () => {
    expect(refused('feature_disabled')).toBe('Questions to experts are turned off at the moment.')
    expect(refused('conflict', { reason: 'open_interview' })).toStartWith('This person has open questions')
    expect(refused('conflict', { reason: 'changed' })).toStartWith('Somebody else has changed the questions.')
    expect(refused('conflict', { reason: 'state' })).toStartWith('This is no longer possible')
    expect(refused('limit_reached', { limit: 'expert_interviews', max: 500 })).toBe('A project has at most 500 interviews.')
    expect(refused('limit_reached', { limit: 'expert_questions', max: 60 })).toBe('This person has too many questions already.')
    expect(refused('validation_failed', [{ path: 'body.expertId', message: 'x' }])).toStartWith('This person cannot answer')
    expect(refused('validation_failed', [{ path: 'body.documentIds.0', message: 'x' }])).toStartWith('This feature is gone.')
    expect(refused('agent_not_ready')).toBe(en('specs.agent.errors.agentNotReady'))
  })
  test('of the agent too, and one that nobody knows is a failure', () => {
    expect(en(failureKey('agent_not_ready'))).toBe('The agent has no AI connection it can use.')
    expect(en(failureKey('quota_exceeded'))).toBe(en(failureKey('rate_limited')))
    expect([failureKey(null), failureKey('brand_new'), failureKey('toString')]).toEqual([AGENT_JOB_ERRORS.turn_failed, AGENT_JOB_ERRORS.turn_failed, AGENT_JOB_ERRORS.turn_failed])
  })
})

test('what is said after "Stop": only questions can be gone on with', () => {
  expect(en(stoppedWords({ questions: [question(1)] }))).toBe('Stopped. You can go on with it at any time.')
  expect(en(stoppedWords({ questions: [] }))).toBe('Stopped. No question was written yet.')
})
