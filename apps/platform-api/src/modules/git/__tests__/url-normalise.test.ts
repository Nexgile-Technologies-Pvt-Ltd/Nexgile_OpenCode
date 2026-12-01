/** The URLs of a token connection (PLT-06 step 3): base URLs (sub-paths kept), clone URLs on the same host, refusals. */
import { describe, expect, test } from 'bun:test'
import { normaliseBaseUrl, normaliseCloneUrl, repositoryNameOf } from '../url-normalise.ts'

describe('normaliseBaseUrl', () => {
  test('lower-case host, no trailing slash, a sub-path kept, the port in the host unless 443', () => {
    expect(normaliseBaseUrl('https://GitLab.Example.com/')).toEqual({ baseUrl: 'https://gitlab.example.com', host: 'gitlab.example.com' })
    expect(normaliseBaseUrl(' https://example.com/gitlab/ ')).toEqual({ baseUrl: 'https://example.com/gitlab', host: 'example.com' })
    expect(normaliseBaseUrl('https://git.example.com:8443')).toEqual({ baseUrl: 'https://git.example.com:8443', host: 'git.example.com:8443' })
    expect(normaliseBaseUrl('https://git.example.com:443/x')).toEqual({ baseUrl: 'https://git.example.com/x', host: 'git.example.com' })
    // an IPv6 address keeps its brackets (what the audit rows and the runner's egress list match on)
    expect(normaliseBaseUrl('https://[2001:DB8::1]:8443/')).toEqual({ baseUrl: 'https://[2001:db8::1]:8443', host: '[2001:db8::1]:8443' })
  })

  test('refused: http, user info, a query, a fragment, too long, not a URL, spaces', () => {
    for (const [text, problem] of [
      ['http://gitlab.example.com', 'must start with https://'],
      ['https://user:pw@gitlab.example.com', 'must not contain a user name or password'],
      ['https://user@gitlab.example.com', 'must not contain a user name or password'],
      ['https://gitlab.example.com/?x=1', 'must not contain a query'],
      ['https://gitlab.example.com/#frag', 'must not contain a fragment'],
      [`https://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.example:8443`, 'has a host longer than 253 characters'],
      [`https://gitlab.example.com/${'a'.repeat(2048)}`, 'must be 1 to 2048 characters'],
      ['gitlab.example.com', 'is not a URL'],
      ['https://git lab.example.com', 'must not contain spaces or control characters'],
      ['', 'must be 1 to 2048 characters'],
    ] as const) {
      expect([text.slice(0, 40), normaliseBaseUrl(text)]).toEqual([text.slice(0, 40), { problem }])
    }
  })
})

describe('normaliseCloneUrl', () => {
  const base = { baseUrl: 'https://git.example.com:8443', host: 'git.example.com:8443' }
  test('on the same host and port, with a path; the name without .git', () => {
    expect(normaliseCloneUrl('https://Git.Example.com:8443/team/app.git/', base)).toEqual({ cloneUrl: 'https://git.example.com:8443/team/app.git', path: 'team/app.git' })
    expect(repositoryNameOf('team/sub/app.git')).toBe('team/sub/app')
    expect(repositoryNameOf('team/app')).toBe('team/app')
  })
  test('refused: another host, another port, no path, dot segments, http', () => {
    expect(normaliseCloneUrl('https://evil.example.com:8443/a.git', base)).toEqual({ problem: 'must be on git.example.com:8443' })
    expect(normaliseCloneUrl('https://git.example.com/a.git', base)).toEqual({ problem: 'must be on git.example.com:8443' })
    expect(normaliseCloneUrl('https://git.example.com:8443/', base)).toEqual({ problem: 'must name a repository' })
    expect(normaliseCloneUrl('http://git.example.com:8443/a.git', base)).toEqual({ problem: 'must start with https://' })
  })
})
