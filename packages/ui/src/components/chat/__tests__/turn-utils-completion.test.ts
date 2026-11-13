import { describe, it, expect } from 'bun:test'
import { groupMessagesByTurn, type AssistantTurn } from '../turn-utils'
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

  it('keeps words written after it below the result, unless the result already holds them', () => {
    const after = (content: string): Message => ({ id: 'a1', role: 'assistant', content, timestamp: 1200 })
    expect(assistantTurn([user, completion(), after('Anything else?')]).response).toMatchObject({ text: 'Fixed the typo in README.md.\n\nAnything else?', messageId: 'a1' })
    expect(assistantTurn([user, completion(), after('Fixed the typo in README.md.')]).response?.text).toBe('Fixed the typo in README.md.')
  })

  it('a refused call, or a sub-agent’s own, is not the answer', () => {
    expect(assistantTurn([user, completion({ isError: true, toolResult: '[ERROR] Not completed' })]).response?.text).not.toBe('Fixed the typo in README.md.')
    expect(assistantTurn([user, completion({ parentToolUseId: 'task-1' })]).response?.text).not.toBe('Fixed the typo in README.md.')
  })
})
