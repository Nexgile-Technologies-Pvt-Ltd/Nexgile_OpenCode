/**
 * DSK-15: the environment variables that move the app's hosted services (site, updates, docs, OAuth relay) are used
 * only with https:, or http: to this computer for tests; anything else leaves the default host.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import {
  DEFAULT_NEXGILE_SITE_URL,
  getNexgileDocsUrl,
  getNexgileOAuthRelayUrl,
  getNexgileReleasesUrl,
  getNexgileSiteUrl,
  getNexgileUpdateFeedUrl,
  ignoredServiceUrlOverrides,
  isAllowedServiceUrl,
  readServiceUrlEnv,
  SERVICE_URL_ENV_NAMES,
} from '../nexgile-services'

const saved = Object.fromEntries(SERVICE_URL_ENV_NAMES.map(name => [name, process.env[name]]))
afterEach(() => {
  for (const name of SERVICE_URL_ENV_NAMES) {
    if (saved[name] === undefined) delete process.env[name]
    else process.env[name] = saved[name]
  }
})
function clear(): void {
  for (const name of SERVICE_URL_ENV_NAMES) delete process.env[name]
}

describe('isAllowedServiceUrl (DSK-15)', () => {
  it.each([
    'https://code.nexgile.com/releases',
    'https://staging.example.com:8443/releases/',
    'http://127.0.0.1:4567',
    'http://127.0.0.1:4567/releases/',
    'http://localhost:8787/docs',
    'http://LOCALHOST:8787',
    'http://[::1]:9000/feed',
  ])('allows %s', url => {
    expect(isAllowedServiceUrl(url)).toBe(true)
  })

  it.each([
    'http://example.com/releases',
    'http://10.0.0.5/releases',
    'http://127.0.0.2/releases',
    'http://localhost.example.com/releases',
    'http://127.0.0.1.nip.io/releases',
    'ftp://127.0.0.1/releases',
    'file:///tmp/releases',
    'javascript:alert(1)',
    'code.nexgile.com/releases',
    '//code.nexgile.com/releases',
    '',
  ])('refuses %s', url => {
    expect(isAllowedServiceUrl(url)).toBe(false)
  })
})

describe('readServiceUrlEnv and the service URLs (DSK-15)', () => {
  it('ignores NEXGILE_UPDATE_URL=http://example.com/releases: updates come from https://code.nexgile.com/releases', () => {
    clear()
    process.env.NEXGILE_UPDATE_URL = 'http://example.com/releases'
    expect(readServiceUrlEnv('NEXGILE_UPDATE_URL')).toBeUndefined()
    expect(getNexgileReleasesUrl('standard')).toBe('https://code.nexgile.com/releases')
    expect(getNexgileReleasesUrl('taa')).toBe('https://code.nexgile.com/releases/taa')
    expect(getNexgileUpdateFeedUrl('stable', 'standard')).toBe('https://code.nexgile.com/releases/latest')
    expect(ignoredServiceUrlOverrides()).toEqual(['NEXGILE_UPDATE_URL'])
  })

  it('still follows http://127.0.0.1:<port> (the end-to-end tests) and https overrides', () => {
    clear()
    process.env.NEXGILE_UPDATE_URL = 'http://127.0.0.1:4567/releases/'
    expect(getNexgileReleasesUrl('standard')).toBe('http://127.0.0.1:4567/releases')
    process.env.NEXGILE_SITE_URL = 'https://staging.example.com/'
    expect(getNexgileSiteUrl()).toBe('https://staging.example.com')
    expect(getNexgileDocsUrl()).toBe('https://staging.example.com/docs')
    expect(ignoredServiceUrlOverrides()).toEqual([])
  })

  it('ignores an http site override for every service it would move', () => {
    clear()
    process.env.NEXGILE_SITE_URL = 'http://attacker.example/'
    expect(getNexgileSiteUrl()).toBe(DEFAULT_NEXGILE_SITE_URL)
    expect(getNexgileReleasesUrl('standard')).toBe(`${DEFAULT_NEXGILE_SITE_URL}/releases`)
    expect(getNexgileDocsUrl()).toBe(`${DEFAULT_NEXGILE_SITE_URL}/docs`)
    expect(getNexgileOAuthRelayUrl()).toBe(`${DEFAULT_NEXGILE_SITE_URL}/auth/callback`)
    expect(ignoredServiceUrlOverrides()).toEqual(['NEXGILE_SITE_URL'])
  })

  it('ignores http docs and OAuth relay overrides, and names each one ignored', () => {
    clear()
    process.env.NEXGILE_DOCS_URL = 'http://docs.example/'
    process.env.NEXGILE_OAUTH_RELAY_URL = 'http://relay.example/cb?token=secret'
    expect(getNexgileDocsUrl()).toBe(`${DEFAULT_NEXGILE_SITE_URL}/docs`)
    expect(getNexgileOAuthRelayUrl()).toBe(`${DEFAULT_NEXGILE_SITE_URL}/auth/callback`)
    const ignored = ignoredServiceUrlOverrides()
    expect(ignored).toEqual(['NEXGILE_DOCS_URL', 'NEXGILE_OAUTH_RELAY_URL'])
    // Names only: never the values
    expect(ignored.join(' ')).not.toContain('secret')
  })

  it('treats an empty or blank value as unset', () => {
    clear()
    process.env.NEXGILE_UPDATE_URL = '   '
    expect(readServiceUrlEnv('NEXGILE_UPDATE_URL')).toBeUndefined()
    expect(ignoredServiceUrlOverrides()).toEqual([])
    expect(getNexgileReleasesUrl('standard')).toBe(`${DEFAULT_NEXGILE_SITE_URL}/releases`)
  })
})
