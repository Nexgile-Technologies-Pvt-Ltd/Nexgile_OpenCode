import { describe, expect, it } from 'bun:test'
import { processEvent } from '../../processor'
import type { SessionState } from '../../types'

function makeState(messages: any[]): SessionState {
  return { session: { id: 'session-1', messages, lastMessageAt: Date.now() } as any, streaming: null }
}

const thumbs = { emoji: '👍', by: 'agent' as const, at: 1 }

describe('message_reactions_updated', () => {
  it('sets the reactions of that message only', () => {
    const state = makeState([
      { id: 'u1', role: 'user', content: 'hi' },
      { id: 'a1', role: 'assistant', content: 'hello' },
    ])
    const next = processEvent(state, { type: 'message_reactions_updated', sessionId: 'session-1', messageId: 'a1', reactions: [thumbs] })
    expect((next.state.session.messages[1] as any).reactions).toEqual([thumbs])
    expect((next.state.session.messages[0] as any).reactions).toBeUndefined()
  })

  it('finds a bubble by its optimistic id', () => {
    const state = makeState([{ id: 'optimistic-1', role: 'user', content: 'hi' }])
    const next = processEvent(state, { type: 'message_reactions_updated', sessionId: 'session-1', messageId: 'msg-server', optimisticMessageId: 'optimistic-1', reactions: [thumbs] })
    expect((next.state.session.messages[0] as any).reactions).toEqual([thumbs])
  })

  it('finds a confirmed bubble by its server id', () => {
    const state = makeState([{ id: 'optimistic-1', serverId: 'msg-server', role: 'user', content: 'hi' }])
    const next = processEvent(state, { type: 'message_reactions_updated', sessionId: 'session-1', messageId: 'msg-server', reactions: [thumbs] })
    expect((next.state.session.messages[0] as any).reactions).toEqual([thumbs])
  })

  it('drops the field when the last reaction is taken back', () => {
    const state = makeState([{ id: 'a1', role: 'assistant', content: 'hello', reactions: [thumbs] }])
    const next = processEvent(state, { type: 'message_reactions_updated', sessionId: 'session-1', messageId: 'a1', reactions: [] })
    expect('reactions' in (next.state.session.messages[0] as any)).toBe(false)
  })

  it('leaves the state alone for an unknown message', () => {
    const state = makeState([{ id: 'u1', role: 'user', content: 'hi' }])
    const next = processEvent(state, { type: 'message_reactions_updated', sessionId: 'session-1', messageId: 'nope', reactions: [thumbs] })
    expect(next.state).toBe(state)
  })
})
