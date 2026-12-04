/**
 * SAG-09 step 7's pure decisions: the person's daily answers (refused at the limit until the next UTC midnight) and
 * the room a chat has for a question and its answer.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS } from '@nexgile/platform-client'
import { chatRoomDecision, dailyTurnsDecision } from '../limits.ts'

const NOON = Date.UTC(2026, 11, 4, 12, 0, 0)

describe('dailyTurnsDecision', () => {
  test('under the limit: allowed, with the count', () => {
    expect(dailyTurnsDecision(0, 60, NOON)).toEqual({ allowed: true, used: 0 })
    expect(dailyTurnsDecision(59, 60, NOON)).toEqual({ allowed: true, used: 59 })
  })

  test('at or over the limit: refused until the next UTC midnight', () => {
    const d = dailyTurnsDecision(60, 60, NOON)
    expect(d).toEqual({ allowed: false, used: 60, retryAfterSeconds: 12 * 3600, resetsAt: new Date(Date.UTC(2026, 11, 5)) })
    expect(dailyTurnsDecision(61, 60, NOON).allowed).toBe(false)
  })

  test('a second before midnight waits one second, never zero', () => {
    const d = dailyTurnsDecision(60, 60, Date.UTC(2026, 11, 4, 23, 59, 59, 500))
    expect(d.allowed ? null : d.retryAfterSeconds).toBe(1)
  })

  test('a limit of 0 refuses every answer', () => {
    expect(dailyTurnsDecision(0, 0, NOON).allowed).toBe(false)
  })
})

describe('chatRoomDecision', () => {
  test('a question and its answer must both fit in the 200 messages', () => {
    expect(AGENT_CHAT_LIMITS.messagesPerChat).toBe(200)
    expect(chatRoomDecision(0)).toBe(true)
    expect(chatRoomDecision(198)).toBe(true)
    expect(chatRoomDecision(199)).toBe(false)
    expect(chatRoomDecision(200)).toBe(false)
  })
})
