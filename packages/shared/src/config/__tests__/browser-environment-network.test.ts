/**
 * BRW-12: an environment's `network` settings, resolved for the browser (and journey reruns).
 */
import { describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'
import {
  environmentHosts,
  environmentProxyPac,
  exactSiteOrigin,
  hostMatches,
  pacFallbackAnswer,
  pacProxyAnswer,
  resolveEnvironmentNetwork,
} from '../browser-environment-network.ts'

const staging = {
  name: 'staging',
  url: 'https://staging.example.com',
  sites: ['https://api.staging.example.com', '*.cdn.example.com', '!ads.example.com'],
}

describe('resolveEnvironmentNetwork', () => {
  it('answers basic auth for the environment\'s own origin, with the password read from its ref', async () => {
    const asked: string[] = []
    const network = await resolveEnvironmentNetwork(
      { ...staging, network: { basicAuth: { username: 'tester', password: 'env:STAGING_GATE' }, trustCertificates: true, proxy: 'http://proxy.corp:3128' } },
      '/projects/shop',
      async (ref, purpose) => { asked.push(`${ref} ${purpose}`); return 'gate-pass' },
    )
    expect(network.basicAuth).toEqual({ origin: 'https://staging.example.com', username: 'tester', password: 'gate-pass' })
    expect(asked).toEqual(['env:STAGING_GATE sign-in password for https://staging.example.com'])
    expect(network.trustCertificates).toBe(true)
    expect(network.proxy).toBe('http://proxy.corp:3128')
    expect(network.problems).toEqual([])
  })

  it('reports a password it cannot read, never guesses, and never answers without an origin', async () => {
    const unread = await resolveEnvironmentNetwork(
      { ...staging, network: { basicAuth: { username: 'tester', password: 'secret:gate' } } },
      '/p',
      async () => undefined,
    )
    expect(unread.basicAuth).toBeUndefined()
    expect(unread.problems[0]).toContain('could not be read (set it in Settings > Browser > Test accounts)')
    expect(unread.problems.join(' ')).not.toContain('gate-pass')

    const noOrigin = await resolveEnvironmentNetwork({ name: 'x', sites: [], network: { basicAuth: { username: 'u', password: 'env:P' } } }, '/p', async () => 'v')
    expect(noOrigin.basicAuth).toBeUndefined()
    expect(noOrigin.problems).toContain('x\'s basicAuth names no single site; it is not used.')
  })

  it('resolves client certificate files against the project and reads their passphrase', async () => {
    const network = await resolveEnvironmentNetwork(
      { ...staging, network: { clientCertificates: [{ site: 'https://mtls.staging.example.com', pfx: 'certs/client.pfx', passphrase: 'env:PFX' }, { site: '*.example.com', cert: 'c.pem' }] } },
      '/projects/shop',
      async () => 'pfx-pass',
    )
    // Resolved against the project folder (`C:\projects\shop\…` on Windows)
    expect(network.clientCertificates).toEqual([{ origin: 'https://mtls.staging.example.com', pfxPath: resolve('/projects/shop', 'certs/client.pfx'), passphrase: 'pfx-pass' }])
    expect(network.problems[0]).toContain('names no single site')
  })

  it('leaves the app\'s proxy alone for "system"', async () => {
    const network = await resolveEnvironmentNetwork({ ...staging, network: { proxy: 'system' } }, '/p', async () => undefined)
    expect(network.proxy).toBeUndefined()
  })
})

describe('hosts and sites', () => {
  it('names the environment\'s hosts as globs, without blocked sites', () => {
    expect(environmentHosts(staging)).toEqual(['staging.example.com', 'api.staging.example.com', '*.cdn.example.com'])
    expect(hostMatches('img.cdn.example.com', environmentHosts(staging))).toBe(true)
    expect(hostMatches('cdn.example.com', environmentHosts(staging))).toBe(true)
    expect(hostMatches('example.com', environmentHosts(staging))).toBe(false)
    expect(hostMatches('evilstaging.example.com', environmentHosts(staging))).toBe(false)
  })

  it('takes an origin only from a single site', () => {
    expect(exactSiteOrigin('staging.example.com')).toBe('https://staging.example.com')
    expect(exactSiteOrigin('http://localhost:5173/app')).toBe('http://localhost:5173')
    expect(exactSiteOrigin('*.example.com')).toBeUndefined()
  })
})

describe('the proxy as a PAC script', () => {
  it('sends the environment\'s hosts through its proxy, loopback and every other site as the app does', () => {
    expect(pacProxyAnswer('http://proxy.corp:3128')).toBe('PROXY proxy.corp:3128')
    expect(pacProxyAnswer('proxy.corp:3128')).toBe('PROXY proxy.corp:3128')
    expect(pacProxyAnswer('socks5://127.0.0.1:1080')).toBe('SOCKS5 127.0.0.1:1080')
    expect(pacProxyAnswer('direct')).toBe('DIRECT')
    expect(pacFallbackAnswer(null)).toEqual({ answer: 'DIRECT', exact: true })
    expect(pacFallbackAnswer({ mode: 'fixed_servers', proxyRules: 'http://app.proxy:8080' })).toEqual({ answer: 'PROXY app.proxy:8080; DIRECT', exact: true })
    expect(pacFallbackAnswer({ mode: 'system' }).exact).toBe(false)

    const pac = environmentProxyPac([{ hosts: environmentHosts(staging), proxy: 'http://proxy.corp:3128' }], 'DIRECT')!
    const FindProxyForURL = new Function('shExpMatch', `${pac}; return FindProxyForURL`)(
      (host: string, glob: string) => new RegExp(`^${glob.replace(/[.]/g, '\\.').replace(/\*/g, '.*')}$`).test(host),
    ) as (url: string, host: string) => string
    expect(FindProxyForURL('https://staging.example.com/', 'staging.example.com')).toBe('PROXY proxy.corp:3128')
    expect(FindProxyForURL('https://a.cdn.example.com/', 'a.cdn.example.com')).toBe('PROXY proxy.corp:3128')
    expect(FindProxyForURL('https://www.google.com/', 'www.google.com')).toBe('DIRECT')
    expect(FindProxyForURL('http://localhost:5173/', 'localhost')).toBe('DIRECT')
    expect(environmentProxyPac([], 'DIRECT')).toBeUndefined()
  })
})
