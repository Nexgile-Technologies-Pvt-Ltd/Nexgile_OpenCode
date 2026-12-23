/** TRC-3: when people are asked about a withdrawn file, and what a person may say of one. */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_NO_ACCESS_DAYS, KNOWLEDGE_REASONS_BY_HAND, KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS, KNOWLEDGE_WITHDRAWAL_REASONS, KnowledgeMarkWithdrawnBody, withdrawalAsksFrom } from '../src/index.ts'

const AT = '2026-12-01T10:00:00.000Z'

describe('withdrawn files', () => {
  test('a lost right waits 7 days before anybody is asked; every other reason, and none, asks at once', () => {
    for (const reason of [...KNOWLEDGE_WITHDRAWAL_REASONS, null]) expect([reason, withdrawalAsksFrom({ at: AT, reason }).toISOString()]).toEqual([reason, reason === 'no_access' ? '2026-12-08T10:00:00.000Z' : AT])
    expect(KNOWLEDGE_NO_ACCESS_DAYS).toBe(7)
  })

  test('a person gives a reason of theirs and a note, or takes the mark back; what only a source can know is refused', () => {
    const body = (withdrawn: unknown) => KnowledgeMarkWithdrawnBody.safeParse({ withdrawn })
    expect(body(null).success).toBe(true)
    for (const reason of KNOWLEDGE_WITHDRAWAL_REASONS) expect([reason, body({ reason }).success]).toEqual([reason, (KNOWLEDGE_REASONS_BY_HAND as readonly string[]).includes(reason)])
    expect(body({ reason: 'archived', note: '  See the new policy.  ' }).data).toEqual({ withdrawn: { reason: 'archived', note: 'See the new policy.' } })
    expect(body({ reason: 'archived', note: 'x'.repeat(KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS + 1) }).success).toBe(false)
    for (const bad of [{ reason: 'archived', note: ' ' }, { note: 'no reason' }, { reason: 'archived', at: AT }, undefined]) expect(body(bad).success).toBe(false)
  })
})
