import { describe, expect, it } from 'bun:test'
import { processEvent } from '../../processor'
import type { SessionState } from '../../types'

function makeState(messages: any[]): SessionState {
  return { session: { id: 'session-1', messages, lastMessageAt: Date.now() } as any, streaming: null }
}

describe('turn_model_routed', () => {
  it('records the model Auto picked on the turn\'s user message only', () => {
    const state = makeState([
      { id: 'u1', role: 'user', content: 'hi' },
      { id: 'a1', role: 'assistant', content: 'hello' },
    ])
    const route = { model: 'fake-mini', tier: 'fast' as const, source: 'heuristic' as const, reasons: ['small-talk'] }
    const next = processEvent(state, { type: 'turn_model_routed', sessionId: 'session-1', messageId: 'u1', route })
    expect((next.state.session.messages[0] as any).modelRoute).toEqual(route)
    expect((next.state.session.messages[1] as any).modelRoute).toBeUndefined()
  })

  it('leaves the state alone for an unknown message', () => {
    const state = makeState([{ id: 'u1', role: 'user', content: 'hi' }])
    const next = processEvent(state, { type: 'turn_model_routed', sessionId: 'session-1', messageId: 'nope', route: { model: 'm', tier: 'strong', source: 'single' } })
    expect(next.state).toBe(state)
  })
})

describe('turn_model_routed for an optimistic bubble', () => {
  it('finds the bubble by its optimistic id', () => {
    const state = makeState([{ id: 'optimistic-1', role: 'user', content: 'hi' }])
    const route = { model: 'fake-mini', tier: 'fast' as const, source: 'heuristic' as const }
    const next = processEvent(state, { type: 'turn_model_routed', sessionId: 'session-1', messageId: 'msg-server', optimisticMessageId: 'optimistic-1', route })
    expect((next.state.session.messages[0] as any).modelRoute).toEqual(route)
  })
})
