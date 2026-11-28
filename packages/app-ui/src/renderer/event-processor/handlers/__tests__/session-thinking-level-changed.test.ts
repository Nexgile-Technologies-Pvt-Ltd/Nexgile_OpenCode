import { describe, expect, it } from 'bun:test'
import { processEvent } from '../../processor'
import type { SessionState } from '../../types'

// Picking a model brings back the effort last picked with it (as Claude Code): the server sets the
// chat's effort and says so, and the chat's effort picker follows.
describe('session_thinking_level_changed', () => {
  it("sets the chat's effort and tells its effort picker", () => {
    const state: SessionState = { session: { id: 'session-1', messages: [], lastMessageAt: 1, isProcessing: false, thinkingLevel: 'low' } as any, streaming: null }
    const result = processEvent(state, { type: 'session_thinking_level_changed', sessionId: 'session-1', thinkingLevel: 'max' })
    expect(result.state.session.thinkingLevel).toBe('max')
    expect(result.effects).toEqual([{ type: 'thinking_level_changed', sessionId: 'session-1', thinkingLevel: 'max' }])
  })
})
