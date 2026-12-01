/**
 * The abuse detector's blocklist (OPS-13 step 6): the repository's `infra/abuse/blocklist.txt` parses (a mistake in a
 * reviewed change fails here, before it can stop a worker from starting), each kind of mistake is named with its line,
 * and a host matches itself and the names under it, never a name that only ends the same way.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BLOCKLIST_FILE, BlocklistError, blockedBy, normalizeHost, parseBlocklist, readBlocklist } from '../blocklist.ts'

describe('the repository’s blocklist', () => {
  test('parses, lists the Stratum ports of the issue and some pools', () => {
    expect(BLOCKLIST_FILE.endsWith(join('infra', 'abuse', 'blocklist.txt'))).toBe(true)
    const list = readBlocklist()
    for (const port of [3333, 4444, 5555, 14444]) expect([port, list.ports.has(port)]).toEqual([port, true])
    expect(list.hosts.size).toBeGreaterThanOrEqual(10)
    // Nothing a developer needs every day is on it
    for (const [host, port] of [['github.com', 443], ['registry.npmjs.org', 443], ['pypi.org', 443], ['api.deepseek.com', 443], ['api.anthropic.com', 443], ['localhost', 3000], ['proxy.golang.org', 443]] as const) {
      expect([host, port, blockedBy(list, host, port)]).toEqual([host, port, null])
    }
  })
})

describe('parseBlocklist', () => {
  test('entries, comments and blank lines', () => {
    const { list, problems } = parseBlocklist('# pools\nhost pool.example   # a comment\n\n  port 3333\nhost 198.51.100.7\nhost 2001:db8::7\n')
    expect(problems).toEqual([])
    expect([...list.hosts].sort()).toEqual(['198.51.100.7', '2001:db8::7', 'pool.example'])
    expect([...list.ports]).toEqual([3333])
  })

  test('each mistake is named with its line', () => {
    const { problems } = parseBlocklist(['host Pool.Example', 'host pool.example.', 'host -bad-.example', 'host nodots', 'port 0', 'port 65536', 'port 33a3', 'hosts pool.example', 'host', 'host a.example b.example', 'port 3333', 'port 3333', 'host a.example', 'host a.example'].join('\n'))
    expect(problems).toEqual([
      'line 1: write the host in lower case, without brackets or a trailing dot',
      'line 2: write the host in lower case, without brackets or a trailing dot',
      'line 3: "-bad-.example" is not a host name or an IP address',
      'line 4: "nodots" is not a host name or an IP address',
      'line 5: "0" is not a port (1–65535)',
      'line 6: "65536" is not a port (1–65535)',
      'line 7: "33a3" is not a port (1–65535)',
      'line 8: "hosts" is neither host nor port',
      'line 9: expected "host <name>" or "port <number>"',
      'line 10: expected "host <name>" or "port <number>"',
      'line 12: port 3333 is listed twice',
      'line 14: host a.example is listed twice',
    ])
  })

  test('readBlocklist refuses a file with a mistake, an empty one, and a missing one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'abuse-blocklist-'))
    try {
      writeFileSync(join(dir, 'bad.txt'), 'port 3333\nport nine\n')
      writeFileSync(join(dir, 'empty.txt'), '# nothing yet\n')
      expect(() => readBlocklist(join(dir, 'bad.txt'))).toThrow(BlocklistError)
      expect(() => readBlocklist(join(dir, 'bad.txt'))).toThrow('line 2: "nine" is not a port (1–65535)')
      expect(() => readBlocklist(join(dir, 'empty.txt'))).toThrow('lists no host and no port')
      expect(() => readBlocklist(join(dir, 'missing.txt'))).toThrow('cannot be read (ENOENT)')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('blockedBy', () => {
  const list = parseBlocklist('host nanopool.org\nhost 198.51.100.7\nport 3333\n').list

  test('a listed host and every name under it; a listed address exactly; a listed port on any host', () => {
    expect(blockedBy(list, 'nanopool.org', 443)).toEqual({ host: 'nanopool.org', port: null })
    expect(blockedBy(list, 'XMR-EU1.nanopool.org.', 14444)).toEqual({ host: 'nanopool.org', port: null })
    expect(blockedBy(list, 'a.b.c.nanopool.org', 3333)).toEqual({ host: 'nanopool.org', port: 3333 })
    expect(blockedBy(list, '198.51.100.7', 80)).toEqual({ host: '198.51.100.7', port: null })
    expect(blockedBy(list, '203.0.113.9', 3333)).toEqual({ host: null, port: 3333 })
  })

  test('names that only end the same way, other addresses and other ports are not blocked', () => {
    for (const [host, port] of [['notnanopool.org', 443], ['nanopool.org.example.com', 443], ['nanopool.organic', 443], ['198.51.100.70', 80], ['github.com', 443]] as const) {
      expect([host, blockedBy(list, host, port)]).toEqual([host, null])
    }
  })

  test('normalizeHost: lower case, no trailing dot, no IPv6 brackets', () => {
    expect(normalizeHost(' Pool.Example. ')).toBe('pool.example')
    expect(normalizeHost('[2001:DB8::1]')).toBe('2001:db8::1')
  })
})
