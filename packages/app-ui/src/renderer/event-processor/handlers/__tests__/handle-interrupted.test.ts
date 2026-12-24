import { describe, expect, it } from 'bun:test'
import { handleInterrupted } from '../session'
import type { SessionState, InterruptedEvent } from '../../types'

function makeState(messages: any[]): SessionState {
  return {
    session: {
      id: 'session-1',
      messages,
      lastMessageAt: Date.now(),
      isProcessing: true,
    } as any,
    streaming: null,
  }
}

describe('handleInterrupted (#616)', () => {
  describe('user-initiated stop (event.message present)', () => {
    it('removes queued bubbles AND emits restore_input', () => {
      const state = makeState([
        { id: 'msg-1', role: 'user', content: 'first' },
        { id: 'msg-2', role: 'user', content: 'queued one', isQueued: true },
        { id: 'msg-3', role: 'user', content: 'queued two', isQueued: true },
      ])

      const event: InterruptedEvent = {
        type: 'interrupted',
        sessionId: 'session-1',
        message: { id: 'info-1', role: 'info', content: 'Response interrupted', timestamp: 0 } as any,
        queuedMessages: ['queued one', 'queued two'],
      }

      const next = handleInterrupted(state, event)

      // queued bubbles dropped
      const ids = next.state.session.messages.map(m => m.id)
      expect(ids).not.toContain('msg-2')
      expect(ids).not.toContain('msg-3')
      // info message appended
      expect(ids).toContain('info-1')
      // restore_input effect emitted with combined text
      // and stopped_by_user: messages queued with Ctrl+Enter (kept in the app) go back too
      expect(next.effects).toEqual([
        { type: 'restore_input', text: 'queued one\n\nqueued two' },
        { type: 'stopped_by_user' },
      ])
      // isProcessing cleared
      expect(next.state.session.isProcessing).toBe(false)
    })

    it('puts a queued reply back replying to its message', () => {
      // A reply sent while the agent works waits in the queue (a reply is never steered in)
      const replyTo = { messageId: 'a-1', role: 'assistant' as const, text: 'Use Postgres' }
      const state = makeState([
        { id: 'msg-1', role: 'user', content: 'first' },
        { id: 'a-1', role: 'assistant', content: 'Use Postgres' },
        { id: 'msg-2', role: 'user', content: 'plain', isQueued: true },
        { id: 'msg-3', role: 'user', content: 'why this one?', isQueued: true, replyTo },
      ])
      const next = handleInterrupted(state, {
        type: 'interrupted',
        sessionId: 'session-1',
        message: { id: 'info-1', role: 'info', content: 'Response interrupted', timestamp: 0 } as any,
        queuedMessages: ['plain', 'why this one?'],
      })
      expect(next.effects[0]).toEqual({ type: 'restore_input', text: 'plain\n\nwhy this one?', replyTo })
    })

    it('removes a steered bubble the Stop took back (named by id), keeps the rest, restores its text', () => {
      // Sent while the agent wrote: shown as received ('accepted', not isQueued), never read by the model
      const state = makeState([
        { id: 'msg-1', role: 'user', content: 'Write an essay' },
        { id: 'a-1', role: 'assistant', content: 'Tea began in China' },
        { id: 'opt-2', role: 'user', content: 'Also remember PINEAPPLE-42', isQueued: false },
        { id: 'msg-3', role: 'user', content: 'An older message the model read' },
      ])
      const next = handleInterrupted(state, {
        type: 'interrupted',
        sessionId: 'session-1',
        message: { id: 'info-1', role: 'info', content: 'Response interrupted', timestamp: 0 } as any,
        queuedMessages: ['Also remember PINEAPPLE-42'],
        queuedMessageIds: ['msg-2', 'opt-2'],
      })
      expect(next.state.session.messages.map(m => m.id)).toEqual(['msg-1', 'a-1', 'msg-3', 'info-1'])
      expect(next.effects[0]).toEqual({ type: 'restore_input', text: 'Also remember PINEAPPLE-42' })
    })

    it('gives each member their own words back, with the reply that was theirs', () => {
      const ana = { id: 'member-a', name: 'Ana' }
      const ben = { id: 'member-b', name: 'Ben' }
      const replyTo = { messageId: 'a-1', role: 'assistant' as const, text: 'Tea began in China' }
      const next = handleInterrupted(makeState([
        { id: 'a-1', role: 'assistant', content: 'Tea began in China' },
        { id: 'm-1', role: 'user', content: 'from Ana', isQueued: true, author: ana },
        { id: 'm-2', role: 'user', content: 'from Ben', isQueued: true, author: ben, replyTo },
        { id: 'm-3', role: 'user', content: 'Ana again', isQueued: true, author: ana },
      ]), {
        type: 'interrupted',
        sessionId: 'session-1',
        message: { id: 'info-1', role: 'info', content: 'Response interrupted', timestamp: 0 } as any,
        queuedMessages: ['from Ana', 'from Ben', 'Ana again'],
        queuedMessageAuthors: [ana.id, ben.id, ana.id],
      })
      expect(next.effects).toEqual([
        { type: 'restore_input', text: 'from Ana\n\nAna again', member: ana.id },
        { type: 'restore_input', text: 'from Ben', member: ben.id, replyTo },
        { type: 'stopped_by_user' },
      ])
    })

    it('still works when no queued bubbles exist', () => {
      const state = makeState([
        { id: 'msg-1', role: 'user', content: 'first' },
      ])
      const event: InterruptedEvent = {
        type: 'interrupted',
        sessionId: 'session-1',
        message: { id: 'info-1', role: 'info', content: 'Response interrupted', timestamp: 0 } as any,
      }

      const next = handleInterrupted(state, event)
      expect(next.effects).toEqual([{ type: 'stopped_by_user' }])
      expect(next.state.session.messages.map(m => m.id)).toContain('info-1')
    })
  })

  describe('silent redirect (event.message absent)', () => {
    it('KEEPS queued bubbles in chat and does NOT emit restore_input (#616 fix)', () => {
      const state = makeState([
        { id: 'msg-1', role: 'user', content: 'first' },
        { id: 'msg-2', role: 'user', content: 'queued during run', isQueued: true },
      ])

      const event: InterruptedEvent = {
        type: 'interrupted',
        sessionId: 'session-1',
        // no message field — silent redirect
        queuedMessages: ['queued during run'],
        queuedMessageIds: ['msg-2'],
      }

      const next = handleInterrupted(state, event)

      // queued bubble must remain so the user sees it
      const ids = next.state.session.messages.map(m => m.id)
      expect(ids).toContain('msg-2')
      // no info bubble appended
      expect(ids).not.toContain('info-1')
      // critically: no restore_input effect — backend will auto-replay
      expect(next.effects).toEqual([])
      // isProcessing still gets cleared
      expect(next.state.session.isProcessing).toBe(false)
    })

    it('marks running tools as interrupted regardless of redirect type', () => {
      const state = makeState([
        { id: 'tool-1', role: 'tool', toolStatus: 'executing', toolResult: undefined },
      ])
      const event: InterruptedEvent = {
        type: 'interrupted',
        sessionId: 'session-1',
      }

      const next = handleInterrupted(state, event)
      const tool = next.state.session.messages[0] as any
      expect(tool.toolStatus).toBe('error')
      expect(tool.toolResult).toBe('Interrupted')
      expect(tool.isError).toBe(true)
    })
  })

  it('always strips transient status messages', () => {
    const state = makeState([
      { id: 'msg-1', role: 'user', content: 'hi' },
      { id: 'status-1', role: 'status', content: 'thinking…' },
    ])
    const event: InterruptedEvent = {
      type: 'interrupted',
      sessionId: 'session-1',
    }

    const next = handleInterrupted(state, event)
    const ids = next.state.session.messages.map(m => m.id)
    expect(ids).not.toContain('status-1')
    expect(ids).toContain('msg-1')
  })
})
