import { describe, expect, it } from 'bun:test'
import { processEvent } from '../../processor'
import type { AgentEvent, SessionState } from '../../types'

const SESSION_ID = 'session-1'

function makeState(messages: any[] = []): SessionState {
  return {
    session: { id: SESSION_ID, messages, lastMessageAt: 1, isProcessing: true } as any,
    streaming: null,
  }
}
const apply = (state: SessionState, event: AgentEvent): SessionState => processEvent(state, event).state
const compactUser = { id: 'u1', role: 'user', content: '/compact', timestamp: 1 }

describe('/compact in the chat', () => {
  it('shows "Compacting…" while it runs, then turns it into the saved marker', () => {
    let state = apply(makeState([compactUser]), { type: 'status', sessionId: SESSION_ID, message: 'Compacting conversation...', statusType: 'compacting' } as AgentEvent)
    expect(state.session.currentStatus?.statusType).toBe('compacting')
    expect(state.session.messages.at(-1)).toMatchObject({ role: 'status', statusType: 'compacting' })

    state = apply(state, { type: 'info', sessionId: SESSION_ID, message: 'Compacted context to fit within limits (from ~54,039 tokens)', statusType: 'compaction_complete' } as AgentEvent)
    expect(state.session.currentStatus).toBeUndefined()
    expect(state.session.messages.at(-1)).toMatchObject({ role: 'info', statusType: 'compaction_complete' })
  })

  it('drops a "Compacting…" line that is still there when the turn ends, so no spinner is left', () => {
    let state = apply(makeState([compactUser]), { type: 'status', sessionId: SESSION_ID, message: 'Compacting conversation...', statusType: 'compacting' } as AgentEvent)
    state = apply(state, { type: 'info', sessionId: SESSION_ID, message: 'Nothing to compact yet: this chat has no messages to summarize.' } as AgentEvent)
    state = apply(state, { type: 'complete', sessionId: SESSION_ID } as AgentEvent)
    expect(state.session.messages.some(m => m.role === 'status')).toBe(false)
    expect(state.session.messages.map(m => m.role)).toEqual(['user', 'info'])
    expect(state.session.isProcessing).toBe(false)
  })
})
