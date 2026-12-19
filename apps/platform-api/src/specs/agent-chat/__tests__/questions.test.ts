/**
 * GRN-2 without a database (questions.ts): the Questions card `ask_questions` stores, and the person's answers checked
 * against it before they are written as their message.
 */
import { describe, expect, test } from 'bun:test'
import { AgentChatQuestions, type AgentChatAnswers, type AgentChatQuestion } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../../http/errors.ts'
import { checkedAnswers, questionsCardOf } from '../questions.ts'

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
