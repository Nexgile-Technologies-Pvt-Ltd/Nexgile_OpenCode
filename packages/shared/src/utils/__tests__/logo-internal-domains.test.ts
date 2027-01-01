/** The icon of a source comes from Google's icon service, which must not learn the names of a company's own servers (#1116). */
import { describe, expect, it } from 'bun:test'
import { deriveServiceUrl, getHighQualityLogoUrl, getLogoUrl, isInternalDomain } from '../logo.ts'

const INTERNAL = [
  'http://localhost:4130/mcp', 'http://127.0.0.1:8080', 'http://[fd00::1]/mcp', 'https://splunk/api', 'http://host.docker.internal:4130/mcp',
  'https://alerts.lighthouse.local', 'https://git.lighthouse.corp/api', 'https://wiki.lan', 'https://ops.home.arpa', 'https://search.lighthouse.test/api', 'https://Splunk.Intranet./x',
]

describe('icons of internal servers', () => {
  it('are not asked for', async () => {
    for (const url of INTERNAL) {
      expect({ url, logo: getLogoUrl(url) }).toEqual({ url, logo: null })
      expect({ url, logo: await getHighQualityLogoUrl(url) }).toEqual({ url, logo: null })
    }
  })

  it('nobody waits for a network that never answers', async () => {
    const real = globalThis.fetch
    let asked = 0
    globalThis.fetch = ((_url: string, init?: RequestInit) => new Promise((_, refuse) => {
      asked++
      if (init!.signal!.aborted) refuse(init!.signal!.reason)
      init!.signal!.addEventListener('abort', () => refuse(init!.signal!.reason))
    })) as unknown as typeof fetch
    try {
      const from = performance.now()
      await getHighQualityLogoUrl('https://api.example.com/mcp', undefined, AbortSignal.timeout(50))
      expect(performance.now() - from).toBeLessThan(1_000)
      expect(asked).toBeGreaterThan(0)
    } finally {
      globalThis.fetch = real
    }
  })

  it('a source without a provider is no company', () => {
    expect(deriveServiceUrl({ provider: 'custom' })).toBeNull()
    expect(deriveServiceUrl({ provider: 'custom', mcp: { url: 'https://mcp.example.com' } })).toBe('https://mcp.example.com')
    expect(deriveServiceUrl({ provider: 'linear' })).toBe('https://linear.com')
  })

  it('public names and known providers keep theirs', () => {
    expect(getLogoUrl('https://api.linear.app/mcp')).toContain('url=https://linear.app')
    expect(getLogoUrl('http://host.docker.internal:4110', 'github')).toContain('url=https://github.com')
    for (const host of ['example.com', 'corp.example.com', 'internal.example.org', 'test.de']) expect(isInternalDomain(host)).toBe(false)
  })
})
