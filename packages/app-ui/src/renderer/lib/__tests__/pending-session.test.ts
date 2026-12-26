import { describe, expect, test } from 'bun:test'
import { PENDING_SESSION_ID, storedSessionId } from '../pending-session'

describe('a chat that is not made yet', () => {
  test('has no id to ask the server about', () => {
    expect(storedSessionId(PENDING_SESSION_ID)).toBeUndefined()
    expect(storedSessionId(undefined)).toBeUndefined()
    expect(storedSessionId('261226-keen-gold')).toBe('261226-keen-gold')
  })
})
