/**
 * SCP-6 in the web app, apart from React: the form of a set and what keeps it from being stored, what a new set starts
 * from, an answer as somebody types it, which question comes next, the answers in words, and what a refusal says.
 */
import { describe, expect, test } from 'bun:test'
import { AskedInput, ANSWER_PLACE, ANSWERS_DIFFER, PlatformApiError, QUESTION_SET_LIMITS as L, QuestionSet, QuestionSetBody, AnswerQuestionBody, type MergedQuestion, type PersonsAnswer, type PlatformErrorCode } from '@nexgile/platform-client'
import { QUESTIONS_FOR_ROLES_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../__tests__/fixtures'
import {
  answerForm,
  answerGroups,
  answerOf,
  answersPlaceOf,
  answersSearch,
  ASKED_WORDS,
  bodyOf,
  copyOf,
  countingAnswers,
  daysToAnswer,
  earlierAnswers,
  emptyForm,
  faultsOf,
  formOf,
  GAP_WORDS,
  gapsBesideDate,
  givenWords,
  hasFaults,
  isChanged,
  isTyped,
  lastDayKey,
  KIND_WORDS,
  lacksDate,
  looksLikeEmail,
  newQuestion,
  nextWaiting,
  numberOf,
  partsOf,
  QUESTIONS_SKILL_SOURCE,
  questionSetsProblem,
  requirementText,
  SET_STATE_WORDS,
  settleActions,
  VERDICT_WORDS,
  verdictWords,
  type AnswerForm,
  type SetForm,
} from '../model'
import { ofPoint, ofTopics, startForm, startOf, startSearch } from '../start'

const ID = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const AT = '2026-12-23T09:00:00.000Z'
const NOW = Date.parse(AT)
const long = (n: number) => 'é'.repeat(n)

const SET = QuestionSet.parse({
  id: ID(1), state: 'draft', title: 'For dispatch', forRole: 'Dispatch', dueOn: '2027-01-12', questions: 2, people: 2, done: 0, answers: 0, asked: 0, gaps: [], createdByName: 'Eddie', sentByName: null, sentAt: null, closed: null, updatedAt: AT,
  intro: 'Hello',
  items: [
    { id: ID(11), kind: 'choice', text: 'How long may an order be changed?', help: null, options: ['Until it is sent', 'Never'], unit: null, becomes: `WHEN … ${ANSWER_PLACE}`, document: { id: ID(30), title: 'Orders' }, openPoint: 4 },
    { id: ID(12), kind: 'number', text: 'After how many days?', help: 'Working days', options: [], unit: 'days', becomes: null, document: null, openPoint: null },
  ],
  asks: [
    { id: ID(21), userId: ID(41), name: 'Rosa', email: null, outside: false, state: 'not_asked', questions: 2, answered: 0, passedByName: null, lastAnswerAt: null, remindedAt: null },
    { id: ID(22), userId: null, name: null, email: 'dana@client.test', outside: true, state: 'not_asked', questions: 2, answered: 0, passedByName: null, lastAnswerAt: null, remindedAt: null },
    { id: ID(23), userId: null, name: null, email: null, outside: false, state: 'gone', questions: 2, answered: 0, passedByName: null, lastAnswerAt: null, remindedAt: null },
  ],
  passed: [],
})

describe('the words', () => {
  test('every kind, state, gap and verdict has English words, and the skill is the one of the catalogue', () => {
    for (const words of [KIND_WORDS, SET_STATE_WORDS, GAP_WORDS, ASKED_WORDS, VERDICT_WORDS]) for (const key of Object.values(words)) expect(en(key)).not.toContain('specs.')
    expect(en(verdictWords({ verdict: 'same', answers: [{ group: 1 }, { group: null }] as PersonsAnswer[] }))).toBe('One answer')
    expect(en(verdictWords({ verdict: 'same', answers: [{ group: 1 }, { group: 1 }] as PersonsAnswer[] }))).toBe('Everybody agrees')
    expect(QUESTIONS_SKILL_SOURCE).toBe(QUESTIONS_FOR_ROLES_SOURCE)
  })

  test('sets by what is to do with them, and what a set lacks beside its day', () => {
    const s = (state: 'proposed' | 'draft' | 'open' | 'closed') => ({ ...SET, state })
    const parts = partsOf([s('closed'), s('proposed'), s('open'), s('draft')])
    expect([parts.unsent, parts.open, parts.closed].map((p) => p.map((x) => x.state))).toEqual([['proposed', 'draft'], ['open'], ['closed']])
    expect(gapsBesideDate(['no_date', 'no_people', 'date_over'])).toEqual(['no_people'])
    expect([lacksDate(['no_people']), lacksDate(['date_over']), lacksDate(['no_date'])]).toEqual([false, true, true])
  })
})

describe('the form of a set', () => {
  const good = (over: Partial<SetForm> = {}): SetForm => emptyForm({ title: 'T', questions: [newQuestion({ kind: 'text', text: 'What?' })], ...over })
  type Keys = Record<string, string | undefined>
  const faultKeys = (form: SetForm): Partial<Record<'title' | 'forRole' | 'intro' | 'dueOn', string | undefined>> & { questions: Keys[] } => {
    const { questions, ...own } = faultsOf(form, NOW)
    return { ...Object.fromEntries(Object.entries(own).map(([k, f]) => [k, f!.key.split('.').at(-1)])), questions: [...questions.values()].map((q) => Object.fromEntries(Object.entries(q).map(([k, f]) => [k, f!.key.split('.').at(-1)]))) }
  }

  test('there and back: nothing is lost but somebody whose account is gone; a copy asks nobody yet', () => {
    const form = formOf(SET)
    expect(form.people).toEqual([{ kind: 'member', userId: ID(41), name: 'Rosa' }, { kind: 'outside', email: 'dana@client.test' }])
    expect(bodyOf(form)).toEqual({
      title: 'For dispatch', forRole: 'Dispatch', intro: 'Hello', dueOn: '2027-01-12',
      questions: [
        { kind: 'choice', text: 'How long may an order be changed?', options: ['Until it is sent', 'Never'], becomes: `WHEN … ${ANSWER_PLACE}`, documentId: ID(30), openPoint: 4 },
        { kind: 'number', text: 'After how many days?', help: 'Working days', unit: 'days' },
      ],
      people: [{ userId: ID(41) }, { email: 'dana@client.test' }],
    })
    expect(isChanged(form, formOf(SET))).toBe(false)
    expect(isChanged({ ...form, title: ' For  dispatch ' }, formOf(SET))).toBe(false)
    expect(isChanged({ ...form, title: 'x' }, formOf(SET))).toBe(true)
    expect(bodyOf(copyOf(SET))).toMatchObject({ title: 'For dispatch', forRole: null, dueOn: null, people: [] })
  })

  test('what is typed is cleaned, and an empty question is left out', () => {
    const body = bodyOf(emptyForm({ title: '  A \n b ', intro: ' two\nlines ', questions: [newQuestion(), newQuestion({ text: ' How\nlong? ', options: ' One \r\n\r\n  Two  words \n' , unit: 'left over' })] }))
    expect(body).toEqual({ title: 'A b', forRole: null, intro: 'two\nlines', dueOn: null, questions: [{ kind: 'choice', text: 'How long?', options: ['One', 'Two words'] }], people: [] })
    expect(QuestionSetBody.safeParse(body).success).toBe(true)
  })

  test('a form without faults is one the server takes; the empty one only lacks its title', () => {
    expect(faultKeys(emptyForm())).toEqual({ title: 'titleMissing', questions: [] })
    expect(hasFaults(faultsOf(good(), NOW))).toBe(false)
    const full = good({ title: long(L.titleChars), forRole: long(L.roleChars), intro: long(L.introChars), dueOn: '2027-12-24', questions: [newQuestion({ text: long(L.questionChars), help: long(L.helpChars), options: Array.from({ length: L.optionsMax }, (_, i) => `${i}`.padEnd(L.optionChars, 'é')).join('\n'), becomes: `${long(L.becomesChars - ANSWER_PLACE.length)}${ANSWER_PLACE}` })] })
    expect(faultKeys(full)).toEqual({ questions: [] })
    expect(QuestionSetBody.safeParse(bodyOf(full)).success).toBe(true)
  })

  test('each thing that is too long, missing or twice is said at its field', () => {
    expect(faultKeys(good({ title: long(L.titleChars + 1), forRole: long(L.roleChars + 1), intro: long(L.introChars + 1) }))).toEqual({ title: 'tooLong', forRole: 'tooLong', intro: 'tooLong', questions: [] })
    const of = (over: Parameters<typeof newQuestion>[0]) => faultKeys(good({ questions: [newQuestion(over)] })).questions[0] ?? {}
    expect(of({ options: 'a\nb' })).toEqual({ text: 'textMissing' })
    expect(of({ text: 'x' })).toEqual({ options: 'optionsFew' })
    expect(of({ text: 'x', options: 'a\n A ' })).toEqual({ options: 'optionTwice' })
    expect(of({ text: 'x', options: Array.from({ length: L.optionsMax + 1 }, (_, i) => `${i}`).join('\n') })).toEqual({ options: 'optionsMany' })
    expect(of({ text: 'x', options: `a\n${long(L.optionChars + 1)}` })).toEqual({ options: 'optionLong' })
    expect(of({ kind: 'number', text: 'x', unit: long(L.unitChars + 1) })).toEqual({ unit: 'tooLong' })
    expect(of({ kind: 'text', text: long(L.questionChars + 1), help: long(L.helpChars + 1), becomes: 'no place' })).toEqual({ text: 'tooLong', help: 'tooLong', becomes: 'becomesPlace' })
    // the same words are the same question; other answers to choose from are another one
    const twice = (a: string, b: string) => faultKeys(good({ questions: [newQuestion({ text: 'How long?', options: a }), newQuestion({ text: ' how  LONG ', options: b })] })).questions
    expect(twice('a\nb', 'A\nb')).toEqual([{ text: 'askedTwice' }])
    expect(QuestionSetBody.safeParse({ title: 'x', questions: [{ kind: 'text', text: 'Why?' }, { kind: 'text', text: ' why ' }] }).success).toBe(false)
    expect(twice('a\nb', 'a\nc')).toEqual([])
  })

  test('the last day is from today to a year from now, in days of UTC', () => {
    const { min, usual, max } = daysToAnswer(NOW)
    expect([min, usual, max]).toEqual(['2026-12-23', '2027-01-06', '2027-12-24'])
    const due = (dueOn: string) => faultsOf(good({ dueOn }), NOW).dueOn?.key.split('.').at(-1)
    expect(['', min, max, '2026-12-22', '2027-12-25'].map(due)).toEqual([undefined, undefined, undefined, 'dayOver', 'dayFar'])
  })

  test('an address', () => {
    expect(['a@b.test', ' dana@client.test ', 'a@b', 'a b@c.test', '', 'x', `${'x'.repeat(320)}@b.test`].map(looksLikeEmail)).toEqual([true, true, false, false, false, false, false])
    // what the platform refuses is refused here, not when the whole set is saved
    for (const address of ['jörg@client.test', 'dana.@client.test', 'dana@client..test', 'dana@-client.test', 'o\'neil+night@client.test']) expect([address, looksLikeEmail(address)]).toEqual([address, AskedInput.safeParse({ email: address }).success])
    expect(looksLikeEmail('jörg@client.test')).toBe(false)
  })
})

describe('what a new set starts from', () => {
  test('the address says it, and nothing else than what it may say', () => {
    for (const start of [{ from: 'copy', setId: ID(1) }, { from: 'point', number: 12 }, { from: 'topics', topic: null }, { from: 'topics', topic: 'undo & cancel' }] as const) expect(startOf(startSearch(start))).toEqual(start)
    for (const search of ['', '?copy=x', '?point=0', '?point=1e3', '?point=-1', '?other=1']) expect(startOf(search)).toBeNull()
  })

  test('a point whose sides say two things is a choice between them; one that says nothing asks for words', () => {
    const side = (says: string | null) => ({ says }) as never
    const [choice] = ofPoint({ number: 7, title: ' Payment\nterm ', note: null, sides: [side('30  days'), side(null), side('14 days'), side('30 days')] }).questions
    expect(choice).toMatchObject({ kind: 'choice', text: 'Payment term', options: '30 days\n14 days', openPoint: 7 })
    expect(ofPoint({ number: 7, title: 'T', note: null, sides: [side('30 days')] }).questions[0]).toMatchObject({ kind: 'text', options: '' })
  })

  test('a point that differing answers made asks the same question again, with the answers alone to choose from', () => {
    const side = (says: string) => ({ says }) as never
    const of = (question: string, title = `${ANSWERS_DIFFER} ${question}`) => ofPoint({ number: 9, title, note: 'x', sides: [side(`${question} 1200 calls/s`), side(`${question} 1500 calls/s`)] }).questions[0]
    expect(of('How many calls a second?')).toMatchObject({ kind: 'choice', text: 'How many calls a second?', options: '1200 calls/s\n1500 calls/s', openPoint: 9 })
    const long = `${'When it is late '.repeat(20)}who is called?`
    expect(of(long, `${ANSWERS_DIFFER} ${long.slice(0, 270)}…`)).toMatchObject({ text: long, options: '1200 calls/s\n1500 calls/s' })
    // somebody gave the point another name since
    expect(of('How many calls a second?', 'The cap of a night')).toMatchObject({ text: 'The cap of a night', options: 'How many calls a second? 1200 calls/s\nHow many calls a second? 1500 calls/s' })
  })

  test('the topics that are missing and wait nowhere else, or the one that was chosen', () => {
    const topic = (id: string, state: 'missing' | 'covered', point: { number: number; state: 'open' } | null = null) => ({ id, question: `About ${id}?`, state, point })
    const all = [topic('undo', 'missing'), topic('search', 'missing', { number: 1, state: 'open' }), topic('support', 'covered')]
    expect(ofTopics(all, null).questions.map((q) => [q.kind, q.text])).toEqual([['text', 'About undo?']])
    expect(ofTopics(all, 'search').questions.map((q) => q.text)).toEqual(['About search?'])
    expect(ofTopics(all, 'gone').questions.map((q) => q.text)).toEqual([''])
    expect(ofTopics(Array.from({ length: 50 }, (_, i) => topic(`t${i}`, 'missing')), null).questions).toHaveLength(L.questions)
  })

  test('each is read with the request that has it', async () => {
    const calls: unknown[] = []
    const client = { call: async (route: string, input: { params: unknown }) => (calls.push([route, input.params]), SET) } as never
    const at = { orgId: ID(80), projectId: ID(81) }
    expect((await startForm(client, at, { from: 'copy', setId: ID(1) })).title).toBe('For dispatch')
    expect((await startForm(client, at, null)).title).toBe('')
    expect(calls).toEqual([['specs.questionSets.get', { ...at, setId: ID(1) }]])
  })
})

describe('an answer', () => {
  const form = (over: Partial<AnswerForm> = {}): AnswerForm => ({ chosen: [], isOther: false, other: '', number: '', words: '', note: '', ...over })
  const said = (kind: 'choice' | 'choices' | 'text' | 'number', over: Partial<AnswerForm>) => {
    const res = answerOf({ kind }, form(over))
    if ('fault' in res) return `${res.field}: ${res.fault.key.split('.').at(-1)}`
    expect(AnswerQuestionBody.safeParse(res.body).success).toBe(true)
    return res.body
  }

  test('a number as people of any language write it; one that can be read in two ways is asked again', () => {
    expect(['24', ' 1 000 ', "1'000", '1,5', '1.5', '-3', '+3', '.5', '0,125', '0.125', '1\u202f000', '１５', '２．５', '٣', '1.000.000', '1.000,5'].map(numberOf)).toEqual([24, 1000, 1000, 1.5, 1.5, -3, 3, 0.5, 0.125, 0.125, 1000, 15, 2.5, 3, 1_000_000, 1000.5])
    expect(['1.000', '1,000', '12.345', '1.00.000', '1,2,3', '', 'x', '1e3', '--1', '24 h', 'Infinity'].map(numberOf)).toEqual(Array(11).fill(null))
  })

  test('each kind needs its own, and what fits is sent as the server takes it', () => {
    expect(said('choice', {})).toBe('chosen: choose')
    expect(said('choices', {})).toBe('chosen: chooseSome')
    expect(said('choice', { chosen: [2] })).toEqual({ answer: 'given', chosen: [2] })
    expect(said('choices', { chosen: [2, 0], isOther: true, other: ' and  more ', note: ' n ' })).toEqual({ answer: 'given', chosen: [0, 2], other: 'and more', note: 'n' })
    expect(said('choice', { isOther: true, other: '  ' })).toBe('other: otherMissing')
    // what was typed under "Something else" before another answer was chosen is not sent
    expect(said('choice', { chosen: [0], isOther: false, other: 'left over' })).toEqual({ answer: 'given', chosen: [0] })
    expect(said('choice', { isOther: true, other: long(L.otherChars + 1) })).toBe('other: tooLong')
    expect(said('text', { words: ' \n ' })).toBe('words: wordsMissing')
    expect(said('text', { words: ` ${long(L.wordsChars)} ` })).toEqual({ answer: 'given', words: long(L.wordsChars) })
    expect(said('text', { words: long(L.wordsChars + 1) })).toBe('words: tooLong')
    expect(said('text', { words: 'x', note: long(L.noteChars + 1) })).toBe('note: tooLong')
    expect(said('number', {})).toBe('number: numberMissing')
    expect(said('number', { number: 'about 3' })).toBe('number: noNumber')
    expect(said('number', { number: '0,1234567' })).toBe('number: numberExact')
    expect(said('number', { number: '9'.repeat(14) })).toBe('number: numberBig')
    expect(said('number', { number: '-0,5' })).toEqual({ answer: 'given', number: -0.5 })
  })

  test('what is stored fills the form again, and only a change of it is typed', () => {
    const q = { given: { chosen: [1], other: 'more', number: null, words: null }, note: 'n' }
    expect(answerForm(q)).toEqual(form({ chosen: [1], isOther: true, other: 'more', note: 'n' }))
    expect([isTyped(q, answerForm(q)), isTyped(q, { ...answerForm(q), note: '' })]).toEqual([false, true])
    expect(isTyped({ given: null, note: null }, form())).toBe(false)
    // 1.125 opened as "1.125", which the form then refused as a number of two readings (#2524)
    for (const number of [1.125, -12.345, 1500, 0.5]) {
      const open = answerForm({ given: { chosen: [], other: null, number, words: null }, note: null })
      expect([open.number, said('number', open)]).toEqual([open.number, { answer: 'given', number }])
    }
  })

  test('the next question is one that waits after this one, else before it, else none', () => {
    const items = (...states: Array<'waiting' | 'answered' | 'unknown' | 'passed'>) => states.map((state) => ({ state }))
    expect(nextWaiting(items('answered', 'waiting', 'passed', 'waiting'))).toBe(1)
    expect(nextWaiting(items('answered', 'waiting', 'passed', 'waiting'), 1)).toBe(3)
    expect(nextWaiting(items('waiting', 'waiting', 'unknown'), 1)).toBe(0)
    expect(nextWaiting(items('answered', 'unknown'), 0)).toBeNull()
    expect(nextWaiting([])).toBeNull()
  })
})

describe('the answers side by side', () => {
  const given = (over: Partial<NonNullable<PersonsAnswer['given']>> = {}) => ({ chosen: [], other: null, number: null, words: null, ...over })
  const a = (n: number, over: Partial<PersonsAnswer> = {}): PersonsAnswer => ({ askId: ID(n), setId: ID(1), personName: `P${n}`, email: null, outside: false, role: null, state: 'answered', given: given({ chosen: [0] }), group: 1, note: null, who: null, at: AT, ...over })
  const number = (n: number) => `#${n}`
  const list = (x: string[]) => x.join(' + ')

  test('in words, with the unit and what was written beside the choices', () => {
    const q = { options: ['One', 'Two'], unit: 'hours' }
    expect(givenWords(q, null, number, list)).toBeNull()
    expect(givenWords(q, given({ number: 0 }), number, list)).toBe('#0 hours')
    expect(givenWords({ ...q, unit: null }, given({ number: 3 }), number, list)).toBe('#3')
    expect(givenWords(q, given({ words: 'free' }), number, list)).toBe('free')
    expect(givenWords(q, given({ chosen: [1, 0, 9], other: 'more' }), number, list)).toBe('Two + One + more')
  })

  test('who says the same stands together, in the order of the groups', () => {
    const groups = answerGroups([a(1, { group: 2 }), a(2), a(3, { group: 2 }), a(4, { group: null })])
    expect(groups.map((g) => [g.group, g.answers.map((x) => x.askId)])).toEqual([[1, [ID(2)]], [2, [ID(1), ID(3)]], [null, [ID(4)]]])
  })

  test('the requirement has the answer in its place while nobody said something else, and keeps the place when they differ', () => {
    const q = { unit: null, becomes: `After ${ANSWER_PLACE}, not before ${ANSWER_PLACE}.`, answers: [a(1, { state: 'unknown', given: null, group: null }), a(2), a(4), a(5, { state: 'waiting', given: null, group: null })] }
    const words = (g: NonNullable<PersonsAnswer['given']>) => givenWords({ options: ['one day'], unit: null }, g, number, list)!
    expect(requirementText(q, words)).toBe('After one day, not before one day.')
    expect(requirementText({ ...q, answers: [...q.answers, a(3, { group: 2 })] }, words)).toBe(q.becomes)
    expect(requirementText({ ...q, answers: [q.answers[0]!] }, words)).toBe(q.becomes)
    expect(requirementText({ ...q, becomes: null }, words)).toBe('')
  })

  test('what somebody said before they were asked again counts no longer, and is told apart from what counts', () => {
    const before = a(6, { group: null, given: given({ number: 1500 }) })
    const now = [a(1, { given: given({ number: 1200 }) }), a(2, { given: given({ number: 1200 }) })]
    const q = { unit: 'calls', becomes: `At most ${ANSWER_PLACE}.`, answers: [...now, before] }
    expect(countingAnswers(q.answers)).toEqual(now)
    expect(earlierAnswers([...q.answers, a(7, { state: 'waiting', given: null, group: null })])).toEqual([before])
    expect(requirementText(q, (g) => givenWords({ options: [], unit: 'calls' }, g, number, list)!)).toBe('At most #1200 calls.')
    // the unit comes with the answer: a sentence that has it too says it once
    const says = (becomes: string, unit = 'calls') => requirementText({ ...q, unit, becomes }, (g) => givenWords({ options: [], unit }, g, number, list)!)
    expect(says(`At most ${ANSWER_PLACE} calls, never ${ANSWER_PLACE} Calls.`)).toBe('At most #1200 calls, never #1200 calls.')
    expect(says(`At most ${ANSWER_PLACE} callsigns of calls.`)).toBe('At most #1200 calls callsigns of calls.')
    expect(says(`At most ${ANSWER_PLACE}% of them.`, '%')).toBe('At most #1200 % of them.')
    expect(settleActions({ ...q, verdict: 'same', toSettle: true, outcome: null }, true)).toEqual(['requirement', 'settled'])
  })

  test('what can be done with them, what fits best first; nothing where the outcome still stands', () => {
    const outcome = (over: Partial<NonNullable<MergedQuestion['outcome']>> = {}): MergedQuestion['outcome'] => ({ kind: 'settled', at: AT, byName: 'E', note: 'x', openPoint: null, suggestion: null, changedSince: false, ...over })
    const q = (verdict: MergedQuestion['verdict'], answers: PersonsAnswer[], over: Partial<MergedQuestion> = {}) => ({ verdict, answers, toSettle: verdict !== 'waiting', outcome: null, ...over })
    const two = [a(1), a(2, { group: 2 })]
    const silent = a(3, { state: 'waiting', given: null, group: null })
    expect(settleActions(q('same', [a(1), a(2)]), true)).toEqual(['requirement', 'settled'])
    expect(settleActions(q('differ', two), true)).toEqual(['open_point', 'requirement', 'settled'])
    expect(settleActions(q('compare', two), false)).toEqual(['requirement', 'settled'])
    expect(settleActions(q('nobody', [a(1, { state: 'unknown', given: null, group: null })]), true)).toEqual(['open_point', 'settled'])
    // early, once there is something to decide about
    expect(settleActions(q('waiting', [a(1), silent]), true)).toEqual(['requirement', 'settled'])
    expect(settleActions(q('waiting', [...two, silent]), true)).toEqual(['open_point', 'requirement', 'settled'])
    expect(settleActions(q('waiting', [silent]), true)).toEqual([])
    expect(settleActions(q('waiting', [...two, silent], { outcome: outcome() }), true)).toEqual([])
    expect(settleActions(q('waiting', [...two, silent], { outcome: outcome({ changedSince: true }) }), true)).toEqual(['open_point', 'requirement', 'settled'])
    expect(settleActions(q('differ', two, { toSettle: false, outcome: outcome() }), true)).toEqual([])
  })

  test('the filter is in the address', () => {
    for (const place of [{ setId: ID(1), show: 'to_settle' as const }, { setId: null, show: 'all' as const }]) expect(answersPlaceOf(answersSearch(place))).toEqual(place)
    expect(answersSearch({ setId: null, show: 'all' })).toBe('')
    expect(answersPlaceOf('?set=x&show=y')).toEqual({ setId: null, show: 'all' })
  })
})

test('each refusal has a sentence of its own, and says when the page is older than what is stored', () => {
  const of = (status: number, code: PlatformErrorCode, details: Record<string, unknown> = {}) => questionSetsProblem(new PlatformApiError({ status, code, message: 'no', details }))
  for (const reason of ['already_sent', 'not_sent', 'closed', 'reminded_today', 'nothing_waits', 'not_ready', 'nothing_said', 'nothing_differs', 'being_written', 'not_written']) {
    const problem = of(409, 'conflict', { reason })
    expect(problem).toMatchObject({ key: expect.stringMatching(/^specs\.questionSets\.errors\./), stale: true })
    expect(en(problem.key)).not.toContain('specs.')
  }
  expect(of(409, 'version_conflict')).toEqual({ key: 'specs.questionSets.errors.changed', stale: true })
  expect(of(409, 'stale_revision')).toEqual({ key: 'specs.questionSets.errors.newAnswers', stale: true })
  expect(of(403, 'feature_disabled')).toEqual({ key: 'specs.questionSets.errors.off' })
  expect(of(403, 'feature_disabled', { flag: 'specs.guests' })).toEqual({ key: 'specs.questionSets.people.off' })
  expect(of(403, 'feature_disabled', { flag: 'specs.open_points' }).key).not.toStartWith('specs.questionSets.')
  expect(of(403, 'forbidden', { reason: 'outside' })).toEqual({ key: 'specs.questionSets.people.notYou' })
  expect(of(403, 'forbidden').key).not.toStartWith('specs.questionSets.')
  // RPL-9: the system was switched off a moment ago, so the page is read again and offers nothing
  expect(of(403, 'forbidden', { reason: 'project_read_only' })).toMatchObject({ key: 'specs.refusals.projectReadOnly', stale: true })
  expect(of(422, 'limit_reached', { limit: 'question_sets', max: 500 })).toEqual({ key: 'specs.questionSets.errors.limit', values: { max: 500 } })
  expect(of(400, 'validation_failed', { issues: [] }).stale).toBeUndefined()
  expect(of(404, 'not_found').gone).toBe(true)
})

test('a person who cannot be asked is named, out of the many a set may have', () => {
  const refused = (path: string, people: Parameters<typeof questionSetsProblem>[1]) => questionSetsProblem(new PlatformApiError({ status: 400, code: 'validation_failed', message: 'no', details: [{ path, message: 'no' }] }), people)
  const people = [{ kind: 'member', userId: ID(1), name: 'Walter Expert' }, { kind: 'outside', email: 'lena@supplier.test' }, { kind: 'member', userId: ID(2), name: null }] as const
  expect(refused('body.people.0', people)).toEqual({ key: 'specs.questionSets.errors.personNamed', values: { name: 'Walter Expert' } })
  expect(refused('body.people.1.email', people)).toEqual({ key: 'specs.questionSets.errors.personNamed', values: { name: 'lena@supplier.test' } })
  for (const path of ['body.people.2', 'body.people.9', 'body.people', 'body.userId']) expect(refused(path, people)).toEqual({ key: 'specs.questionSets.errors.person' })
})

test('the last day as the person who is asked reads it: a set that was closed before it says nothing of it', () => {
  const now = new Date('2027-01-12T23:59:00Z')
  expect(lastDayKey({ open: true, dueOn: '2027-01-12' }, now)).toBe('specs.questionSets.mine.until')
  expect(lastDayKey({ open: false, dueOn: '2027-01-12' }, now)).toBeNull()
  expect(lastDayKey({ open: false, dueOn: '2027-01-11' }, now)).toBe('specs.questionSets.wasUntil')
})
