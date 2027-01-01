/**
 * GRN-2 without a database (questions.ts): the Questions card `ask_questions` stores, and the person's answers checked
 * against it before they are written as their message. EAS-2: one question at a time, with both sides of each answer, and what a person
 * says in place of an answer.
 */
import { describe, expect, test } from 'bun:test'
import { AgentChatQuestions, type AgentChatAnswers, type AgentChatQuestion } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../../http/errors.ts'
import { checkedAnswers, picksPlan, questionsCardOf } from '../questions.ts'

const MSG = '0193a1b2-0000-7000-8000-00000000a115'

describe('the card ask_questions stores', () => {
  test('ids q1… and a…, one-line trimmed texts, the recommendation by its option id, other off by default', () => {
    const made = questionsCardOf({
      questions: [
        { question: '  Which\ndatabase\u202e?  ', options: [' PostgreSQL ', 'SQLite'], recommended: 1, other: true },
        { question: 'Who signs off?' },
        { question: 'How many tries?', options: ['3', '5', 'ten 🙂'] },
      ],
    })
    expect(made).toEqual({
      card: [
        { id: 'q1', kind: 'choice', text: 'Which database ?', options: [{ id: 'a', label: 'PostgreSQL' }, { id: 'b', label: 'SQLite' }], recommended: 'b', other: true },
        { id: 'q2', kind: 'text', text: 'Who signs off?' },
        { id: 'q3', kind: 'choice', text: 'How many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }, { id: 'c', label: 'ten 🙂' }], recommended: null, other: false },
      ],
    })
  })

  test('GRN-3.1: preselect stores the default as preselected, only with a recommendation; the tool refuses it otherwise', () => {
    const made = questionsCardOf({
      questions: [
        { question: 'Can an Owner cancel an invitation?', options: ['Yes', 'No'], recommended: 0, other: true, preselect: true },
        { question: 'Which subject line?', options: ['You are invited', 'Join us'], recommended: 1, preselect: false },
      ],
    })
    expect(made).toEqual({
      card: [
        { id: 'q1', kind: 'choice', text: 'Can an Owner cancel an invitation?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }], recommended: 'a', other: true, preselected: true },
        { id: 'q2', kind: 'choice', text: 'Which subject line?', options: [{ id: 'a', label: 'You are invited' }, { id: 'b', label: 'Join us' }], recommended: 'b', other: false },
      ],
    })
    // the stored card passes the client's schema with and without the field (a card stored before GRN-3.1 has none)
    if ('card' in made) expect(AgentChatQuestions.parse(made.card)).toEqual(made.card)
    const input = SPECS_MCP_TOOLS.ask_questions.input
    const issue = (q: Record<string, unknown>) => {
      const parsed = input.safeParse({ questions: [q] })
      return parsed.success ? null : parsed.error.issues[0]!.message
    }
    expect(issue({ question: 'Cancel?', options: ['Yes', 'No'], preselect: true })).toBe('preselect needs recommended: the option to show chosen')
    expect(issue({ question: 'Cancel?', preselect: true })).toBe('recommended, other and preselect go with options')
    expect(issue({ question: 'Cancel?', options: ['Yes', 'No'], recommended: 1, preselect: true })).toBeNull()
    expect(issue({ question: 'Cancel?', options: ['Yes', 'No'], recommended: 1, preselect: 'yes' })).not.toBeNull()
  })

  test('a question or option left empty, or an option repeated (case and spaces aside), is a problem the agent is told', () => {
    expect(questionsCardOf({ questions: [{ question: 'Fine?' }, { question: ' \n\t ' }] })).toEqual({ problem: 'questions[1].question is empty.' })
    expect(questionsCardOf({ questions: [{ question: 'Which?', options: ['A', '\u200f'] }] })).toEqual({ problem: 'questions[0].options[1] is empty.' })
    expect(questionsCardOf({ questions: [{ question: 'Which?', options: ['Postgres', 'MySQL', ' postgres '] }] })).toEqual({ problem: 'questions[0].options[2] repeats another option of the question ("postgres").' })
  })
})

describe('the answers a person sends', () => {
  const card: AgentChatQuestion[] = [
    { id: 'q1', kind: 'choice', text: 'Which database?', options: [{ id: 'a', label: 'PostgreSQL' }, { id: 'b', label: 'SQLite' }], recommended: 'a', other: true },
    { id: 'q2', kind: 'choice', text: 'How many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }], recommended: null, other: false },
    { id: 'q3', kind: 'text', text: 'Who signs off?' },
  ]
  const given = (over: Partial<AgentChatAnswers>): AgentChatAnswers => ({ messageId: MSG, skipped: false, answers: [], ...over })
  const refusal = (over: Partial<AgentChatAnswers>): unknown => {
    try {
      checkedAnswers(card, given(over))
      return null
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      return { code: err.code, details: err.details }
    }
  }
  const at = (path: string, message: string) => ({ code: 'validation_failed', details: [{ path, message }] })

  test('some or all of them, trimmed and in the card\'s order, the note trimmed and an empty one left out', () => {
    expect(
      checkedAnswers(card, given({ answers: [{ questionId: 'q3', text: ' Priya\r\nand Sam ' }, { questionId: 'q1', optionId: 'b' }], note: '  ' })),
    ).toEqual({ messageId: MSG, skipped: false, answers: [{ questionId: 'q1', optionId: 'b' }, { questionId: 'q3', text: 'Priya\nand Sam' }] })
    expect(checkedAnswers(card, given({ answers: [{ questionId: 'q1', text: 'CockroachDB' }], note: ' Keep it cheap ' }))).toEqual({
      messageId: MSG,
      skipped: false,
      answers: [{ questionId: 'q1', text: 'CockroachDB' }],
      note: 'Keep it cheap',
    })
    // a note alone is an answer too
    expect(checkedAnswers(card, given({ note: 'Ask me tomorrow' }))).toEqual({ messageId: MSG, skipped: false, answers: [], note: 'Ask me tomorrow' })
  })

  test('a skip, with or without a note, and never with answers', () => {
    expect(checkedAnswers(card, given({ skipped: true }))).toEqual({ messageId: MSG, skipped: true, answers: [] })
    expect(checkedAnswers(card, given({ skipped: true, note: ' Use defaults ' }))).toEqual({ messageId: MSG, skipped: true, answers: [], note: 'Use defaults' })
    expect(refusal({ skipped: true, answers: [{ questionId: 'q1', optionId: 'a' }] })).toEqual(at('body.answers.answers', 'must be empty when the questions are skipped'))
  })

  test('refuses what the card does not take, naming where', () => {
    expect(refusal({})).toEqual(at('body.answers.answers', 'answer at least one question, write a note, or skip the questions'))
    expect(refusal({ answers: [{ questionId: 'q4', optionId: 'a' }] })).toEqual(at('body.answers.answers.0.questionId', 'is not a question of this card'))
    expect(refusal({ answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q1', optionId: 'b' }] })).toEqual(at('body.answers.answers.1.questionId', 'answers a question twice'))
    expect(refusal({ answers: [{ questionId: 'q1', optionId: 'c' }] })).toEqual(at('body.answers.answers.0.optionId', 'is not an option of this question'))
    expect(refusal({ answers: [{ questionId: 'q1', optionId: 'a', text: 'and this' }] })).toEqual(at('body.answers.answers.0.text', 'give an option or another answer, not both'))
    expect(refusal({ answers: [{ questionId: 'q2', text: '4' }] })).toEqual(at('body.answers.answers.0.optionId', 'choose one of the options: this question takes no other answer'))
    expect(refusal({ answers: [{ questionId: 'q1', text: '   ' }] })).toEqual(at('body.answers.answers.0.text', 'must not be empty'))
    expect(refusal({ answers: [{ questionId: 'q1' }] })).toEqual(at('body.answers.answers.0.text', 'must not be empty'))
    expect(refusal({ answers: [{ questionId: 'q3', optionId: 'a' }] })).toEqual(at('body.answers.answers.0.optionId', 'this question has no options'))
    expect(refusal({ answers: [{ questionId: 'q3', text: ' \n ' }] })).toEqual(at('body.answers.answers.0.text', 'must not be empty'))
    // an id that only looks like one
    expect(refusal({ answers: [{ questionId: '__proto__' as never, optionId: 'a' }] })).toEqual(at('body.answers.answers.0.questionId', 'is not a question of this card'))
  })
})

describe('EAS-2: one question at a time', () => {
  const asked = {
    questions: [
      {
        question: 'Who approves above 5,000 euros?',
        topic: ' Who\ndecides ',
        why: ' \u202eTwo files disagree. ',
        options: [{ answer: ' Two people ', for: 'Safe\u0007', against: '  ', from: ' Meeting,\n14:05 ' }, 'The manager'],
        recommended: 0,
      },
      { question: 'Who owns the refunds?', topic: 'Who does what' },
    ],
    more: 4,
  }

  test('the card keeps what the question is about, why, both sides and how many come, on one line each; own words always count', () => {
    expect(questionsCardOf(asked, { oneByOne: true })).toEqual({
      card: [
        {
          id: 'q1',
          kind: 'choice',
          text: 'Who approves above 5,000 euros?',
          topic: 'Who decides',
          why: 'Two files disagree.',
          more: 4,
          options: [{ id: 'a', label: 'Two people', pro: 'Safe', from: 'Meeting, 14:05' }, { id: 'b', label: 'The manager' }],
          recommended: 'a',
          other: true,
        },
        { id: 'q2', kind: 'text', text: 'Who owns the refunds?', topic: 'Who does what', more: 4 },
      ],
    })
    expect(questionsCardOf({ questions: [{ question: 'Which?', options: [{ answer: 'A' }, { answer: ' a ' }] }] }, { oneByOne: true })).toEqual({ problem: 'questions[0].options[1] repeats another option of the question ("a").' })
    expect(questionsCardOf({ questions: [{ question: 'Which?', options: [{ answer: ' ' }, 'B'] }] }, { oneByOne: true })).toEqual({ problem: 'questions[0].options[0] is empty.' })
  })

  test('a decision whose answers show neither side goes back to the agent; one about going on, and a card with defaults, does not', () => {
    const problem = (q: object, more: object = {}) => {
      const made = questionsCardOf({ questions: [{ question: 'Who approves?', topic: 'Who decides', options: ['The manager', 'Two people'], ...q }], ...more }, { oneByOne: true })
      return 'problem' in made ? made.problem : null
    }
    expect(problem({})).toStartWith('questions[0].options say nothing of what speaks for and against them')
    expect(problem({ options: [{ answer: 'The manager', for: ' ' }, { answer: 'Two people', from: 'Brief' }] })).toContain('{"answer", "for", "against", "from"}')
    expect([
      problem({ options: [{ answer: 'The manager', against: 'Nobody looks twice' }, 'Two people'] }),
      problem({ topic: undefined }),
      problem({ recommended: 0, preselect: true }),
      problem({ options: undefined }),
      problem({}, { taken: [{ id: 'S1' }] }),
      'problem' in questionsCardOf({ questions: [{ question: 'Who approves?', topic: 'Who decides', options: ['The manager', 'Two people'] }] }) ? 'refused' : null,
    ]).toEqual([null, null, null, null, null, null])
  })

  test('an option that asks back is no answer: the agent is told to write the answer', () => {
    const asks = (option: string, oneByOne = true) => questionsCardOf({ questions: [{ question: 'Who approves?', options: ['The manager', option] }] }, { oneByOne })
    for (const option of ['Should this question be left out?', '別の人ですか？', 'هل يوافق المدير؟', '"Who else?"', 'Two people (or three?)']) {
      expect({ option, problem: 'problem' in asks(option) }).toEqual({ option, problem: true })
      expect({ option, problem: 'problem' in asks(option, false) }).toEqual({ option, problem: false })
    }
    expect(asks('Should this question be left out?')).toEqual({ problem: 'questions[0].options[1] is a question ("Should this question be left out?"). An option is an answer that the person can give: write the answer.' })
    for (const option of ['Nobody', 'The team "Any questions?" decides', 'A page with the title What now? and a list']) expect({ option, problem: 'problem' in asks(option) }).toEqual({ option, problem: false })
  })

  test('without Specs in full depth the card is the one from before', () => {
    expect(questionsCardOf(asked)).toEqual({
      card: [
        { id: 'q1', kind: 'choice', text: 'Who approves above 5,000 euros?', options: [{ id: 'a', label: 'Two people' }, { id: 'b', label: 'The manager' }], recommended: 'a', other: false },
        { id: 'q2', kind: 'text', text: 'Who owns the refunds?' },
      ],
    })
  })

  const card = (questionsCardOf(asked, { oneByOne: true }) as { card: AgentChatQuestion[] }).card
  const PERSON = '0193a1b2-0000-7000-8000-00000000b001'
  const given = (over: Partial<AgentChatAnswers>): AgentChatAnswers => ({ messageId: MSG, skipped: false, answers: [], ...over })
  const taken = (over: Partial<AgentChatAnswers>, ways = true): unknown => {
    try {
      return checkedAnswers(card, given(over), { ways })
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      return (err.details as Array<{ path: string }>)[0]!.path
    }
  }

  test('"I do not know", "Decide for me", somebody who is asked, "Enough" and another answer are taken', () => {
    const answers: AgentChatAnswers['answers'] = [{ questionId: 'q1', as: 'ask', personId: PERSON, text: ' You were there. ' }, { questionId: 'q2', as: 'unknown' }]
    expect(taken({ answers })).toEqual({ messageId: MSG, skipped: false, answers: [{ questionId: 'q1', as: 'ask', personId: PERSON, text: 'You were there.' }, { questionId: 'q2', as: 'unknown' }] })
    expect(taken({ enough: true })).toEqual({ messageId: MSG, skipped: false, answers: [], enough: true })
    expect(taken({ enough: true, answers: [{ questionId: 'q1', as: 'decide' }] })).toEqual({ messageId: MSG, skipped: false, answers: [{ questionId: 'q1', as: 'decide' }], enough: true })
    expect(taken({ changed: true, answers: [{ questionId: 'q1', text: 'Three' }] })).toEqual({ messageId: MSG, skipped: false, answers: [{ questionId: 'q1', text: 'Three' }], changed: true })
  })

  test('what does not go together is refused, naming where', () => {
    const at = 'body.answers.answers.0'
    const cases: Array<[string, Partial<AgentChatAnswers>]> = [
      [`${at}.optionId`, { answers: [{ questionId: 'q1', as: 'decide', optionId: 'a' }] }],
      [`${at}.text`, { answers: [{ questionId: 'q1', as: 'unknown', text: 'Hm' }] }],
      [`${at}.personId`, { answers: [{ questionId: 'q1', as: 'ask' }] }],
      [`${at}.personId`, { answers: [{ questionId: 'q1', as: 'decide', personId: PERSON }] }],
      [`${at}.personId`, { answers: [{ questionId: 'q1', optionId: 'a', personId: PERSON }] }],
      ['body.answers.changed', { changed: true, skipped: true }],
      ['body.answers.changed', { changed: true, enough: true }],
      ['body.answers.answers', { changed: true, note: 'Only a note' }],
      ['body.answers.enough', { enough: true, skipped: true }],
      ['body.answers.answers', {}],
    ]
    for (const [path, over] of cases) expect([JSON.stringify(over), taken(over)]).toEqual([JSON.stringify(over), path])
  })

  test('without Specs in full depth none of them is taken', () => {
    expect(taken({ enough: true }, false)).toBe('body.answers.enough')
    expect(taken({ changed: true, answers: [{ questionId: 'q1', optionId: 'a' }] }, false)).toBe('body.answers.changed')
    for (const as of ['unknown', 'decide'] as const) expect(taken({ answers: [{ questionId: 'q1', as }] }, false)).toBe('body.answers.answers.0.as')
    expect(taken({ answers: [{ questionId: 'q1', as: 'ask', personId: PERSON }] }, false)).toBe('body.answers.answers.0.as')
  })

  test('a plan is carried out for an answer, a note or "Decide for me", and for nothing else', () => {
    const picks = (over: Partial<AgentChatAnswers>) => picksPlan(given(over))
    expect(picks({ answers: [{ questionId: 'q1', optionId: 'a' }] })).toBe(true)
    expect(picks({ answers: [{ questionId: 'q1', optionId: 'a' }], enough: true })).toBe(true)
    expect(picks({ note: 'The first one, without the export' })).toBe(true)
    expect(picks({ answers: [{ questionId: 'q1', as: 'decide' }] })).toBe(true)
    expect(picks({ answers: [{ questionId: 'q1', as: 'unknown' }] })).toBe(false)
    expect(picks({ answers: [{ questionId: 'q1', as: 'ask', personId: PERSON }] })).toBe(false)
    expect(picks({ enough: true })).toBe(false)
    expect(picks({ skipped: true })).toBe(false)
    expect(picks({ changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] })).toBe(false)
  })
})
