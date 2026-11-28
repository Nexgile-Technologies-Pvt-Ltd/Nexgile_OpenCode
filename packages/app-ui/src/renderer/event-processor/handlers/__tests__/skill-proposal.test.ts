/** skill_proposal (SKL-08): a skill suggestion's card is added after the turn, then replaced as it is answered. */
import { describe, expect, it } from 'bun:test'
import { processEvent } from '../../processor'
import type { AgentEvent, SessionState } from '../../types'

const card = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 'skillproposal-ab12',
  role: 'info',
  content: 'Nexgile suggests a skill: add-node-test: Adds a test.',
  timestamp: 5,
  skillProposal: { id: 'ab12', kind: 'new', name: 'add-node-test', description: 'Adds a test.', draft: '---\nname: add-node-test\n---\n', saveTo: ['project', 'global'], createdAt: 5, status, ...extra },
})

function state(messages: any[]): SessionState {
  return { session: { id: 's1', messages, lastMessageAt: 1, isProcessing: false } as any, streaming: null }
}

describe('skill_proposal', () => {
  it('adds the card, then updates it in place', () => {
    const user = { id: 'u1', role: 'user', content: 'Add a test', timestamp: 3 }
    const assistant = { id: 'a1', role: 'assistant', content: 'Done.', timestamp: 4 }
    let s = processEvent(state([user, assistant]), { type: 'skill_proposal', sessionId: 's1', message: card('pending') } as unknown as AgentEvent).state
    expect(s.session.messages.map((m: any) => m.id)).toEqual(['u1', 'a1', 'skillproposal-ab12'])
    s = processEvent(s, { type: 'skill_proposal', sessionId: 's1', message: card('saved', { savedPath: '/r/.nexgile/skills/add-node-test/SKILL.md' }) } as unknown as AgentEvent).state
    expect(s.session.messages).toHaveLength(3)
    expect((s.session.messages[2] as any).skillProposal).toMatchObject({ status: 'saved' })
  })
})
