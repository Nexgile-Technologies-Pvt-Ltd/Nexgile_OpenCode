/** QAL-1: what an Owner or Admin reads below an answer that failed: what the provider said last, and only when it belongs to that answer. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatMessage, AgentReadiness } from '@nexgile/platform-client'
import { connectionTrouble } from '../ConnectionTrouble'

const AT = '2026-12-29T03:03:07.000Z'
const failed = (errorCode: AgentChatMessage['errorCode'] = 'turn_failed') => ({ status: 'failed' as const, errorCode, createdAt: AT })
const readiness = (change: { code?: string; at?: string; canFix?: boolean } = {}): AgentReadiness => ({
  ready: true,
  reason: null,
  canFix: change.canFix ?? true,
  connection: { name: 'Shop', lastError: { code: change.code ?? 'service_error', at: change.at ?? '2026-12-29T03:03:56.000Z' } },
})

describe('connectionTrouble', () => {
  test('the name of the connection and the sentence of its error', () => {
    expect(connectionTrouble(failed(), readiness())).toEqual({ name: 'Shop', error: 'web.settings.ai.lastErrorService' })
    expect(connectionTrouble(failed(), readiness({ code: 'invalid_model' }))).toEqual({ name: 'Shop', error: 'web.settings.ai.lastErrorInvalidModel' })
    // an answer without a code, and a code that this build does not know
    expect(connectionTrouble(failed(null), readiness({ code: 'something_new' }))).toEqual({ name: 'Shop', error: 'web.settings.ai.lastErrorProvider' })
    expect(connectionTrouble(failed(), readiness({ code: 'constructor' }))?.error).toBe('web.settings.ai.lastErrorProvider')
  })

  test('an error that was reported before this answer began says nothing about it, but the same one is reported only every ten minutes', () => {
    expect(connectionTrouble(failed(), readiness({ at: '2026-12-29T02:53:10.000Z' }))).not.toBeNull()
    expect(connectionTrouble(failed(), readiness({ at: '2026-12-29T02:40:00.000Z' }))).toBeNull()
    expect(connectionTrouble(failed(), readiness({ at: 'no date' }))).toBeNull()
  })

  test('nothing for who may not change the connection, without an error, before the readiness is known, and for an answer with a reason of its own', () => {
    expect(connectionTrouble(failed(), readiness({ canFix: false }))).toBeNull()
    expect(connectionTrouble(failed(), { ...readiness(), connection: { name: 'Shop', lastError: null } })).toBeNull()
    expect(connectionTrouble(failed(), { ...readiness(), connection: null })).toBeNull()
    expect(connectionTrouble(failed(), null)).toBeNull()
    for (const code of ['cost_limit', 'timeout', 'context_full', 'runner_unavailable'] as const) expect(connectionTrouble(failed(code), readiness())).toBeNull()
    expect(connectionTrouble({ ...failed(), status: 'done' }, readiness())).toBeNull()
    expect(connectionTrouble({ ...failed(), status: 'canceled' }, readiness())).toBeNull()
  })
})
