import { describe, expect, it } from 'bun:test'
import { processEvent } from '../../processor'
import type { SessionState } from '../../types'

const state = (currentStatus?: { message: string; statusType?: string }): SessionState => ({
  session: { id: 's1', messages: [{ id: 'user', role: 'user', content: 'hello', timestamp: 1 }], lastMessageAt: 1, isProcessing: true, currentStatus } as unknown as SessionState['session'],
  streaming: null,
})
const waiting = (message: string) => ({ type: 'status', sessionId: 's1', message, statusType: 'waiting_for_tools' }) as const

describe('a message that waits for its tool servers (#1113)', () => {
  it('says which while it waits, adds no row to the chat, and ends without a trace', () => {
    const during = processEvent(state(), waiting('clock, desk')).state
    expect(during.session.currentStatus).toEqual({ message: 'clock, desk', statusType: 'waiting_for_tools' })
    expect(during.session.messages).toHaveLength(1)

    const after = processEvent(during, waiting('')).state
    expect(after.session.currentStatus).toBeUndefined()
    expect(after.session.messages).toHaveLength(1)
  })

  it('does not take away another status when its wait is over', () => {
    const compacting = { message: 'Compacting context...', statusType: 'compacting' }
    expect(processEvent(state(compacting), waiting('')).state.session.currentStatus).toEqual(compacting)
  })
})

describe('a message that waits for memory, because other chats work in a small workspace (LST-3)', () => {
  it('is a status while it lasts, adds no row to the chat, and ends without a trace', () => {
    const said = (message: string) => ({ type: 'status', sessionId: 's1', message, statusType: 'waiting_for_memory' }) as const
    const during = processEvent(state(), said('memory')).state
    expect(during.session.currentStatus).toEqual({ message: 'memory', statusType: 'waiting_for_memory' })
    expect(during.session.messages).toHaveLength(1)
    // the tool servers come next: the end of the first wait takes nothing away from the second
    const next = processEvent(during, waiting('clock')).state
    expect(processEvent(next, said('')).state.session.currentStatus).toEqual({ message: 'clock', statusType: 'waiting_for_tools' })
    expect(processEvent(during, said('')).state.session.currentStatus).toBeUndefined()
  })
})

describe('a model that thinks or writes a long step', () => {
  const atWork = (message: string) => ({ type: 'status', sessionId: 's1', message, statusType: 'model_at_work' }) as const

  it('is a status with its time, never a row of the chat, and ends without a trace', () => {
    const during = processEvent(state(), atWork('writing')).state
    expect(during.session.currentStatus).toMatchObject({ message: 'writing', statusType: 'model_at_work' })
    expect(during.session.currentStatus?.at).toBeGreaterThan(0)
    expect(during.session.messages).toHaveLength(1)
    expect(processEvent(during, atWork('')).state.session.currentStatus).toBeUndefined()
  })
})

describe('a step that waits for a yes at the own computer (CLI-7)', () => {
  it('the message keeps what it is, so that the chat shows it with its step and not as the end of the turn', () => {
    const said = (message: string, statusType: 'computer_waits' | 'computer_answered') => ({ type: 'info', sessionId: 's1', message, statusType, level: 'info', timestamp: 2 }) as const
    const { session } = processEvent(processEvent(state(), said('waits', 'computer_waits')).state, said('answered', 'computer_answered')).state
    expect(session.messages.slice(1).map(({ role, content, statusType }) => [role, content, statusType])).toEqual([['info', 'waits', 'computer_waits'], ['info', 'answered', 'computer_answered']])
    expect(session.isProcessing).toBe(true)
  })
})
