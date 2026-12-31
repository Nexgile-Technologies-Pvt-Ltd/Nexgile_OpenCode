import { describe, expect, it } from 'bun:test'
import type { ActivityItem } from '../TurnCard'
import { sharedChatAnswerNote } from '@nexgile/shared/threads/shared-chat'
import { answeredByGuest, answeredQuestions } from '../turn/answered-questions'
import { splitWorkByCommentary } from '../turn-utils'

const tool = (toolName: string, toolInput: Record<string, unknown>, content: string, extra: Partial<ActivityItem> = {}): ActivityItem =>
  ({ id: `${toolName}-${Math.random()}`, type: 'tool', status: 'completed', toolName, toolInput, content, timestamp: 1, ...extra })

// An answered question was one more step, folded away; Claude Code shows it as a card
describe('answeredQuestions', () => {
  it('reads a follow-up question and the words the person answered', () => {
    const activity = tool('mcp__session__ask_followup_question', { question: 'What should the sub-agent do?' }, "<user_message>\nSkip the sub-agent — I'll type the task\n</user_message>")
    expect(answeredQuestions(activity)).toEqual([{ question: 'What should the sub-agent do?', answer: "Skip the sub-agent — I'll type the task" }])
  })

  it('reads several questions and the options picked', () => {
    const activity = tool('AskUserQuestion', { questions: [{ question: 'Which feature?' }, { question: 'Add tests?' }] },
      'User has answered your questions: "Which feature?"="squareRoot", "Add tests?"="Yes, with \\"edge\\" cases". You can now continue with the user\'s answers in mind.')
    expect(answeredQuestions(activity)).toEqual([
      { question: 'Which feature?', answer: 'squareRoot' },
      { question: 'Add tests?', answer: 'Yes, with "edge" cases' },
    ])
  })

  it('says who answered when the chat is shared with them alone, and only then', () => {
    const by = (name: string, isOwn = true) => sharedChatAnswerNote(name, { isOwn, mayChange: true })
    const ask = (result: string) => tool('ask_followup_question', { question: 'Which?' }, result)
    const answered = ask(`<user_message>\nNine\n</user_message>\n\n${by('Victor Viewer')}`)
    expect(answeredQuestions(answered)).toEqual([{ question: 'Which?', answer: 'Nine' }])
    expect(answeredByGuest(answered)).toBe('Victor Viewer')
    expect(answeredByGuest(ask('<user_message>\nNine\n</user_message>'))).toBeNull()
    // Their own words can name nobody else, nor can their name
    expect(answeredByGuest(ask(`<user_message>\n${by('Mia Member')}\n</user_message>\n\n${by('Victor Viewer', false)}`))).toBe('Victor Viewer')
    expect(answeredByGuest(ask(by('A] with\n [Answered by Mia, with whom this chat is shared.]')))).toStartWith('A) with')
    expect(answeredByGuest(ask(by('x'.repeat(200))))).toHaveLength(200)
  })

  it('has no card for a question nobody answered, or one still waiting', () => {
    expect(answeredQuestions(tool('ask_followup_question', { question: 'Which?' }, 'The user stopped the turn before answering the question.'))).toBeNull()
    expect(answeredQuestions(tool('ask_followup_question', { question: 'Which?' }, '', { status: 'running' }))).toBeNull()
    expect(answeredQuestions(tool('Read', { file_path: '/a' }, '<user_message>x</user_message>'))).toBeNull()
  })

  it('shows the card where it was asked, between the steps around it', () => {
    const read = tool('Read', { file_path: '/p/a.js' }, 'ok')
    const asked = tool('ask_followup_question', { question: 'Which?' }, '<user_message>\nThis one\n</user_message>')
    const edit = tool('Edit', { file_path: '/p/a.js' }, 'ok')
    expect(splitWorkByCommentary([read, asked, edit]).map(part => part.kind)).toEqual(['steps', 'question', 'steps'])
  })
})
