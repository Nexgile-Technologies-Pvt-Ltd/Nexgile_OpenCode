import { describe, expect, it } from 'bun:test'
import { handleUserMessageIntent } from '../session'
import { processEvent } from '../../processor'
import type { SessionState, UserMessageIntentEvent } from '../../types'

function makeState(messages: any[]): SessionState {
  return {
    session: { id: 'session-1', messages, lastMessageAt: Date.now() } as any,
    streaming: null,
  }
}

const event = (overrides: Partial<UserMessageIntentEvent> = {}): UserMessageIntentEvent => ({
  type: 'user_message_intent',
  sessionId: 'session-1',
  messageId: 'backend-1',
  intent: 'question',
  ...overrides,
})

describe('handleUserMessageIntent', () => {
  it('marks the user message by its backend id', () => {
    const state = makeState([
      { id: 'backend-1', role: 'user', content: 'Why?' },
      { id: 'a-1', role: 'assistant', content: 'Because.' },
    ])
    const next = handleUserMessageIntent(state, event())
    expect((next.state.session.messages[0] as any).intent).toBe('question')
    expect((next.state.session.messages[1] as any).intent).toBeUndefined()
  })

  it('finds the optimistic bubble the renderer still shows', () => {
    const state = makeState([{ id: 'optimistic-1', role: 'user', content: 'Why?' }])
    const next = handleUserMessageIntent(state, event({ optimisticMessageId: 'optimistic-1' }))
    expect((next.state.session.messages[0] as any).intent).toBe('question')
  })

  it('leaves the state untouched when the message is unknown or already marked', () => {
    const unknown = makeState([{ id: 'other', role: 'user', content: 'Hi' }])
    expect(handleUserMessageIntent(unknown, event()).state).toBe(unknown)
    const marked = makeState([{ id: 'backend-1', role: 'user', content: 'Why?', intent: 'question' }])
    expect(handleUserMessageIntent(marked, event()).state).toBe(marked)
  })

  it('is routed by the event processor', () => {
    const state = makeState([{ id: 'backend-1', role: 'user', content: 'Why?' }])
    const next = processEvent(state, event() as any)
    expect((next.state.session.messages[0] as any).intent).toBe('question')
  })
})
