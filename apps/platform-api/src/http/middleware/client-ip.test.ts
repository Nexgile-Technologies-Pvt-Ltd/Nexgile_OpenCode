import { describe, expect, test } from 'bun:test'
import { normalizeIp, resolveClientIp } from './client-ip.ts'

describe('client IP', () => {
  test('with 0 hops the socket address wins and a forged X-Forwarded-For changes nothing', () => {
    expect(resolveClientIp('10.0.0.5', '6.6.6.6', 0)).toBe('10.0.0.5')
    expect(resolveClientIp('10.0.0.5', null, 0)).toBe('10.0.0.5')
  })

  test('with n hops the n-th address from the right of X-Forwarded-For', () => {
    expect(resolveClientIp('10.0.0.1', '6.6.6.6, 203.0.113.7', 1)).toBe('203.0.113.7')
    expect(resolveClientIp('10.0.0.1', '6.6.6.6, 203.0.113.7, 10.0.0.2', 2)).toBe('203.0.113.7')
    expect(resolveClientIp('10.0.0.1', '203.0.113.7,10.0.0.2', 2)).toBe('203.0.113.7')
  })

  test('a list shorter than the hop count uses its leftmost address', () => {
    expect(resolveClientIp('10.0.0.1', '203.0.113.7', 3)).toBe('203.0.113.7')
  })

  test('garbage in X-Forwarded-For falls back to the socket address', () => {
    expect(resolveClientIp('10.0.0.1', 'not-an-ip', 1)).toBe('10.0.0.1')
    expect(resolveClientIp('10.0.0.1', '<script>', 1)).toBe('10.0.0.1')
    expect(resolveClientIp('10.0.0.1', '', 1)).toBe('10.0.0.1')
    expect(resolveClientIp('10.0.0.1', ' , ', 1)).toBe('10.0.0.1')
  })

  test('IPv6, IPv4-mapped IPv6 and addresses with ports are normalised', () => {
    expect(normalizeIp('::ffff:192.0.2.1')).toBe('192.0.2.1')
    expect(normalizeIp('2001:DB8::1')).toBe('2001:db8::1')
    expect(normalizeIp('[2001:db8::1]:443')).toBe('2001:db8::1')
    expect(normalizeIp('192.0.2.1:8080')).toBe('192.0.2.1')
    expect(resolveClientIp('::1', null, 0)).toBe('::1')
    expect(resolveClientIp(undefined, null, 0)).toBe('unknown')
  })
})
