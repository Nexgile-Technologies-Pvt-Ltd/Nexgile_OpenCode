import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join } from 'node:path'
import { networkOf, normalizeIp, resolveClientIp } from './client-ip.ts'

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

  test('a limit counts one address of version 4, and of version 6 the half that belongs to one household or company, however it is written', () => {
    for (const [address, network] of [
      ['203.0.113.7', '203.0.113.7'], ['unknown', 'unknown'], ['::1', '0:0:0:0::'],
      ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::'], ['2001:0db8:0001:0002::9', '2001:db8:1:2::'], ['2001:db8:1:2:ffff::', '2001:db8:1:2::'], ['2001:db8::1', '2001:db8:0:0::'],
      ['2001:db8:0:0:1::', '2001:db8:0:0::'], ['fe80::1%eth0', 'fe80:0:0:0::'], ['2001:db8:1:3::9', '2001:db8:1:3::'],
    ] as const) expect([address, networkOf(address)]).toEqual([address, network])
  })

  test('every limit counts the network: whoever has IPv6 could take another address for each try', async () => {
    const src = join(import.meta.dir, '../..')
    const wrong: string[] = []
    for await (const file of new Glob('**/*.ts').scan(src)) {
      if (/__tests__|\.test\.ts$/.test(file)) continue
      // where the address stands in a text, it is the key of a limit; the record and the log take it as it is
      for (const [found] of (await Bun.file(join(src, file)).text()).matchAll(/\$\{(?:[\w.]+\.)?(?:clientIp|get\('clientIp'\))\}/g)) wrong.push(`${file}: ${found}, and not networkOf(…)`)
    }
    expect(wrong).toEqual([])
  })
})
