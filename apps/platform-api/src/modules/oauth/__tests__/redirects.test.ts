/**
 * HND-06 step 4: every redirect URI rule, as registration, client metadata documents and authorize use them.
 * OAuth 2.0 Security BCP (RFC 9700) §2.1 "exact redirect URI matching" and RFC 8252 §7.3 (loopback, any port).
 */
import { describe, expect, test } from 'bun:test'
import { allLoopback, checkRedirectUri, checkRedirectUris, isLoopbackRedirect, redirectMatches } from '../redirects.ts'

const verdict = (uri: unknown, extra: readonly string[] = []) => {
  const c = checkRedirectUri(uri, extra)
  return c.ok ? c.kind : 'refused'
}

describe('checkRedirectUri', () => {
  test('https without a fragment or user info is accepted, with any port, path and query', () => {
    for (const uri of ['https://client.example.com/cb', 'https://client.example.com:8443/oauth/callback?x=1', 'https://CLIENT.example.com/cb/']) {
      expect([uri, verdict(uri)]).toEqual([uri, 'https'])
    }
    for (const uri of ['https://client.example.com/cb#frag', 'https://client.example.com/cb#', 'https://user@client.example.com/cb', 'https://u:p@client.example.com/cb']) {
      expect([uri, verdict(uri)]).toEqual([uri, 'refused'])
    }
  })

  test('loopback http: localhost, 127.0.0.1 and [::1], any port or none, any letter case of the host', () => {
    for (const uri of [
      'http://localhost/cb',
      'http://localhost:9999/cb',
      'http://localhost:8914/oauth/callback',
      'http://127.0.0.1:6477/callback',
      'http://[::1]:8080/cb',
      'http://[::1]/cb',
      'http://localhost',
      'http://localhost?x=1',
      'http://LOCALHOST:9/cb',
    ]) {
      expect([uri, verdict(uri)]).toEqual([uri, 'loopback'])
    }
  })

  test('every other http address is refused, look-alikes and other forms of loopback included', () => {
    for (const uri of [
      'http://evil.example/cb',
      'http://localhost.evil.example/cb',
      'http://127.0.0.1.nip.io/cb',
      'http://localhost@evil.example/cb',
      'http://evil.example@localhost/cb',
      'http://127.1/cb',
      'http://[0:0:0:0:0:0:0:1]/cb',
      'http://10.0.0.5/cb',
      'http://localhost:99999/cb',
      'http://localhost/cb#x',
    ]) {
      expect([uri, verdict(uri)]).toEqual([uri, 'refused'])
    }
  })

  test('script, data and file URIs, a scheme without a dot and unlisted private-use schemes are refused', () => {
    for (const uri of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'myapp:/cb', 'com.example.app:/cb', 'vbscript:x', 'ftp://x.example/cb']) {
      expect([uri, verdict(uri)]).toEqual([uri, 'refused'])
    }
    // listing a scheme without a dot does not make it allowed
    expect(verdict('myapp:/cb', ['myapp'])).toBe('refused')
    expect(verdict('javascript:alert(1)', ['javascript'])).toBe('refused')
  })

  test('a private-use scheme in reverse domain form is accepted once OAUTH_EXTRA_REDIRECT_SCHEMES lists it', () => {
    expect(verdict('com.example.app:/cb', ['com.example.app'])).toBe('private_use')
    expect(verdict('com.example.app:/oauth2redirect/provider', ['com.example.app'])).toBe('private_use')
    expect(verdict('com.example.other:/cb', ['com.example.app'])).toBe('refused')
    expect(verdict('com.example.app:/cb#x', ['com.example.app'])).toBe('refused')
  })

  test('not a string, empty, too long, spaces and control characters, not absolute', () => {
    for (const uri of [undefined, null, 42, '', `https://x.example/${'a'.repeat(2040)}`, 'https://x.example/a b', 'https://x.example/\u0007', '/cb', 'cb']) {
      expect([String(uri).slice(0, 30), verdict(uri)]).toEqual([String(uri).slice(0, 30), 'refused'])
    }
  })
})

describe('checkRedirectUris', () => {
  test('1 to 10 URIs, each by the rules', () => {
    expect(checkRedirectUris(['https://a.example/cb']).ok).toBe(true)
    expect(checkRedirectUris(Array.from({ length: 10 }, (_, i) => `http://localhost/cb${i}`)).ok).toBe(true)
    expect(checkRedirectUris(Array.from({ length: 11 }, (_, i) => `http://localhost/cb${i}`)).ok).toBe(false)
    expect(checkRedirectUris([]).ok).toBe(false)
    expect(checkRedirectUris('https://a.example/cb').ok).toBe(false)
    expect(checkRedirectUris(['https://a.example/cb', 'http://evil.example/cb']).ok).toBe(false)
  })
})

describe('redirectMatches (authorize)', () => {
  test('exact string equality: path, query and a trailing slash all count', () => {
    const registered = ['https://client.example.com/cb?app=1']
    expect(redirectMatches(registered, 'https://client.example.com/cb?app=1')).toBe(true)
    for (const presented of ['https://client.example.com/cb', 'https://client.example.com/cb/?app=1', 'https://client.example.com/cb?app=2', 'https://client.example.com/CB?app=1', 'https://client.example.com:443/cb?app=1', 'https://Client.example.com/cb?app=1']) {
      expect([presented, redirectMatches(registered, presented)]).toEqual([presented, false])
    }
  })

  test("a loopback URI's port is ignored on both sides, nothing else", () => {
    const seed = ['http://localhost/oauth/callback', 'http://127.0.0.1/oauth/callback', 'http://localhost/callback', 'http://127.0.0.1/callback']
    for (const presented of ['http://localhost:8914/oauth/callback', 'http://localhost:8924/oauth/callback', 'http://localhost:6477/callback', 'http://127.0.0.1:6480/callback', 'http://localhost/callback']) {
      expect([presented, redirectMatches(seed, presented)]).toEqual([presented, true])
    }
    for (const presented of ['http://[::1]:6477/callback', 'http://localhost:6477/callback/', 'http://localhost:6477/other', 'http://localhost.evil.example:6477/callback', 'https://localhost:6477/callback']) {
      expect([presented, redirectMatches(seed, presented)]).toEqual([presented, false])
    }
    expect(redirectMatches(['http://localhost:9999/cb'], 'http://localhost:1234/cb')).toBe(true)
    expect(redirectMatches(['http://localhost:9999/cb'], 'http://127.0.0.1:9999/cb')).toBe(false)
  })

  test('the loopback warning: every URI is a loopback one', () => {
    expect(allLoopback(['http://localhost:9/cb', 'http://127.0.0.1/cb'])).toBe(true)
    expect(allLoopback(['http://localhost:9/cb', 'https://a.example/cb'])).toBe(false)
    expect(allLoopback([])).toBe(false)
    expect(isLoopbackRedirect('http://[::1]:1/x')).toBe(true)
  })
})
