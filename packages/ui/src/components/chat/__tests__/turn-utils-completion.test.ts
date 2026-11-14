import { describe, it, expect } from 'bun:test'
import { groupMessagesByTurn, splitWorkByCommentary, formatTurnAsMarkdown, type AssistantTurn } from '../turn-utils'
import { ATTEMPT_COMPLETION_NUDGE } from '@nexgile/shared/modes'
import type { Message } from '@nexgile/core'

// attempt_completion's accepted result is the turn's answer, as the Coding Agent's completion row
const user: Message = { id: 'u1', role: 'user', content: 'Fix the typo', timestamp: 1000 }
const completion = (over: Partial<Message> = {}): Message => ({
  id: 't1',
  role: 'tool',
  content: '',
  timestamp: 1100,
  toolName: 'mcp__session__attempt_completion',
  toolUseId: 'tu-1',
  toolInput: { result: 'Fixed the typo in README.md.' },
  toolResult: 'Your result is shown to the user as your answer.',
  toolStatus: 'completed',
  ...over,
})
const assistantTurn = (messages: Message[]) => groupMessagesByTurn(messages, { isSessionProcessing: false }).find((turn): turn is AssistantTurn => turn.type === 'assistant')!

describe('groupMessagesByTurn attempt_completion', () => {
  it('shows the result as the response', () => {
    const turn = assistantTurn([user, completion()])
    expect(turn.response?.text).toBe('Fixed the typo in README.md.')
    expect(turn.response?.messageId).toBe('t1')
  })

  it('shows one accepted answer and preserves closing prose in expandable details', () => {
    const after = (content: string): Message => ({ id: 'a1', role: 'assistant', content, timestamp: 1200 })
    for (const text of ['Anything else?', 'The README typo has been corrected.', 'Fixed the typo in README.md.']) {
      const turn = assistantTurn([user, completion(), after(text)])
      expect(turn.response).toMatchObject({ text: 'Fixed the typo in README.md.', messageId: 't1' })
      expect(turn.activities.find(activity => activity.id === 'a1')).toMatchObject({ content: text, isCompletionNote: true })
      expect(splitWorkByCommentary(turn.activities, turn.response?.messageId).map(part => part.kind)).toEqual(['steps'])
      expect(formatTurnAsMarkdown(turn)).toContain(text)
    }
  })

  it('keeps progress commentary visible but puts the prose immediately before completion in details', () => {
    const turn = assistantTurn([user,
      { id: 'progress', role: 'assistant', content: 'Checking the file.', isIntermediate: true, timestamp: 1010 },
      { id: 'read', role: 'tool', toolName: 'Read', toolResult: 'contents', content: '', timestamp: 1020 },
      { id: 'summary', role: 'assistant', content: 'The typo is fixed.', isIntermediate: true, timestamp: 1030 },
      completion(),
    ])
    const parts = splitWorkByCommentary(turn.activities, turn.response?.messageId)
    expect(parts.filter(part => part.kind === 'text').map(part => part.activity.content)).toEqual(['Checking the file.'])
    expect(turn.activities.find(activity => activity.id === 'summary')?.isCompletionNote).toBe(true)
  })

  it('folds a completion-reminded child into one answer without mutating saved messages', () => {
    const messages: Message[] = [user,
      { id: 'early', role: 'assistant', content: 'I finished the task.', timestamp: 1020 },
      { id: 'nudge', role: 'user', content: ATTEMPT_COMPLETION_NUDGE, hidden: true, timestamp: 1030 },
      completion(),
      { id: 'closing', role: 'assistant', content: 'The task is complete.', timestamp: 1200 },
    ]
    const original = JSON.stringify(messages)
    const turns = groupMessagesByTurn(messages, { isSessionProcessing: false }).filter((turn): turn is AssistantTurn => turn.type === 'assistant')
    expect(turns).toHaveLength(1)
    expect(turns[0]!.response?.text).toBe('Fixed the typo in README.md.')
    expect(splitWorkByCommentary(turns[0]!.activities).map(part => part.kind)).toEqual(['steps'])
    expect(formatTurnAsMarkdown(turns[0]!)).toContain('I finished the task.')
    expect(formatTurnAsMarkdown(turns[0]!)).toContain('The task is complete.')
    expect(JSON.stringify(messages)).toBe(original)
    expect(groupMessagesByTurn(JSON.parse(original), { isSessionProcessing: false })).toEqual(groupMessagesByTurn(messages, { isSessionProcessing: false }))
  })

  it('does not fold ordinary follow-ups, other hidden wake-ups, or a failed completion reminder', () => {
    const early: Message = { id: 'early', role: 'assistant', content: 'Original answer.', timestamp: 1020 }
    for (const between of [
      { id: 'followup', role: 'user', content: 'Another task', timestamp: 1030 },
      { id: 'wake', role: 'user', content: 'Background task completed', hidden: true, timestamp: 1030 },
    ] satisfies Message[]) {
      const turns = groupMessagesByTurn([user, early, between, completion()], { isSessionProcessing: false })
      expect(turns.filter(turn => turn.type === 'assistant')).toHaveLength(2)
    }
    const failed = groupMessagesByTurn([user, early,
      { id: 'nudge', role: 'user', content: ATTEMPT_COMPLETION_NUDGE, hidden: true, timestamp: 1030 },
      completion({ isError: true, toolResult: 'Rejected' }),
    ], { isSessionProcessing: false })
    expect(failed.filter(turn => turn.type === 'assistant')).toHaveLength(2)
    expect((failed[1] as AssistantTurn).response?.text).toBe('Original answer.')
  })

  it('preserves closing text while streaming and keeps annotations with their original message', () => {
    const annotations: NonNullable<Message['annotations']> = [{
      id: 'ann-closing', schemaVersion: 1, createdAt: 1200, intent: 'highlight', body: [{ type: 'highlight' }],
      target: { source: { sessionId: 'session', messageId: 'closing' }, selectors: [{ type: 'text-quote', exact: 'additional', prefix: 'An ', suffix: ' detail.' }] },
      style: { color: 'yellow' },
    }]
    const closing: Message = { id: 'closing', role: 'assistant', content: 'An additional detail.', timestamp: 1200, isStreaming: true, annotations }
    const turn = groupMessagesByTurn([user, completion(), closing], { isSessionProcessing: true }).find((turn): turn is AssistantTurn => turn.type === 'assistant')!
    expect(turn.response?.messageId).toBe('t1')
    expect(turn.response?.text).toBe('Fixed the typo in README.md.')
    expect(turn.activities.find(activity => activity.id === 'closing')).toMatchObject({ messageId: 'closing', content: closing.content, status: 'running', isCompletionNote: true, annotations })
    expect(turn.response?.annotations).toBeUndefined()
    expect(turn.isComplete).toBe(false)
    const pending = groupMessagesByTurn([user, completion(), { ...closing, isPending: true }], { isSessionProcessing: true }).find((turn): turn is AssistantTurn => turn.type === 'assistant')!
    expect(pending.response?.text).toBe('Fixed the typo in README.md.')
    expect(splitWorkByCommentary(pending.activities).map(part => part.kind)).toEqual(['steps'])
    expect(pending.activities.find(activity => activity.id === 'closing')).toMatchObject({ annotations, isCompletionNote: true })
  })

  it('a refused call, or a sub-agent’s own, is not the answer', () => {
    expect(assistantTurn([user, completion({ isError: true, toolResult: '[ERROR] Not completed' })]).response?.text).not.toBe('Fixed the typo in README.md.')
    expect(assistantTurn([user, completion({ parentToolUseId: 'task-1' })]).response?.text).not.toBe('Fixed the typo in README.md.')
  })
})
