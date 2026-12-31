/** EAS-2: what the agent is told of asking one question at a time, and how a person's answers read that are none. */
import { describe, expect, test } from 'bun:test'
import { QUESTIONS_IN_A_ROW } from '@nexgile/platform-client'
import { buildAgentChatInstructions, renderAgentChatAnswers, renderAgentChatQuestions } from '../agent-chat-prompt.ts'
import { AGENT_CHAT_QUESTIONS_IN_A_ROW, agentChatCourseLines, agentChatOneQuestionLines, wayInWords } from '../one-question.ts'

const rules = (openPoints = true, writes = true) => agentChatOneQuestionLines({ openPoints, writes }).join('\n')

describe('the rules', () => {
  test('one question on a card, the most important first, its answers with both sides, and what a source says is not asked', () => {
    const text = rules()
    for (const rule of [
      'one question at a time',
      'where it asks for several, ask the most important one now',
      'look in what you did not read whole',
      'Never ask what a source says already',
      'What one source says and no other contradicts is settled',
      '`why`: one sentence',
      'two to four answers',
      '`for` and `against`',
      'Mark the one you recommend',
      '`more`: about how many questions',
      'Stop when another answer would change nothing',
      `after ${QUESTIONS_IN_A_ROW} questions at the latest`,
      'in any language',
      'ask your question again, with its card',
      'Ask again only what has another answer now',
      'never write it as if somebody had said it',
    ])
      expect(text).toContain(rule)
    expect(AGENT_CHAT_QUESTIONS_IN_A_ROW).toBe(QUESTIONS_IN_A_ROW)
  })

  test('what nobody decided is an assumption where the project has them, and is said beside the text where not', () => {
    expect(rules()).toContain('propose_open_point')
    expect(rules()).toContain('(OP-12)')
    expect(rules(false)).not.toMatch(/open_point|OP-12/)
    expect(rules(false)).toContain('say beside what rests on it that nobody has decided it')
  })

  test('an answer is named as a source by who may write', () => {
    expect(rules()).toContain('`written` is `answers`')
    expect(rules(true, false)).not.toContain('`written`')
  })

  test('they stand in the prompt in place of the old ones, only with the switch and only where the agent can ask', () => {
    const base: Parameters<typeof buildAgentChatInstructions>[0] = {
      project: { name: 'Invoices', key: 'INV', orgId: '0193a1b2-0000-7000-8000-0000000000e1', orgSlug: 'acme', projectId: '0193a1b2-0000-7000-8000-0000000000e2' },
      contextDocument: null,
      documents: [],
      repositories: [],
      toolsAvailable: true,
      knowledgeAvailable: false,
      questionsAvailable: true,
      writesAvailable: true,
    }
    const on = buildAgentChatInstructions({ ...base, oneQuestion: true })
    const off = buildAgentChatInstructions(base)
    expect(on).toContain('## One question at a time')
    expect(on).not.toContain('## When you need a decision')
    expect(off).not.toContain('One question at a time')
    expect(buildAgentChatInstructions({ ...base, questionsAvailable: false, oneQuestion: true })).not.toContain('One question at a time')
  })
})

test('where the course stands', () => {
  expect(agentChatCourseLines({ asked: 0, enough: false })[0]).toContain('one question on the card')
  expect(agentChatCourseLines({ asked: 1, enough: false })[0]).toStartWith('You have asked 1 question in a row. At most 9 more')
  expect(agentChatCourseLines({ asked: 1, enough: false })[0]).toContain('straight into the card')
  // what one source alone says is no question, at the second card as at the first
  expect(agentChatCourseLines({ asked: 1, enough: false })[0]).toContain('is settled and no question')
  expect(agentChatCourseLines({ asked: 10, enough: false })[0]).toContain('after that you may ask how to go on')
  expect(agentChatCourseLines({ asked: 10, enough: false })[0]).toContain('ask_questions is refused')
  expect(agentChatCourseLines({ asked: 2, enough: true })[0]).toContain('Write now')
})

describe('the message of the person', () => {
  const approve = {
    id: 'q1',
    kind: 'choice' as const,
    text: 'Who approves an invoice above 5,000 euros?',
    options: [
      { id: 'a', label: 'Two people', pro: 'Nobody pays alone', con: 'Slower', from: 'Meeting, 14:05' },
      { id: 'b', label: 'The manager' },
    ],
    recommended: 'a',
    other: true,
  }
  const mail = { id: 'q2', kind: 'text' as const, text: 'How do invoices arrive?' }

  test('says which answer is none, and why', () => {
    const said = renderAgentChatAnswers([approve, mail], { skipped: false, answers: [{ questionId: 'q1', as: 'decide' }, { questionId: 'q2', as: 'ask', point: 12 }] })
    expect(said).toContain('Decide for me.')
    expect(said).toContain('it waits for them as OP-12')
    expect(renderAgentChatAnswers([approve], { skipped: false, answers: [{ questionId: 'q1', as: 'unknown' }] })).toContain('I do not know. Leave it open.')
    expect(wayInWords({})).toBeNull()
  })

  test('"Enough" stands behind the answers that came with it, and alone', () => {
    const said = renderAgentChatAnswers([approve, mail], { skipped: false, enough: true, answers: [{ questionId: 'q1', optionId: 'b' }] })
    expect(said).toContain('The manager')
    expect(said).toEndWith('Ask nothing more, and write now with what you have.')
    expect(renderAgentChatAnswers([approve], { skipped: false, enough: true, answers: [] })).toBe('That is enough questions. Ask nothing more, and write now with what you have.')
  })

  test('a changed answer says what it was before, and nothing of the other questions of its card', () => {
    const said = renderAgentChatAnswers([approve, mail], { skipped: false, changed: true, answers: [{ questionId: 'q1', optionId: 'b' }] }, new Map([['q1', { questionId: 'q1', optionId: 'a' }]]))
    expect(said).toStartWith('I change my answer to an earlier question:')
    expect(said).toMatch(/Before: .*Two people/)
    expect(said).toMatch(/Now: .*The manager/)
    expect(said).not.toContain('How do invoices arrive?')
  })

  test('the agent reads its own card with both sides', () => {
    const said = renderAgentChatQuestions([approve])
    for (const words of ['Nobody pays alone', 'Slower', 'Meeting, 14:05']) expect(said).toContain(words)
  })
})
