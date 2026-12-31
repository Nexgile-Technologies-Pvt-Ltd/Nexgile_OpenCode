/**
 * AGT-6 without a database: the copy of a chat that sharing it on a work item keeps (shares.ts `snapshotOf`), and the
 * Markdown `read_shared_chats` gives of it (`sharedChatMarkdown`).
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, type AgentChatQuestions, type SharedAgentChatMessage, type SharedAgentChatSummary } from '@nexgile/platform-client'
import { sharedChatMarkdown } from '../../../mcp/tools/read-shared-chats.ts'
import { snapshotOf } from '../shares.ts'
import type { AgentChatMessageRow } from '../store.ts'

let seq = 0
const at = (n: number) => new Date(Date.UTC(2026, 11, 19, 9, n))
function row(over: Partial<AgentChatMessageRow>): AgentChatMessageRow {
  seq += 1
  return {
    id: `0193a1b2-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    orgId: '0193a1b2-0000-7000-8000-00000000000a',
    chatId: '0193a1b2-0000-7000-8000-00000000000c',
    role: 'person',
    text: '',
    status: 'done',
    errorCode: null,
    seq,
    citations: [],
    taken: null,
    proposals: [],
    work: null,
    depth: null,
    several: null,
    severalResult: null,
    pages: [],
    writes: 0,
    toolsUnreachable: false,
    toolCalls: null,
    maxCostUsd: null,
    costUsd: null,
    model: null,
    knowledgeRead: [],
    modelFallback: false,
    answerModel: null,
    keptFiles: [],
    givenFiles: [],
    privateFiles: [],
    agentModel: null,
    repositoriesNotRead: [],
    codeRead: null,
    todo: null,
    todoSeq: null,
    stepCount: 0,
    failedSteps: 0,
    nothingWritten: 0,
    lastWritesFailed: 0,
    stepsSeq: null,
    helpers: [],
    helpersSeq: null,
    context: null,
    references: [],
    questions: null,
    answers: null,
    attachments: [],
    skillIds: [],
    skills: [],
    delivery: null,
    steeredInto: null,
    queuedAt: null,
    planOnly: false,
    isSummary: false,
    editedAt: null,
    task: null,
    createdAt: at(seq),
    finishedAt: null,
    ...over,
  }
}

const card: AgentChatQuestions = [
  { id: 'q1', kind: 'choice', text: 'How many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }], recommended: 'b', other: true },
  { id: 'q2', kind: 'text', text: 'Who signs off?' },
  { id: 'q3', kind: 'choice', text: 'Email or SMS?', options: [{ id: 'a', label: 'Email' }, { id: 'b', label: 'SMS' }], recommended: null, other: false },
]

describe('the copy a share keeps', () => {
  test('finished turns with text, citations, skill titles, a Questions card and the answers by their questions; a turn still answered is left out whole', () => {
    const asked = row({ role: 'agent', text: 'A few questions first.', questions: card, skills: [{ id: 's1', name: 'lockout', title: 'Lockout rules', deleted: false }] })
    const messages = [
      row({ text: 'Why 15 minutes? 🔒 日本語' }),
      row({ role: 'agent', text: 'Support asked for it.', citations: [{ kind: 'document', id: 'd1', title: 'Requirements', anchor: null } as never] }),
      row({ text: 'Lock after how many?' }),
      asked,
      row({ text: 'How many tries? 5 (written out for the agent)', answers: { messageId: asked.id, skipped: false, answers: [{ questionId: 'q1', optionId: 'b' }, { questionId: 'q2', text: 'Priya' }, { questionId: 'q9', text: 'gone' }, { questionId: 'q3' }], note: 'Keep it cheap' } }),
      row({ role: 'agent', text: '', status: 'failed', errorCode: 'runner_unavailable' }),
      row({ text: 'And the email?' }),
      row({ role: 'agent', text: 'Partly writ', status: 'streaming' }),
    ]
    const { messages: copy, textChars } = snapshotOf(messages)
    expect(copy.map((m) => [m.role, m.status, m.text])).toEqual([
      ['person', 'done', 'Why 15 minutes? 🔒 日本語'],
      ['agent', 'done', 'Support asked for it.'],
      ['person', 'done', 'Lock after how many?'],
      ['agent', 'done', 'A few questions first.'],
      ['person', 'done', ''],
      ['agent', 'failed', ''],
    ])
    expect(copy[1]!.citations).toHaveLength(1)
    expect(copy[3]!.skills).toEqual(['Lockout rules'])
    expect(copy[3]!.questions).toEqual([
      { text: 'How many tries?', options: ['3', '5'] },
      { text: 'Who signs off?', options: [] },
      { text: 'Email or SMS?', options: ['Email', 'SMS'] },
    ])
    // an option by its label, a text answer as written; a question not on the card or not answered is left out
    expect(copy[4]!.answers).toEqual({ skipped: false, items: [{ question: 'How many tries?', answer: '5' }, { question: 'Who signs off?', answer: 'Priya' }], note: 'Keep it cheap' })
    expect(copy[0]!.createdAt).toBe(messages[0]!.createdAt.toISOString())
    // what a message holds of the person's own files and references does not go to the item
    expect(Object.keys(copy[0]!).sort()).toEqual(['citations', 'createdAt', 'role', 'skills', 'status', 'text'])
    const expected =
      'Why 15 minutes? 🔒 日本語'.length + 'Support asked for it.'.length + 'Lock after how many?'.length + 'A few questions first.'.length +
      ('How many tries?35' + 'Who signs off?' + 'Email or SMS?EmailSMS').length + ('How many tries?5' + 'Who signs off?Priya' + 'Keep it cheap').length
    expect(textChars).toBe(expected)
  })

  test('a skipped card, a chat with nothing finished, the longest message', () => {
    const asked = row({ role: 'agent', text: 'Which?', questions: card })
    const skipped = snapshotOf([row({ text: 'Q' }), asked, row({ answers: { messageId: asked.id, skipped: true, answers: [] } })]).messages[2]!
    expect(skipped.answers).toEqual({ skipped: true, items: [], note: null })
    expect(snapshotOf([row({ text: 'Only a question' }), row({ role: 'agent', status: 'streaming' })]).messages).toEqual([])
    // a message as long as one may be is kept whole, an emoji at its end too
    const long = `${'x'.repeat(AGENT_CHAT_LIMITS.textChars - 2)}🔒`
    expect(snapshotOf([row({ text: 'Q' }), row({ role: 'agent', text: long })]).messages[1]!.text).toBe(long)
  })
})

describe('LIV-6: a chat that goes on from another one', () => {
  const asked = row({ text: 'Summary of the chat "Baskets"', isSummary: true })
  const failed = row({ role: 'agent', status: 'failed', isSummary: true })
  const summary = row({ role: 'agent', text: 'The higher number is kept.', isSummary: true })
  const talk = [row({ text: 'Which number?' }), row({ role: 'agent', text: 'The higher one.' })]

  test('its copy begins with the summary, without how it came to be', () => {
    const { messages, textChars } = snapshotOf([asked, failed, asked, summary, ...talk])
    expect(messages.map((m) => [m.role, m.summary, m.text])).toEqual([['agent', true, summary.text], ['person', undefined, 'Which number?'], ['agent', undefined, 'The higher one.']])
    expect(textChars).toBe(summary.text.length + 'Which number?The higher one.'.length)
    expect(sharedChatMarkdown({ title: 'Baskets (2)', sharedByName: 'Olivia Owner', sharedAt: '2026-12-28T10:00:00Z' } as SharedAgentChatSummary, messages as SharedAgentChatMessage[])).toContain('### Summary of the chat before this one\n\nThe higher number is kept.\n\n### Person')
  })

  test('a summary that failed, was stopped or is still written is not in it', () => {
    for (const status of ['failed', 'canceled', 'streaming'] as const) expect(snapshotOf([asked, row({ role: 'agent', text: 'Half', isSummary: true, status }), ...talk]).messages.map((m) => m.text)).toEqual(['Which number?', 'The higher one.'])
  })
})

describe('the Markdown of read_shared_chats', () => {
  const share: SharedAgentChatSummary = {
    id: '0193a1b2-0000-7000-8000-0000000000aa',
    chatId: '0193a1b2-0000-7000-8000-00000000000c',
    item: { id: '0193a1b2-0000-7000-8000-0000000000bb', key: 'NEX-12', title: 'Lock the account' },
    title: 'Why\n15 minutes?',
    messageCount: 4,
    sharedBy: '0193a1b2-0000-7000-8000-0000000000cc',
    sharedByName: 'Olivia Owner',
    sharedAt: '2026-12-19T09:30:00.000Z',
    canUnshare: false,
  }

  test('title, who shared it and when, each message under who wrote it, with skills, questions and answers', () => {
    const md = sharedChatMarkdown(share, [
      { role: 'person', text: 'Why 15 minutes?', status: 'done', citations: [], skills: [], createdAt: '2026-12-19T09:00:00.000Z' },
      { role: 'agent', text: 'Support asked.', status: 'done', citations: [], skills: ['Lockout rules'], questions: [{ text: 'How\nmany?', options: ['3', '5'] }, { text: 'Who?', options: [] }], createdAt: '2026-12-19T09:01:00.000Z' },
      { role: 'person', text: '', status: 'done', citations: [], skills: [], answers: { skipped: false, items: [{ question: 'How many?', answer: '5' }], note: 'Cheap' }, createdAt: '2026-12-19T09:02:00.000Z' },
      { role: 'agent', text: '', status: 'failed', citations: [], skills: [], createdAt: '2026-12-19T09:03:00.000Z' },
    ])
    expect(md).toBe(
      [
        '## Chat: Why 15 minutes?',
        '',
        'Shared by Olivia Owner on 2026-12-19, 4 messages.',
        '',
        '### Person',
        '',
        'Why 15 minutes?',
        '',
        '### Agent',
        '_Used skills: Lockout rules_',
        '',
        'Support asked.',
        '',
        'Questions:',
        '- How many? (3 / 5)',
        '- Who?',
        '',
        '### Person',
        '- How many?: 5',
        '',
        'Note: Cheap',
        '',
        '### Agent (failed)',
      ].join('\n'),
    )
  })

  test('a deleted sharer, an untitled chat, a skipped card', () => {
    const md = sharedChatMarkdown({ ...share, title: '  ', sharedBy: null, sharedByName: null }, [
      { role: 'person', text: '', status: 'done', citations: [], skills: [], answers: { skipped: true, items: [], note: null }, createdAt: '2026-12-19T09:02:00.000Z' },
    ])
    expect(md).toContain('## Chat: Untitled chat')
    expect(md).toContain('Shared by a deleted user on 2026-12-19, 1 message.')
    expect(md).toContain('Skipped the questions.')
  })
})
