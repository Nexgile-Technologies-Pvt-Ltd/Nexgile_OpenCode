/** CTL-7 (#2387): what is one source, and what leads away from it. */
import { describe, expect, test } from 'bun:test'
import { addressBelow, sourceAddress } from '../src/index.ts'

describe('the address of a source as one word', () => {
  test('is the same however it is written', () => {
    for (const given of ['https://MCP.Tickets.test/v1', ' https://mcp.tickets.test/v1/ ', 'https://mcp.tickets.test:443/v1//', 'https://mcp.tickets.test/v1#top', 'https://mcp.tickets.test/a/../v1']) {
      expect([given, sourceAddress('mcp', given)]).toEqual([given, 'https://mcp.tickets.test/v1'])
    }
    expect(sourceAddress('mcp', 'https://tickets.test/')).toBe('https://tickets.test')
    expect(sourceAddress('api', 'https://GRÖSSE.test/v1')).toBe(sourceAddress('api', 'https://xn--grsse-kua.test/v1'))
  })

  test('another host, port, path or question is another source; an API has no question', () => {
    const all = ['https://a.test/v1', 'https://b.test/v1', 'https://a.test:8443/v1', 'https://a.test/v2', 'https://a.test/v1?team=2', 'https://a.test/V1']
    expect(new Set(all.map((given) => sourceAddress('mcp', given))).size).toBe(all.length)
    expect(sourceAddress('api', 'https://a.test/v1?team=2')).toBe('https://a.test/v1')
  })

  test('is none for a program, a folder, an address without encryption, with a password or with a key in it', () => {
    for (const given of ['', 'npx', '/srv/files', 'file:///srv', 'ftp://a.test', 'http://a.test/v1', 'https://user:word@a.test/v1', 'https://word@a.test', `https://a.test/${'x'.repeat(500)}`, 'https://']) {
      expect([given, sourceAddress('mcp', given)]).toEqual([given, null])
    }
    for (const question of ['api_key=x', 'apikey=x', 'access_token=x', 'team=2&TOKEN=x', 'sig=x', 'client_secret=x', 'password=x']) expect([question, sourceAddress('mcp', `https://a.test/v1?${question}`)]).toEqual([question, null])
    expect(sourceAddress('mcp', 'https://a.test/v1?signal=x')).toBe('https://a.test/v1?signal=x')
  })

  test('without encryption only where the development machine says so', () => {
    const isHere = (url: URL) => url.host === 'localhost:4130'
    expect(sourceAddress('mcp', 'http://localhost:4130/tickets/mcp', isHere)).toBe('http://localhost:4130/tickets/mcp')
    expect(sourceAddress('mcp', 'http://localhost:4131/tickets/mcp', isHere)).toBeNull()
    expect(sourceAddress('mcp', 'ws://localhost:4130/tickets/mcp', isHere)).toBeNull()
  })
})

describe('the address of a call', () => {
  const BASE = 'https://api.tickets.test/v1'

  test('an MCP server is called at its own, and nowhere else', () => {
    expect(addressBelow('mcp', 'https://a.test/mcp?team=2', '')).toBe('https://a.test/mcp?team=2')
    for (const path of ['/', '/x', '?x', 'x']) expect([path, addressBelow('mcp', 'https://a.test/mcp', path)]).toEqual([path, null])
  })

  test('an API at what is below its own', () => {
    expect(addressBelow('api', BASE, '/tickets')).toBe(`${BASE}/tickets`)
    expect(addressBelow('api', BASE, '/tickets?words=größe&n=1#part')).toBe(`${BASE}/tickets?words=gr%C3%B6%C3%9Fe&n=1`)
    expect(addressBelow('api', BASE, '/')).toBe(`${BASE}/`)
    // what stands in the question is no path
    expect(addressBelow('api', BASE, '/tickets?next=/../x')).toBe(`${BASE}/tickets?next=/../x`)
    expect(addressBelow('api', 'https://api.tickets.test', '/v1/tickets')).toBe('https://api.tickets.test/v1/tickets')
    // two slashes are a path of the same host here
    expect(addressBelow('api', 'https://api.tickets.test', '//other.test/x')).toBe('https://api.tickets.test//other.test/x')
    expect(addressBelow('api', BASE, '/a..b/..c')).toBe(`${BASE}/a..b/..c`)
  })

  test('whatever leads away from it is none', () => {
    const away = ['', 'tickets', '?x=1', '@other.test', '.other.test/x', ':8443/x', '/../v2/x', '/..', '/%2e%2e/v2', '/%2E%2E/v2', '/.%2e/v2', '/x/../../v2', '/%2e%2e%2fv2', '/x/..%2f..%2fv2', '/..%5cv2', '/..\\v2', '\\\\other.test', '/a b', '/a\nb', '/a\tb', '/a\0b', 'https://other.test/x']
    for (const path of away) expect([path, addressBelow('api', BASE, path)]).toEqual([path, null])
  })
})
