import { describe, expect, it } from 'bun:test'
import { usageOfSession } from '../coordinator-usage'

describe('usageOfSession', () => {
  it('is the usage of the coordinator\'s own chat', () => {
    expect(usageOfSession({ sessionId: 'coord-1', usage: 67_000 }, 'coord-1')).toBe(67_000)
  })

  it('is none after Restart coordinator, and in the next chat until its usage was read', () => {
    const read = { sessionId: 'coord-1', usage: 67_000 }
    expect(usageOfSession(read, undefined)).toBeUndefined()
    expect(usageOfSession(read, 'coord-2')).toBeUndefined()
    expect(usageOfSession(null, 'coord-2')).toBeUndefined()
  })
})
