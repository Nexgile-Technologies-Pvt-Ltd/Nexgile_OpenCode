import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core/types'
import { finishToolsOfPause } from './turn-helpers'

const tool = (id: string, more: Partial<Message>): Message => ({ id, role: 'tool', content: '', timestamp: 1, toolName: 'Bash', toolUseId: id, ...more })

describe('the tools of a chat whose agent paused for a sign-in or for a yes to its plan', () => {
  it('have an end, as on the page that stood open; an end that one has, and what runs on behind the chat, stays', () => {
    const messages: Message[] = [
      { id: 'u', role: 'user', content: 'Look it up', timestamp: 1 },
      tool('asked', { toolStatus: 'executing' }),
      tool('beside', { toolStatus: 'pending' }),
      tool('partly', { toolStatus: 'executing', toolResult: 'one line' }),
      tool('failed', { toolStatus: 'error', toolResult: 'no', isError: true }),
      tool('behind', { toolStatus: 'backgrounded', isBackground: true, taskId: 't1' }),
    ]
    finishToolsOfPause(messages)
    expect(messages.slice(1).map(m => [m.toolStatus, m.toolResult])).toEqual([
      ['completed', ''], ['completed', ''], ['completed', 'one line'], ['error', 'no'], ['backgrounded', undefined],
    ])
    expect(messages[0]).toEqual({ id: 'u', role: 'user', content: 'Look it up', timestamp: 1 })
  })
})
