/**
 * OPS-04's shared log conventions: the email rule, the leak rules and `checkLogLine`.
 */
import { describe, expect, test } from 'bun:test'
import { checkLogLine, EMAIL_ADDRESS, findLeaks, LOG_LEAK_RULES, maskMatch, redactEmailAddresses, REQUIRED_LOG_FIELDS, SERVICE_NAMES } from '../log-schema.ts'

const j = (...parts: string[]) => parts.join('')
const EMAIL = j('jane.doe+cloud', '@', 'mail.example.co.uk')

describe('email addresses', () => {
  test('masked wherever they are; SSH remotes, versions, digests, scoped packages and bare hosts are not addresses', () => {
    expect(redactEmailAddresses(`to ${EMAIL}, "${j('a', '@', 'b.io')}" <${j('x_y%z', '@', 'q-r.de')}>`, '[E]')).toBe('to [E], "[E]" <[E]>')
    for (const keep of ['git@github.com:acme/app.git', 'hono@4.11.4', 'postgres:16@sha256:ce81', '@nexgile/shared', 'x@localhost', 'a @ b.com', 'user@host']) {
      expect(redactEmailAddresses(keep, '[E]')).toBe(keep)
    }
    expect(redactEmailAddresses('no at sign here', '[E]')).toBe('no at sign here')
  })

  test('the shared global pattern keeps no state between calls', () => {
    for (let i = 0; i < 3; i++) expect(redactEmailAddresses(EMAIL, '[E]')).toBe('[E]')
    expect(EMAIL_ADDRESS.flags).toContain('g')
  })
})

describe('findLeaks', () => {
  test('one rule per shape, in order of position, with a masked match', () => {
    const text = `${j('gh', 's_', 'A'.repeat(30))} then ${EMAIL} then ${j('Bear', 'er ', 'abcdefgh123')}`
    const leaks = findLeaks(text)
    expect(leaks.map((l) => l.rule)).toEqual(['github-token', 'email', 'bearer'])
    expect(leaks[1]!.masked).toBe(maskMatch(EMAIL))
    expect(leaks.every((l) => text.slice(l.index, l.index + l.length).length === l.length)).toBe(true)
    expect(maskMatch('abcdefgh')).toBe('abcd… (8 characters)')
  })

  test('markers and prose are not leaks', () => {
    for (const ok of ['[REDACTED_EMAIL] ghs_[REDACTED] Bearer [REDACTED] Bearer [redacted:bearer] [redacted:jwt]', 'a Bearer token', 'Bearer authentication', 'task-12345678901234567890', 'eyJ alone']) {
      expect([ok, findLeaks(ok)]).toEqual([ok, []])
    }
  })

  test('every rule has hints that its own sample holds', () => {
    const samples: Record<string, string> = {
      email: EMAIL,
      'github-token': j('github', '_pat_', 'x'.repeat(20)),
      'anthropic-key': j('sk', '-ant-', 'k'.repeat(20)),
      'api-key': j('sk', '-', 'a1'.repeat(10)),
      bearer: j('Bear', 'er ', 'zzzz9999'),
      jwt: j('eyJ', 'hbGciOiJI', '.', 'eyJzdWIiOi'),
    }
    for (const rule of LOG_LEAK_RULES) {
      expect([rule.id, findLeaks(samples[rule.id]!).map((l) => l.rule)]).toEqual([rule.id, [rule.id]])
    }
  })
})

describe('checkLogLine', () => {
  const line = (over: Record<string, unknown> = {}) =>
    JSON.stringify({ ts: '2026-12-01T10:00:00.000Z', level: 'info', service: SERVICE_NAMES.platformApi, env: 'staging', version: 'abc', msg: 'ok', ...over })

  test('a good line, and a good access line', () => {
    expect(checkLogLine(line())).toEqual([])
    expect(checkLogLine(line({ event: 'request', request_id: 'r', route: 'x.y', method: 'GET', status: 200, duration_ms: 1.5 }))).toEqual([])
  })

  test('not JSON, not an object, missing or bad fields, a leak', () => {
    expect(checkLogLine('plain text')).toEqual(['not JSON'])
    expect(checkLogLine('[1]')).toEqual(['not a JSON object'])
    expect(checkLogLine('{}')).toEqual(REQUIRED_LOG_FIELDS.map((f) => `missing ${f}`))
    expect(checkLogLine(line({ level: 'trace', env: 'qa', ts: 'yesterday', service: 'other' }))).toEqual(['ts is not a date', 'unknown level "trace"', 'unknown env "qa"', 'unknown service "other"'])
    expect(checkLogLine(line({ event: 'request', status: '200' }))).toEqual([
      'access line without request_id', 'access line without route', 'access line without method', 'access line without duration_ms',
      'access line status is not a number', 'access line duration_ms is not a number',
    ])
    expect(checkLogLine(line({ msg: `to ${EMAIL}` }))).toEqual([`email: ${maskMatch(EMAIL)}`])
  })

  test('a given service is the only one accepted', () => {
    expect(checkLogLine(line(), { service: SERVICE_NAMES.runner })).toEqual(['unknown service "nexgile-platform-api"'])
    expect(checkLogLine(line({ service: SERVICE_NAMES.runner }))).toEqual([])
  })
})
