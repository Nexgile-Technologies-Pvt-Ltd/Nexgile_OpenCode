import { expect, test } from 'bun:test'
import { POSTGRES_MIN_VERSION } from '@nexgile/agent-runtime'

test('the oldest PostgreSQL is a major version', () => {
  expect(Number.isInteger(POSTGRES_MIN_VERSION)).toBe(true)
  expect(POSTGRES_MIN_VERSION).toBeGreaterThanOrEqual(16)
})
