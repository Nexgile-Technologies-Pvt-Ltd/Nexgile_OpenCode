/**
 * Site allow-list and block-list for the built-in browser (issue #16, CW-54).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import {
  compileBrowserSitePolicy,
  evaluateSitePolicy,
  isLoopbackHost,
  normalizeBrowserSitePolicy,
  parseSitePattern,
  parseSitePatternList,
  splitSiteListText,
  validateBrowserSitePolicy,
} from '../browser-site-policy.ts'

const decide = (url: string, allowList: string[], blockList: string[]) =>
  evaluateSitePolicy(url, compileBrowserSitePolicy({ allowList, blockList }))

const allowed = (url: string, allowList: string[], blockList: string[] = []) => decide(url, allowList, blockList).allowed

describe('parseSitePattern', () => {
  it('parses the documented forms', () => {
    expect(parseSitePattern('Example.COM')).toMatchObject({ ok: true, pattern: { host: 'example.com', hostMatch: 'self-and-subdomains', scheme: null, port: null, path: null } })
    expect(parseSitePattern('*.example.com')).toMatchObject({ ok: true, pattern: { host: 'example.com', hostMatch: 'subdomains' } })
    expect(parseSitePattern('example.com:8080')).toMatchObject({ ok: true, pattern: { host: 'example.com', port: '8080' } })
    expect(parseSitePattern('example.com/docs')).toMatchObject({ ok: true, pattern: { host: 'example.com', path: '/docs' } })
    expect(parseSitePattern('https://example.com/docs?x=1')).toMatchObject({ ok: true, pattern: { scheme: 'https', host: 'example.com', hostMatch: 'exact', path: '/docs' } })
    expect(parseSitePattern('http://localhost:3000/')).toMatchObject({ ok: true, pattern: { scheme: 'http', host: 'localhost', port: '3000', path: null } })
    expect(parseSitePattern('127.0.0.1')).toMatchObject({ ok: true, pattern: { host: '127.0.0.1' } })
    expect(parseSitePattern('*')).toMatchObject({ ok: true, pattern: { hostMatch: 'any' } })
    expect(parseSitePattern('bücher.de')).toMatchObject({ ok: true, pattern: { host: 'xn--bcher-kva.de' } })
  })

  it('rejects patterns that cannot be a site', () => {
    for (const bad of ['', 'ftp://example.com', 'exa mple.com', 'foo.*.com', 'example.com:99999', 'example.com:', 'user@example.com', 'http://', '*.']) {
      expect(parseSitePattern(bad).ok).toBe(false)
    }
  })

  it('lists skip blanks and # comments and report the bad entries', () => {
    const { patterns, errors } = parseSitePatternList(['# work sites', '', 'example.com', 'ftp://x.org'])
    expect(patterns.map((p) => p.raw)).toEqual(['example.com'])
    expect(errors).toEqual([{ raw: 'ftp://x.org', error: expect.stringContaining('http') }])
  })

  it('splits the Settings text by lines and commas', () => {
    expect(splitSiteListText(' a.com \n\nb.com, c.com\n')).toEqual(['a.com', 'b.com', 'c.com'])
  })
})

describe('evaluateSitePolicy', () => {
  it('allows everything when both lists are empty', () => {
    expect(allowed('https://anything.example', [])).toBe(true)
  })

  it('a bare host matches the site and its subdomains, not look-alikes', () => {
    expect(allowed('https://example.com/', [], ['example.com'])).toBe(false)
    expect(allowed('https://www.example.com/a', [], ['example.com'])).toBe(false)
    expect(allowed('http://a.b.example.com:8080/', [], ['example.com'])).toBe(false)
    expect(allowed('https://notexample.com/', [], ['example.com'])).toBe(true)
    expect(allowed('https://example.com.evil.net/', [], ['example.com'])).toBe(true)
  })

  it('*.host matches subdomains only', () => {
    expect(allowed('https://example.com/', [], ['*.example.com'])).toBe(true)
    expect(allowed('https://www.example.com/', [], ['*.example.com'])).toBe(false)
  })

  it('paths match at segment boundaries; scheme patterns need the exact host and scheme', () => {
    expect(allowed('https://example.com/docs', [], ['example.com/docs'])).toBe(false)
    expect(allowed('https://example.com/docs/a?b#c', [], ['example.com/docs'])).toBe(false)
    expect(allowed('https://example.com/docsearch', [], ['example.com/docs'])).toBe(true)
    expect(allowed('https://example.com/other', [], ['example.com/docs'])).toBe(true)
    expect(allowed('https://example.com/docs/x', [], ['https://example.com/docs'])).toBe(false)
    expect(allowed('http://example.com/docs/x', [], ['https://example.com/docs'])).toBe(true)
    expect(allowed('https://www.example.com/docs/x', [], ['https://example.com/docs'])).toBe(true)
  })

  it('ports match explicitly or by the scheme default', () => {
    expect(allowed('http://localhost:3000/', [], ['localhost:3000'])).toBe(false)
    expect(allowed('http://localhost:4000/', [], ['localhost:3000'])).toBe(true)
    expect(allowed('https://example.com/', [], ['example.com:443'])).toBe(false)
  })

  it('an allow-list limits browsing to its sites, and the block-list wins', () => {
    const allowList = ['example.com', 'docs.other.org']
    expect(allowed('https://www.example.com/', allowList)).toBe(true)
    expect(allowed('https://docs.other.org/x', allowList)).toBe(true)
    expect(allowed('https://other.org/x', allowList)).toBe(false)
    expect(allowed('https://evil.net/', allowList)).toBe(false)
    expect(allowed('https://admin.example.com/', allowList, ['admin.example.com'])).toBe(false)
  })

  it('explains the refusal with the host and the matching rule', () => {
    expect(decide('https://www.example.com/', [], ['example.com'])).toEqual({
      allowed: false,
      reason: 'blocked',
      rule: 'example.com',
      host: 'www.example.com',
      message: expect.stringContaining('block-list (entry "example.com")'),
    })
    expect(decide('https://evil.net/', ['example.com'], [])).toMatchObject({
      allowed: false,
      reason: 'not-allowed',
      host: 'evil.net',
      message: expect.stringContaining('not on the browser\'s site allow-list'),
    })
  })

  it('never applies to non-web URLs', () => {
    for (const url of ['about:blank', 'data:text/html,hi', 'file:///tmp/x.html', 'blob:https://example.com/uuid', 'chrome-error://chromewebdata/', 'not a url']) {
      expect(allowed(url, ['example.com'], ['*'])).toBe(true)
    }
  })

  it('* blocks every site', () => {
    expect(allowed('https://example.com/', [], ['*'])).toBe(false)
  })

  // BRW-01 (#127) / epic #99: "localhost always allowed". The allow-list never limits this
  // machine's own addresses, so a local dev server can be checked; the block-list still wins.
  it('always opens loopback addresses under an allow-list (BRW01-021)', () => {
    for (const url of [
      'http://localhost:5173/',
      'http://LOCALHOST/',
      'http://localhost./x',
      'http://app.localhost:3000/',
      'http://127.0.0.1:8080/',
      'http://127.10.20.30/',
      'http://[::1]:4000/',
      'http://[::ffff:127.0.0.1]/',
      'https://localhost/',
    ]) {
      expect(allowed(url, ['example.com'])).toBe(true)
    }
    // Not loopback: look-alikes and other private addresses stay limited by the allow-list.
    for (const url of ['http://localhost.example.net/', 'http://mylocalhost/', 'http://127.0.0.1.nip.io/', 'http://10.0.0.1/', 'http://192.168.1.2/', 'http://0.0.0.0/', 'http://[::2]/', 'http://128.0.0.1/']) {
      expect(allowed(url, ['example.com'])).toBe(false)
    }
  })

  it('still refuses a loopback address the block-list names (BRW01-021)', () => {
    expect(allowed('http://localhost:3000/', ['example.com'], ['localhost'])).toBe(false)
    expect(allowed('http://127.0.0.1/', [], ['127.0.0.1'])).toBe(false)
    expect(allowed('http://localhost/', [], ['*'])).toBe(false)
  })

  it('isLoopbackHost', () => {
    expect(isLoopbackHost('localhost')).toBe(true)
    expect(isLoopbackHost('a.b.localhost')).toBe(true)
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('[::1]')).toBe(true)
    expect(isLoopbackHost('::1')).toBe(true)
    expect(isLoopbackHost('[::ffff:7f00:1]')).toBe(true)
    expect(isLoopbackHost('localhostx')).toBe(false)
    expect(isLoopbackHost('127.0.0.1.example.com')).toBe(false)
    expect(isLoopbackHost('[::ffff:a00:1]')).toBe(false)
  })
})

describe('normalizeBrowserSitePolicy / validateBrowserSitePolicy', () => {
  it('trims, drops blanks and duplicates, tolerates junk', () => {
    expect(normalizeBrowserSitePolicy({ allowList: [' a.com ', 'A.com', '', 5 as unknown as string], blockList: undefined })).toEqual({ allowList: ['a.com'], blockList: [] })
    expect(normalizeBrowserSitePolicy(null)).toEqual({ allowList: [], blockList: [] })
  })

  it('names the invalid entries of each list', () => {
    expect(validateBrowserSitePolicy({ allowList: ['ok.com', 'ftp://x'], blockList: ['a b'] })).toEqual([
      { list: 'allow', raw: 'ftp://x', error: expect.any(String) },
      { list: 'block', raw: 'a b', error: expect.any(String) },
    ])
  })
})

describe('getBrowserSitePolicy / setBrowserSitePolicy', () => {
  it('round-trips through config.json, refuses invalid patterns and removes the key when empty', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'nexgile-site-policy-'))
    const storage = pathToFileURL(join(import.meta.dir, '..', 'storage.ts')).href
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import { writeFileSync, readFileSync } from 'fs'
       import { getBrowserSitePolicy, setBrowserSitePolicy } from '${storage}'
       const file = ${JSON.stringify(join(configDir, 'config.json'))}
       writeFileSync(file, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
       console.log(JSON.stringify(getBrowserSitePolicy()))
       console.log(JSON.stringify(setBrowserSitePolicy({ allowList: [' example.com ', 'example.com'], blockList: ['ads.example.com'] })))
       console.log(JSON.stringify(JSON.parse(readFileSync(file, 'utf8')).browserSitePolicy))
       try { setBrowserSitePolicy({ allowList: ['ftp://nope'], blockList: [] }); console.log('saved') } catch (e) { console.log('error: ' + e.message) }
       console.log(JSON.stringify(getBrowserSitePolicy()))
       setBrowserSitePolicy({ allowList: [], blockList: [] })
       console.log('browserSitePolicy' in JSON.parse(readFileSync(file, 'utf8')))`,
    ], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
    if (run.exitCode !== 0) throw new Error(`subprocess failed (exit ${run.exitCode})\n${run.stderr.toString()}`)
    const lines = run.stdout.toString().trim().split('\n')
    expect(lines[0]).toBe('{"allowList":[],"blockList":[]}')
    expect(lines[1]).toBe('{"allowList":["example.com"],"blockList":["ads.example.com"]}')
    expect(lines[2]).toBe('{"allowList":["example.com"],"blockList":["ads.example.com"]}')
    expect(lines[3]).toMatch(/^error: Invalid site pattern: allow-list "ftp:\/\/nope"/)
    expect(lines[4]).toBe('{"allowList":["example.com"],"blockList":["ads.example.com"]}')
    expect(lines[5]).toBe('false')
  })
})
