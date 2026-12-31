/** CTL-4: which address counts, before any list is asked: the one that our own proxies saw, and otherwise none. */
import { expect, test } from 'bun:test'
import { writeAddress } from '@nexgile/platform-client'
import { trustedAddress } from '../came-from.ts'

const of = (clientIp: string | null, forwardedFor: string | null, hops: number) => {
  const address = trustedAddress(clientIp, forwardedFor, hops)
  return address && writeAddress(address)
}

test('without a proxy in front the connection counts, and no header', () => {
  expect(of('203.0.113.7', '198.51.100.7', 0)).toBe('203.0.113.7')
  expect(of('::ffff:203.0.113.7', null, 0)).toBe('203.0.113.7')
  expect(of('2001:DB8::7', null, 0)).toBe('2001:db8::7')
  for (const none of [null, '', 'unknown', 'localhost']) expect(of(none, '198.51.100.7', 0)).toBeNull()
})

test('behind proxies the entry of the outermost of ours counts; what stands before it is the word of the caller', () => {
  expect(of('203.0.113.7', '203.0.113.7', 1)).toBe('203.0.113.7')
  expect(of('203.0.113.7', '198.51.100.7, 203.0.113.7', 1)).toBe('203.0.113.7')
  expect(of('203.0.113.7', '198.51.100.7, 203.0.113.7, 10.0.0.1', 2)).toBe('203.0.113.7')
  expect(of('203.0.113.7', '203.0.113.7:4711', 1)).toBe('203.0.113.7')
  expect(of('2001:db8::7', '[2001:db8::7]:4711', 1)).toBe('2001:db8::7')
})

test('no header, too few entries, one that is no address, and one that another part of the platform read differently are no address', () => {
  expect(of('203.0.113.7', null, 1)).toBeNull()
  expect(of('203.0.113.7', ' , ', 1)).toBeNull()
  expect(of('203.0.113.7', '203.0.113.7', 2)).toBeNull()
  for (const odd of ['unknown', '_hidden', '203.0.113.7.evil.test', '203.0.113', '203.0.113.7 198.51.100.7']) expect(of('203.0.113.7', odd, 1)).toBeNull()
  expect(of('198.51.100.7', '203.0.113.7', 1)).toBeNull()
})
