import { describe, expect, it } from 'bun:test'
import { stallTimeoutFromEnv } from './task-runners'

describe('stallTimeoutFromEnv', () => {
  it('reads NEXGILE_TASK_STALL_TIMEOUT_MS in milliseconds; 0 turns the check off', () => {
    expect(stallTimeoutFromEnv({ NEXGILE_TASK_STALL_TIMEOUT_MS: '3000' })).toBe(3000)
    expect(stallTimeoutFromEnv({ NEXGILE_TASK_STALL_TIMEOUT_MS: ' 0 ' })).toBe(0)
  })
  it('ignores unset and malformed values (the default applies)', () => {
    expect(stallTimeoutFromEnv({})).toBeUndefined()
    expect(stallTimeoutFromEnv({ NEXGILE_TASK_STALL_TIMEOUT_MS: '' })).toBeUndefined()
    expect(stallTimeoutFromEnv({ NEXGILE_TASK_STALL_TIMEOUT_MS: '-5' })).toBeUndefined()
    expect(stallTimeoutFromEnv({ NEXGILE_TASK_STALL_TIMEOUT_MS: '15m' })).toBeUndefined()
  })
})
