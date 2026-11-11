/** hook_confirm: an Agent Stop hook's confirm card is added, then replaced as it is answered (E7-5). */
import { describe, expect, it } from 'bun:test'
import { processEvent } from '../../processor'
import type { AgentEvent, SessionState } from '../../types'

const card = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 'hookconfirm-1',
  role: 'info',
  content: 'Run the tests?',
  timestamp: 5,
  hookConfirm: { hookId: 'tests', scope: 'project', hookName: 'Tests', actionType: 'shell', message: 'Run the tests?', options: [{ label: 'Unit', value: 'unit' }], status, ...extra },
})

function state(messages: any[]): SessionState {
  return { session: { id: 's1', messages, lastMessageAt: 1, isProcessing: false } as any, streaming: null }
}

describe('hook_confirm', () => {
  it('adds the card, then updates it in place', () => {
    const assistant = { id: 'a1', role: 'assistant', content: 'Done.', timestamp: 4 }
    let s = processEvent(state([assistant]), { type: 'hook_confirm', sessionId: 's1', message: card('pending') } as unknown as AgentEvent).state
    expect(s.session.messages.map((m: any) => m.id)).toEqual(['a1', 'hookconfirm-1'])
    s = processEvent(s, { type: 'hook_confirm', sessionId: 's1', message: card('done', { choice: { label: 'Unit', value: 'unit' }, result: '3 passed' }) } as unknown as AgentEvent).state
    expect(s.session.messages).toHaveLength(2)
    expect((s.session.messages[1] as any).hookConfirm).toMatchObject({ status: 'done', result: '3 passed' })
  })
})
