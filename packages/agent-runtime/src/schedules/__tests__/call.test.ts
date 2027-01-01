/** What a schedule may say about a web address that it calls (STP-6, #2174), and what goes out for one time. */
import { describe, expect, test } from 'bun:test'
import { CALL_METHODS, changes, inputOfCall, isCallId, isCallKey, type ScheduleCall, scheduleSchema, tellsAfter, wayOfCall, whyNoCall } from '../index.ts'
import { problemsOfKey } from '../setting.ts'

const CALL = { connection: 'stock', method: 'POST', path: '/stock/export', body: '{"day":"{{day_before}}"}' }
const read = (call: object, more: object = {}) => scheduleSchema.safeParse({ title: 'Export the stock', at: ['0 6 * * *'], timeZone: 'Europe/Berlin', call: { ...CALL, ...call }, ...more })
/** The first thing that is wrong, with its field. */
const wrong = (call: object, more: object = {}): string | null => {
  const issue = read(call, more).error?.issues[0]
  if (!issue) return null
  const inside = issue.code === 'invalid_key' ? issue.issues[0]!.message : issue.message
  return `${issue.path.join('.')}: ${inside}`
}
const parsed = (call: object = {}): ScheduleCall => read(call).data!.call!

describe('a call in a setting', () => {
  test('is as short as its method and its path, and has usual values for the rest', () => {
    const call = scheduleSchema.parse({ title: 'x', at: ['0 6 * * *'], call: { connection: 'stock', method: 'GET', path: '' } }).call!
    expect(wayOfCall(call)).toEqual({ connection: 'stock', changes: false, within: 30, keyHeader: null })
    expect(tellsAfter(call)).toEqual({ failed: 3, slowerThanMs: null })
    expect(wayOfCall(parsed({ sameTwice: {} }))).toMatchObject({ changes: true, keyHeader: 'Idempotency-Key' })
    expect(wayOfCall(parsed({ sameTwice: { header: 'X-Once' } }))).toMatchObject({ keyHeader: 'X-Once' })
    expect(tellsAfter(parsed({ tell: { failed: 0, slowerThan: 10 } }))).toEqual({ failed: 0, slowerThanMs: 10_000 })
    expect(CALL_METHODS.filter(changes)).toEqual(['POST', 'PUT', 'PATCH', 'DELETE'])
  })

  test('never leads anywhere but behind the address of its connection', () => {
    for (const path of ['https://elsewhere.example.com/x', '//elsewhere.example.com/x', 'file:///etc/passwd', 'javascript:alert(1)']) expect(wrong({ path })).toStartWith('call.path: is a whole address.')
    for (const path of ['/../admin', '/..', '/a/../../b', '/%2e%2e/admin', '/a/%2E%2e/../../x', '/.%2e/admin']) expect(wrong({ path })).toBe('call.path: leads out of the address of the connection')
    for (const path of ['stock', ' /stock', '?day=1', '@elsewhere.example.com']) expect(wrong({ path })).toStartWith('call.path: has to begin with "/"')
    for (const path of ['/a#b', '/a\\b', '/a\nb', '/a\u0000b']) expect(wrong({ path })).toContain('holds a sign that cannot stand in an address')
    for (const path of ['', '/', '/stock?day={{day_before}}&to=a%20b', '/lager/größe/übersicht', '/a/b/../c', '/x?next=/../y', '/在庫']) expect(wrong({ path })).toBeNull()
  })

  test('holds no secret: its sign-in belongs to the connection', () => {
    for (const name of ['Authorization', 'Proxy-Authorization', 'X-Api-Key', 'api-key', 'X-Auth-Token', 'x-access-token', 'Client-Secret', 'X-Password']) expect(wrong({ headers: { [name]: 'x' } })).toContain('call.headers')
    expect(wrong({ headers: { 'Accept-Language': 'de', 'X-Department': '{{month}}' } })).toBeNull()
    expect(wrong({ headers: { 'X-A': 'a\r\nHost: elsewhere.example.com' } })).toBe('call.headers.X-A: has a sign in it that cannot be sent in a header')
    expect(wrong({ headers: { 'X-A': '1', 'x-a': '2' } })).toBe('call.headers: name a header twice')
    expect(wrong({ headers: Object.fromEntries(Array.from({ length: 31 }, (_, n) => [`X-${n}`, 'x'])) })).toBe('call.headers: are more than 30')
  })

  test('says only what goes together', () => {
    expect(wrong({ method: 'GET' })).toBe('call.body: cannot be sent with GET. Take POST, or leave it out')
    expect(wrong({ method: 'HEAD', body: undefined, expects: { from: 200, to: 200, contains: 'ok' } })).toStartWith('call.expects.contains: ')
    expect(wrong({ method: 'GET', body: undefined, sameTwice: {} })).toStartWith('call.sameTwice: ')
    expect(wrong({ sameTwice: {}, headers: { 'idempotency-key': 'mine' } })).toStartWith('call.headers: has the header that carries the key')
    expect(wrong({ expects: { from: 300, to: 200 } })).toBe('call.expects: begins behind its end')
    expect(wrong({ expects: { from: 100, to: 200 } })).toStartWith('call.expects.from: ')
    expect(wrong({ within: 301 })).toStartWith('call.within: ')
    expect(wrong({ within: 10, tell: { slowerThan: 10 } })).toStartWith('call.tell.slowerThan: is never reached')
    expect(wrong({ body: 'x'.repeat(100_001) })).toStartWith('call.body: ')
    expect(wrong({ body: '{{day}} {{yesterday}}' })).toStartWith('call.body: has "{{yesterday}}", and there is no such value of the time.')
    expect(wrong({ method: 'TRACE' })).toStartWith('call.method: ')
    expect(wrong({ connection: 'https://x' })).toBe('call.connection: is not the name of a connection')
    expect(wrong({ url: 'https://elsewhere.example.com' })).toContain('call')
  })

  test('stands under a name of its own, and never beside what belongs to a workflow', () => {
    expect([isCallKey('call__k3f9a2xy'), isCallKey('refunds_refund__k3f9a2xy'), isCallKey('call__K3f9a2xy'), isCallKey('call__')]).toEqual([true, false, false, false])
    expect([isCallId('call._k3f9a2xy'), isCallId('call.address._k3f9a2xy')]).toEqual([true, false])
    const value = read({}).data!
    expect(problemsOfKey('call__k3f9a2xy', value)).toEqual([])
    expect(problemsOfKey('refunds_refund__k3f9a2xy', value)).not.toEqual([])
    const { call: _, ...without } = value
    expect(problemsOfKey('call__k3f9a2xy', without)).not.toEqual([])
  })
})

describe('what goes out', () => {
  test('has the values of its planned time in the path, the headers and the body', () => {
    const call = parsed({ path: '/export/{{year}}?from={{month_start}}&day={{ day_before }}', headers: { 'X-Month': '{{last_month}}' }, body: '{"day":"{{day_before}}","at":"{{moment}}","raw":"{ {day} }"}', expects: { from: 200, to: 204, contains: 'ok' } })
    // 1 January in Berlin, 31 December in UTC
    expect(inputOfCall(call, new Date('2026-12-31T23:10:00Z'), 'Europe/Berlin')).toEqual({
      method: 'POST', path: '/export/2027?from=2027-01-01&day=2026-12-31', headers: [{ name: 'X-Month', value: '2026-12' }],
      body: '{"day":"2026-12-31","at":"2026-12-31T23:10:00.000Z","raw":"{ {day} }"}', good_from: 200, good_to: 204, contains: 'ok',
    })
    expect(inputOfCall(parsed({ body: undefined }), new Date(0), 'UTC')).toEqual({ method: 'POST', path: '/stock/export', headers: [], good_from: 200, good_to: 299 })
  })
})

test('a connection cannot be called when it is gone, of another kind, of people, or signs in inside of a message', () => {
  expect(whyNoCall(undefined)).toBe('gone')
  expect(whyNoCall({ kind: 'sql', settings: {} })).toBe('other_kind')
  expect(whyNoCall({ kind: 'http', settings: { url: 'https://x.example.com', sign_in: { person: { header: 'X-Person' } } } })).toBe('of_people')
  expect(whyNoCall({ kind: 'http', settings: { url: 'https://x.example.com', sign_in: { soap_header: {} } } })).toBe('in_message')
  expect(whyNoCall({ kind: 'http', settings: { url: 'https://x.example.com', sign_in: { basic: { user: 'u' } } } })).toBeNull()
  expect(whyNoCall({ kind: 'http', settings: { url: 'https://x.example.com', sign_in: 'none' } })).toBeNull()
})
