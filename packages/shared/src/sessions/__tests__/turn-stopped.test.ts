import { describe, expect, it } from 'bun:test'
import { createSessionHeader } from '../jsonl.ts'
import { endsStopped, RESPONSE_INTERRUPTED } from '../turn-stopped.ts'
import type { StoredSession } from '../types.ts'

const user = { id: 'u', type: 'user', content: 'Run the command sleep 90' }
const answer = { id: 'a', type: 'assistant', content: 'It runs now.' }
const stopped = { id: 'i', type: 'info', content: RESPONSE_INTERRUPTED }

describe('a chat whose last turn was stopped', () => {
  it('ends with the line of the Stop, whatever the agent wrote before', () => {
    expect(endsStopped([user, stopped])).toBe(true)
    expect(endsStopped([user, answer, stopped])).toBe(true)
    // as the app holds messages
    expect(endsStopped([{ role: 'user', content: 'Go' }, { role: 'info', content: RESPONSE_INTERRUPTED }])).toBe(true)
  })

  it('is no longer stopped once somebody wrote again', () => {
    expect(endsStopped([user, stopped, user])).toBe(false)
    expect(endsStopped([user, answer])).toBe(false)
    expect(endsStopped([user, { id: 'n', type: 'info', content: 'The model changed' }])).toBe(false)
    expect(endsStopped([])).toBe(false)
  })

  it('is told by the header, so that a list knows it without the messages', () => {
    const header = (messages: unknown[]) => createSessionHeader({ id: 's', workspaceRootPath: '/w', messages, tokenUsage: {} } as unknown as StoredSession)
    expect(header([user, answer, stopped]).lastTurnStopped).toBe(true)
    expect(header([user, answer])).not.toHaveProperty('lastTurnStopped', true)
  })
})
