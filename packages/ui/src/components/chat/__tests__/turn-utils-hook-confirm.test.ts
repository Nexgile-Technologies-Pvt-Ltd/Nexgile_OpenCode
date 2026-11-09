/** An Agent Stop hook's confirm card after a turn (E7-5) is its own row and leaves the turn complete. */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn } from '../turn-utils'

describe('groupMessagesByTurn with a hook confirm card', () => {
  it('keeps the finished turn complete (not interrupted) and shows the card as a system row', () => {
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'Fix it', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: 'Fixed.', timestamp: 2, turnId: 't1' },
      {
        id: 'hc1', role: 'info', content: 'Run the tests?', timestamp: 3,
        hookConfirm: { hookId: 'tests', scope: 'project', hookName: 'Tests', actionType: 'shell', message: 'Run the tests?', options: [{ label: 'Run', value: 'run' }], status: 'pending' },
      },
    ]
    const turns = groupMessagesByTurn(messages)
    expect(turns.map(t => t.type)).toEqual(['user', 'assistant', 'system'])
    const assistant = turns[1] as Extract<(typeof turns)[number], { type: 'assistant' }>
    expect(assistant.isComplete).toBe(true)
    const system = turns[2] as Extract<(typeof turns)[number], { type: 'system' }>
    expect(system.message.hookConfirm?.status).toBe('pending')
  })
})
