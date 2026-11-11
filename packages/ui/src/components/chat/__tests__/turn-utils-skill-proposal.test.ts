/** A skill suggestion's card after a turn (SKL-08) is its own row and leaves the turn complete. */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn } from '../turn-utils'

describe('groupMessagesByTurn with a skill suggestion card', () => {
  it('keeps the finished turn complete (not interrupted) and shows the card as a system row', () => {
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'Add a test', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: 'Done.', timestamp: 2, turnId: 't1' },
      {
        id: 'sp1', role: 'info', content: 'Nexgile suggests a skill: add-node-test: Adds a test.', timestamp: 3,
        skillProposal: { id: 'ab12', kind: 'new', name: 'add-node-test', description: 'Adds a test.', draft: 'x', saveTo: ['global'], createdAt: 3, status: 'pending' },
      },
    ]
    const turns = groupMessagesByTurn(messages)
    const assistant = turns.find(turn => turn.type === 'assistant')
    expect(assistant && 'isComplete' in assistant ? assistant.isComplete : undefined).toBe(true)
    expect(assistant && 'isInterrupted' in assistant ? assistant.isInterrupted : false).toBeFalsy()
    const last = turns.at(-1)!
    expect(last.type).toBe('system')
    expect(last.type === 'system' ? last.message.skillProposal?.name : undefined).toBe('add-node-test')
  })
})
