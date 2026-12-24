import { describe, expect, it } from 'bun:test'
import { extractSessionMeta } from '../../../atoms/sessions'
import { deriveSessionMessagesLoadState } from '../../../lib/session-load'
import { processEvent } from '../../processor'
import type { SessionState } from '../../types'

// Restoring a checkpoint (KR-107) drops the restored prompt and everything after it, and puts the
// prompt back into the composer.

function makeState(messages: any[]): SessionState {
  return { session: { id: 'session-1', messages, lastMessageAt: 1, isProcessing: false } as any, streaming: null }
}

describe('messages_truncated', () => {
  const messages = [
    { id: 'u1', role: 'user', content: 'first', timestamp: 1 },
    { id: 'a1', role: 'assistant', content: 'one', timestamp: 2 },
    // Shown optimistically: the bubble keeps its own id and remembers the server's.
    { id: 'optimistic-2', serverId: 'u2', role: 'user', content: 'second', timestamp: 3 },
    { id: 'a2', role: 'assistant', content: 'two', timestamp: 4 },
  ]

  it('drops the prompt (found by its server id) and later messages, and puts the prompt in the composer in place of its text', () => {
    const result = processEvent(makeState(messages), {
      type: 'messages_truncated', sessionId: 'session-1', fromMessageId: 'u2', restoredPrompt: 'second',
    })
    expect(result.state.session.messages.map(m => m.id)).toEqual(['u1', 'a1'])
    // replace: restoring when the prompt is already in the box (put back by an earlier restore)
    // left it there twice
    expect(result.effects).toEqual([{ type: 'restore_input', text: 'second', replace: true }])
  })

  it('names the member who restored, whose box alone takes the prompt', () => {
    const result = processEvent(makeState(messages), {
      type: 'messages_truncated', sessionId: 'session-1', fromMessageId: 'u2', restoredPrompt: 'second', restoredBy: 'member-a',
    })
    expect(result.effects).toEqual([{ type: 'restore_input', text: 'second', replace: true, member: 'member-a' }])
  })

  it('puts a restored reply back replying to the message it answered', () => {
    const replyTo = { messageId: 'a1', role: 'assistant' as const, text: 'one' }
    const result = processEvent(makeState([...messages.slice(0, 2), { id: 'u2', role: 'user', content: 'why?', timestamp: 3, replyTo }]), {
      type: 'messages_truncated', sessionId: 'session-1', fromMessageId: 'u2', restoredPrompt: 'why?',
    })
    expect(result.effects).toEqual([{ type: 'restore_input', text: 'why?', replace: true, replyTo }])
  })

  // The count of the loaded chat stayed: "Failed to load conversation" stood where the chat was empty (#1112)
  it('leaves an empty chat that is ready, not one that failed to load', () => {
    const state = makeState(messages)
    Object.assign(state.session, { messageCount: 4, lastFinalMessageId: 'a2' })
    const { session } = processEvent(state, { type: 'messages_truncated', sessionId: 'session-1', fromMessageId: 'u1', restoredPrompt: 'first' }).state
    expect(session.messages).toEqual([])
    expect(deriveSessionMessagesLoadState({ session, sessionMeta: extractSessionMeta(session), messagesLoaded: true })).toMatchObject({ messagesReady: true, hasStaleLoadedFlag: false })
    const kept = processEvent(state, { type: 'messages_truncated', sessionId: 'session-1', fromMessageId: 'u2' }).state.session
    expect(extractSessionMeta(kept)).toMatchObject({ messageCount: 2, lastFinalMessageId: 'a1' })
  })

  it('ignores an unknown message', () => {
    const state = makeState(messages)
    const result = processEvent(state, { type: 'messages_truncated', sessionId: 'session-1', fromMessageId: 'nope' })
    expect(result.state).toBe(state)
    expect(result.effects).toEqual([])
  })
})

// THR-12: Undo rewind put the messages back on the server: the session is read again.
describe('messages_restored', () => {
  it('asks for the session to be read again', () => {
    const result = processEvent(makeState([{ id: 'u1', role: 'user', content: 'first', timestamp: 1 }]), { type: 'messages_restored', sessionId: 'session-1' })
    expect(result.effects).toEqual([{ type: 'refresh_session', sessionId: 'session-1' }])
    expect(result.state.streaming).toBeNull()
  })

  it('takes the restored prompt out of the message box: it is in the chat again', () => {
    const result = processEvent(makeState([{ id: 'u1', role: 'user', content: 'first', timestamp: 1 }]), { type: 'messages_restored', sessionId: 'session-1', prompt: 'second' })
    expect(result.effects).toEqual([{ type: 'refresh_session', sessionId: 'session-1' }, { type: 'take_back_input', text: 'second' }])
  })
})
