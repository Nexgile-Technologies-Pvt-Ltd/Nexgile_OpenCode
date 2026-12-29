/** A message as it is kept, and how much an address takes in a minute (FLW-2, #2063). */
import { describe, expect, test } from 'bun:test'
import { headersToKeep, openMessage, sealMessage } from '../kept.ts'
import { PerMinute } from '../per-minute.ts'

const keysOf = (...names: string[]) => ({ current: names[0]!, keys: new Map(names.map((name, n) => [name, new Uint8Array(32).fill(name.length * 7 + n)])) })
const MESSAGE = { headers: { 'x-event': 'order.returned' }, type: 'application/json', body: { id: 'A-1', note: 'geheim '.repeat(500) } }

describe('a message', () => {
  test('opens with its key, for its area and its number alone', () => {
    const keys = keysOf('first')
    const sealed = { id: 'm-1', ...sealMessage(keys, 'finance', 'm-1', MESSAGE) }
    expect(openMessage(keys, 'finance', sealed)).toEqual(MESSAGE)
    expect(() => openMessage(keys, 'sales', sealed)).toThrow()
    expect(() => openMessage(keys, 'finance', { ...sealed, id: 'm-2' })).toThrow()
    expect(() => openMessage(keysOf('other'), 'finance', sealed)).toThrow()
    const changed = Uint8Array.from(sealed.body)
    changed[changed.length - 1]! ^= 1
    expect(() => openMessage(keys, 'finance', { ...sealed, body: changed })).toThrow()
  })

  test('is compressed, shows nothing of itself, and never looks the same twice', () => {
    const [one, two] = [sealMessage(keysOf('first'), 'finance', 'm-1', MESSAGE), sealMessage(keysOf('first'), 'finance', 'm-1', MESSAGE)]
    expect(one.body.length).toBeLessThan(400)
    expect(Buffer.from(one.body).toString('latin1')).not.toContain('A-1')
    expect(Buffer.from(one.body).equals(Buffer.from(two.body))).toBe(false)
  })

  test('is kept without every header that shows who sent it, or where the Runtime stands', () => {
    const secret = ['authorization', 'Cookie', 'X-GitLab-Token', 'x-api-key', 'apikey', 'x-shop-secret', 'x-password', 'client-cert', 'x-forwarded-for', 'x-real-ip', 'host', 'x-our-key']
    const kept = ['x-github-event', 'x-hub-signature-256', 'content-type', 'x-shopify-topic', 'user-agent']
    const headers = [...secret, ...kept].map((name): [string, string] => [name, 'v'])
    expect(Object.keys(headersToKeep(headers, { form: 'header', header: 'x-our-key' })).sort()).toEqual([...kept].sort())
  })

  test('has at most 60 headers, and none that is very long', () => {
    const headers = Array.from({ length: 100 }, (_, n): [string, string] => [`x-n${n}`, 'v'])
    expect(Object.keys(headersToKeep([['x-long', 'v'.repeat(2_001)], ...headers], { form: 'github' }))).toHaveLength(60)
  })
})

describe('how much an address takes in a minute', () => {
  test('is counted by the clock, for each address alone', () => {
    let now = new Date('2027-01-11T09:12:30Z').getTime()
    const counts = new PerMinute({ now: () => new Date(now) })
    expect([counts.take('a', 2), counts.take('a', 2), counts.take('a', 2), counts.take('b', 2)]).toEqual([null, null, { seconds: 30 }, null])
    now += 29_999
    expect(counts.take('a', 2)).toEqual({ seconds: 1 })
    now += 1
    expect(counts.take('a', 2)).toBeNull()
    // a clock that was set back begins anew, and holds nobody up for longer than a minute
    now -= 3_600_000
    expect(counts.take('a', 1)).toBeNull()
    expect(counts.take('a', 1)!.seconds).toBeLessThanOrEqual(60)
  })
})
