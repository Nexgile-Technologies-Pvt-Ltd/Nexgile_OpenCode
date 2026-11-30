/**
 * The gateway probe's own parts (scripts/gateway-probe.ts, PLT-08 step 13): arguments, the cookie jar, the default
 * channel, percentiles and close descriptions. gateway.integration.ts runs the whole probe against a gateway.
 */
import { describe, expect, test } from 'bun:test'
import { defaultChannel, describeClose, parseProbeArgs, percentile, sessionCookieFromJar, UsageError } from '../scripts/gateway-probe.ts'

const ORG = '0195f3c2-6a1b-7000-8000-000000000001'
const WS = '0195f3c2-6a1b-7000-8000-000000000002'

describe('parseProbeArgs', () => {
  const base = ['--base', 'http://localhost:5180', '--org', ORG, '--workspace', WS, '--cookie-jar', '/tmp/jar']

  test('the required flags, with count 1 and a 30 s timeout by default', () => {
    expect(parseProbeArgs(base)).toEqual({ base: 'http://localhost:5180', org: ORG, workspace: WS, cookieJar: '/tmp/jar', channel: null, count: 1, rate: 40, timeoutMs: 30_000 })
    expect(parseProbeArgs([...base, '--channel', 'sessions:get', '--count', '1000', '--rate', '200', '--timeout-seconds', '5'])).toMatchObject({ channel: 'sessions:get', count: 1000, rate: 200, timeoutMs: 5_000 })
  })

  test('a missing flag, a flag without a value, an unknown flag, or a count out of range is a usage error', () => {
    for (const argv of [
      base.slice(2),
      [...base.slice(0, -1)],
      [...base, '--channel'],
      [...base, '--count', '--channel', 'x'],
      [...base, '--verbose', 'yes'],
      [...base, '--count', '0'],
      [...base, '--count', '1.5'],
      [...base, '--count', '100001'],
      [...base, '--timeout-seconds', '301'],
      [...base, '--rate', '0'],
    ]) {
      expect(() => parseProbeArgs(argv)).toThrow(UsageError)
    }
  })
})

describe('sessionCookieFromJar', () => {
  const now = 1_800_000_000
  const jar = (lines: string[]) => ['# Netscape HTTP Cookie File', '# https://curl.se/docs/http-cookies.html', '', ...lines].join('\n')

  test('the HttpOnly line of curl for the host, __Host- first', () => {
    const text = jar([`#HttpOnly_localhost\tFALSE\t/\tFALSE\t0\tnexgile_session\tdev-token`, `#HttpOnly_localhost\tFALSE\t/\tTRUE\t${now + 60}\t__Host-nexgile_session\thost-token`])
    expect(sessionCookieFromJar(text, 'localhost', now)).toEqual({ name: '__Host-nexgile_session', value: 'host-token' })
    expect(sessionCookieFromJar(jar([`localhost\tFALSE\t/\tFALSE\t0\tnexgile_session\tdev-token`]), 'localhost', now)).toEqual({ name: 'nexgile_session', value: 'dev-token' })
  })

  test('another host, an expired cookie, another cookie name, or a short line is not used', () => {
    expect(sessionCookieFromJar(jar([`other.test\tFALSE\t/\tFALSE\t0\tnexgile_session\tx`]), 'localhost', now)).toBeNull()
    expect(sessionCookieFromJar(jar([`localhost\tFALSE\t/\tFALSE\t${now - 1}\tnexgile_session\tx`]), 'localhost', now)).toBeNull()
    expect(sessionCookieFromJar(jar([`localhost\tFALSE\t/\tFALSE\t0\tnexgile_csrf\tx`]), 'localhost', now)).toBeNull()
    expect(sessionCookieFromJar(jar([`localhost nexgile_session x`]), 'localhost', now)).toBeNull()
  })

  test('a domain cookie (.example.com) is used for a subdomain, not for a look-alike host', () => {
    const text = jar([`.example.com\tTRUE\t/\tTRUE\t0\tnexgile_session\tv`])
    expect(sessionCookieFromJar(text, 'app.example.com', now)?.value).toBe('v')
    expect(sessionCookieFromJar(text, 'badexample.com', now)).toBeNull()
  })
})

test('the default channel is server:getStatus when registered, else the first registered invoke a viewer may call', () => {
  expect(defaultChannel(['sessions:get', 'server:getStatus'])).toBe('server:getStatus')
  expect(defaultChannel(['server:shuttingDown', 'sessions:sendMessage', 'server:getHealth', 'sessions:get'])).toBe('server:getHealth')
  expect(defaultChannel(['sessions:sendMessage', 'no:such-channel'])).toBeNull()
  expect(defaultChannel([])).toBeNull()
})

test('percentile is the nearest rank', () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1)
  expect(percentile(values, 50)).toBe(50)
  expect(percentile(values, 95)).toBe(95)
  expect(percentile([7], 95)).toBe(7)
  expect(Number.isNaN(percentile([], 50))).toBe(true)
})

test('a gateway close code is printed with its key; another code alone', () => {
  expect(describeClose({ code: 4101, reason: 'workspace_starting' })).toBe('4101 workspace_starting')
  expect(describeClose({ code: 4106, reason: 'role_changed' })).toBe('4106 session_ended (role_changed)')
  expect(describeClose({ code: 4106, reason: '' })).toBe('4106 session_ended')
  expect(describeClose({ code: 1006, reason: '' })).toBe('1006')
})
