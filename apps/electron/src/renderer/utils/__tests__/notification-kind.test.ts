import { describe, expect, it } from 'bun:test'
import { classifyTurnEnd } from '../notification-kind'

describe('classifyTurnEnd', () => {
  it('is a success when the turn ends on an answer', () => {
    expect(classifyTurnEnd([
      { role: 'user' },
      { role: 'assistant', isIntermediate: true },
      { role: 'tool' },
      { role: 'assistant' },
    ])).toBe('success')
  })

  it('is a failure when the turn ends on an error, even after tool output', () => {
    expect(classifyTurnEnd([
      { role: 'user' },
      { role: 'tool' },
      { role: 'error' },
      { role: 'status' },
    ])).toBe('failure')
  })

  it('needs input when the turn ends on a plan or a sign-in request', () => {
    expect(classifyTurnEnd([{ role: 'user' }, { role: 'plan' }])).toBe('needsInput')
    expect(classifyTurnEnd([{ role: 'user' }, { role: 'auth-request' }, { role: 'info' }])).toBe('needsInput')
  })

  it('only looks at the end of the chat: an earlier error does not make a later answer a failure', () => {
    expect(classifyTurnEnd([
      { role: 'user' },
      { role: 'error' },
      { role: 'user' },
      { role: 'assistant' },
    ])).toBe('success')
  })

  it('treats an empty chat as a success', () => {
    expect(classifyTurnEnd([])).toBe('success')
  })
})
