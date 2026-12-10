/** WEB-17: a chat on a shared AI connection that fails for the connection's sake is reported as `runner.warning`. */
import { describe, expect, test } from 'bun:test'
import { AI_CONNECTION_ERROR_CODES } from '@nexgile/platform-client'
import { runnerEventRejection } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { onLogEvent } from '../../log.ts'
import { CONNECTION_ERROR_REPORT_GAP_MS, connectionErrorReporter } from '../org-ai-connection-errors.ts'

function harness(o: { sessions?: Record<string, string | undefined>; defaultConnection?: string | null; version?: number | null } = {}) {
  const sent: RunnerEventEntry[] = []
  const clock = { now: Date.parse('2026-12-09T10:00:00.000Z') }
  const sessions = o.sessions ?? { s1: 'org-acme-openai' }
  const report = connectionErrorReporter({
    connectionOf: (id) => sessions[id],
    defaultConnection: () => (o.defaultConnection === undefined ? 'mine' : o.defaultConnection),
    settingsVersion: () => (o.version === undefined ? 4 : o.version),
    emit: (events) => sent.push(...events),
    now: () => clock.now,
  })
  return { sent, clock, report }
}

const typedError = (code: string, sessionId = 's1') => ({ type: 'typed_error', sessionId, error: { code, title: 'Invalid API key', message: '401 Incorrect API key provided: sk-proj-abcd…' } })

describe('connectionErrorReporter', () => {
  test("a refused key on a shared connection: one runner.warning with its slug, code and settings version, PLT-15's schema, no text", () => {
    const { sent, report } = harness()
    report(typedError('invalid_api_key'))
    expect(sent).toEqual([
      { id: expect.any(String), type: 'runner.warning', at: '2026-12-09T10:00:00.000Z', data: { code: 'org_ai_connection_error', connectionSlug: 'org-acme-openai', errorCode: 'invalid_api_key', settingsVersion: 4 } },
    ])
    expect(runnerEventRejection(sent[0] as never)).toBeNull()
    expect(JSON.stringify(sent)).not.toContain('Incorrect')
    expect(JSON.stringify(sent)).not.toContain('sk-proj')
  })

  test('every connection error code is reported; errors of the request itself, plain errors and other events are not', () => {
    for (const code of AI_CONNECTION_ERROR_CODES) {
      const { sent, report } = harness()
      report(typedError(code))
      expect([code, sent.length]).toEqual([code, 1])
    }
    const { sent, report } = harness()
    for (const code of ['image_too_large', 'model_refusal', 'invalid_request', 'mcp_unreachable', 'mcp_auth_required', 'empty_response', 'response_too_large', 'unknown_error', 'queued_message_replay_failed'])
      report(typedError(code))
    report({ type: 'error', sessionId: 's1', error: '401 Unauthorized' })
    report({ type: 'text_complete', sessionId: 's1' })
    report({ type: 'typed_error', sessionId: 's1' })
    report({ type: 'typed_error', error: { code: 'invalid_api_key' } })
    report(null as never)
    expect(sent).toEqual([])
  })

  test("only org- connections: the workspace's own one is never reported; without a connection, the default counts", () => {
    const own = harness({ sessions: { s1: 'my-openai' } })
    own.report(typedError('invalid_api_key'))
    expect(own.sent).toEqual([])

    const byDefault = harness({ sessions: { s1: undefined }, defaultConnection: 'org-deepseek' })
    byDefault.report(typedError('rate_limited'))
    expect(byDefault.sent.map((e) => (e.data as { connectionSlug: string }).connectionSlug)).toEqual(['org-deepseek'])

    const ownDefault = harness({ sessions: { s1: undefined }, defaultConnection: 'mine' })
    ownDefault.report(typedError('rate_limited'))
    const none = harness({ sessions: {}, defaultConnection: null })
    none.report(typedError('rate_limited'))
    const bad = harness({ sessions: { s1: 'org-Not Valid' } })
    bad.report(typedError('rate_limited'))
    expect([...ownDefault.sent, ...none.sent, ...bad.sent]).toEqual([])
  })

  test('nothing before the organisation settings were ever applied', () => {
    const { sent, report } = harness({ version: null })
    report(typedError('invalid_api_key'))
    expect(sent).toEqual([])
  })

  test('one warning per connection and code every 10 minutes; another code or connection is its own', () => {
    const { sent, clock, report } = harness({ sessions: { s1: 'org-acme-openai', s2: 'org-deepseek' } })
    const lines: Array<Record<string, unknown>> = []
    const off = onLogEvent((event, fields) => {
      if (event === 'org_ai_settings.connection_error') lines.push(fields)
    })
    try {
      report(typedError('invalid_api_key'))
      report(typedError('invalid_api_key'))
      report(typedError('rate_limited'))
      report(typedError('invalid_api_key', 's2'))
      clock.now += CONNECTION_ERROR_REPORT_GAP_MS - 1
      report(typedError('invalid_api_key'))
      clock.now += 1
      report(typedError('invalid_api_key'))
    } finally {
      off()
    }
    expect(sent.map((e) => [(e.data as { connectionSlug: string }).connectionSlug, (e.data as { errorCode: string }).errorCode])).toEqual([
      ['org-acme-openai', 'invalid_api_key'],
      ['org-acme-openai', 'rate_limited'],
      ['org-deepseek', 'invalid_api_key'],
      ['org-acme-openai', 'invalid_api_key'],
    ])
    expect(lines.map((l) => l.sent)).toEqual([true, false, true, true, false, true])
    expect(JSON.stringify(lines)).not.toContain('Incorrect')
  })

  test('the general provider_error waits 10 minutes after a precise code for the same connection; a precise one is always sent', () => {
    const { sent, clock, report } = harness({ sessions: { s1: 'org-acme-openai', s2: 'org-deepseek' } })
    // A chat's title reports a refused key as provider_error; the chat's own invalid_api_key comes first or after
    report(typedError('invalid_api_key'))
    report(typedError('provider_error'))
    // another connection's general code is its own
    report(typedError('provider_error', 's2'))
    // the general code first, then the precise one: both, the precise one last
    report(typedError('invalid_model', 's2'))
    clock.now += CONNECTION_ERROR_REPORT_GAP_MS - 1
    report(typedError('provider_error'))
    clock.now += 1
    report(typedError('provider_error'))
    expect(sent.map((e) => [(e.data as { connectionSlug: string }).connectionSlug, (e.data as { errorCode: string }).errorCode])).toEqual([
      ['org-acme-openai', 'invalid_api_key'],
      ['org-deepseek', 'provider_error'],
      ['org-deepseek', 'invalid_model'],
      ['org-acme-openai', 'provider_error'],
    ])
    // and the general code is still held to once in 10 minutes by itself
    report(typedError('provider_error'))
    expect(sent).toHaveLength(4)
  })

  test('a lookup that throws reports nothing and does not throw', () => {
    const sent: RunnerEventEntry[] = []
    const report = connectionErrorReporter({
      connectionOf: () => {
        throw new Error('the session is gone')
      },
      defaultConnection: () => 'org-acme',
      settingsVersion: () => 1,
      emit: (events) => sent.push(...events),
    })
    expect(() => report(typedError('invalid_api_key'))).not.toThrow()
    expect(sent).toEqual([])
  })
})
