import { afterEach, describe, expect, it } from 'bun:test'
import {
  compareVersions,
  getManifestUrl,
  listPublishedVersions,
  parseVersionsIndex,
} from '../manifest'
import {
  getNexgileUpdateFeedUrl,
  getNexgileVersionFeedUrl,
  getNexgileReleasesUrl,
  getNexgileVersionsIndexUrl,
  editionReleasesFolder,
} from '../../nexgile-services'

const realFetch = globalThis.fetch
const savedEnv = { site: process.env.NEXGILE_SITE_URL, update: process.env.NEXGILE_UPDATE_URL }

afterEach(() => {
  globalThis.fetch = realFetch
  if (savedEnv.site === undefined) delete process.env.NEXGILE_SITE_URL
  else process.env.NEXGILE_SITE_URL = savedEnv.site
  if (savedEnv.update === undefined) delete process.env.NEXGILE_UPDATE_URL
  else process.env.NEXGILE_UPDATE_URL = savedEnv.update
})

describe('update feed URLs (issue #1)', () => {
  it('point at the Nexgile release area, never upstream', () => {
    delete process.env.NEXGILE_SITE_URL
    delete process.env.NEXGILE_UPDATE_URL
    expect(getNexgileUpdateFeedUrl()).toBe('https://code.nexgile.com/releases/latest')
    expect(getNexgileVersionFeedUrl('0.15.7')).toBe('https://code.nexgile.com/releases/0.15.7')
    expect(getNexgileVersionsIndexUrl()).toBe('https://code.nexgile.com/releases/versions.json')
    expect(getManifestUrl('latest')).toBe('https://code.nexgile.com/releases/latest/manifest.json')
    expect(getManifestUrl('v0.15.7')).toBe('https://code.nexgile.com/releases/0.15.7/manifest.json')
    for (const url of [getNexgileUpdateFeedUrl(), getManifestUrl('latest'), getNexgileVersionsIndexUrl()]) {
      expect(url).not.toContain('thecraftagents.com')
    }
  })

  it('follow NEXGILE_SITE_URL so tests and staging can use another host', () => {
    process.env.NEXGILE_SITE_URL = 'http://127.0.0.1:4567/'
    expect(getNexgileUpdateFeedUrl()).toBe('http://127.0.0.1:4567/releases/latest')
    expect(getNexgileVersionFeedUrl('1.0.0')).toBe('http://127.0.0.1:4567/releases/1.0.0')
    expect(getManifestUrl('1.0.0')).toBe('http://127.0.0.1:4567/releases/1.0.0/manifest.json')
  })
})

describe('the TAA edition has its own update feed (PRV-07)', () => {
  it('reads releases/taa/ for updates, the version list and older versions', () => {
    delete process.env.NEXGILE_SITE_URL
    delete process.env.NEXGILE_UPDATE_URL
    expect(editionReleasesFolder('standard')).toBe('releases')
    expect(editionReleasesFolder('taa')).toBe('releases/taa')
    expect(getNexgileReleasesUrl('taa')).toBe('https://code.nexgile.com/releases/taa')
    expect(getNexgileUpdateFeedUrl('stable', 'taa')).toBe('https://code.nexgile.com/releases/taa/latest')
    expect(getNexgileUpdateFeedUrl('beta', 'taa')).toBe('https://code.nexgile.com/releases/taa/beta')
    expect(getNexgileVersionFeedUrl('1.2.0', 'taa')).toBe('https://code.nexgile.com/releases/taa/1.2.0')
    expect(getNexgileVersionsIndexUrl('taa')).toBe('https://code.nexgile.com/releases/taa/versions.json')
    // The standard edition (this build) is unchanged
    expect(getNexgileUpdateFeedUrl('stable')).toBe('https://code.nexgile.com/releases/latest')
    expect(getNexgileVersionsIndexUrl()).toBe('https://code.nexgile.com/releases/versions.json')
  })

  it('keeps its own tree under NEXGILE_UPDATE_URL and NEXGILE_SITE_URL', () => {
    process.env.NEXGILE_UPDATE_URL = 'http://127.0.0.1:4567/feed/'
    expect(getNexgileUpdateFeedUrl('stable', 'taa')).toBe('http://127.0.0.1:4567/feed/taa/latest')
    expect(getNexgileUpdateFeedUrl('stable', 'standard')).toBe('http://127.0.0.1:4567/feed/latest')
    delete process.env.NEXGILE_UPDATE_URL
    process.env.NEXGILE_SITE_URL = 'http://127.0.0.1:4567'
    expect(getNexgileUpdateFeedUrl('stable', 'taa')).toBe('http://127.0.0.1:4567/releases/taa/latest')
  })
})

describe('compareVersions', () => {
  it('orders by major, minor and patch numerically', () => {
    expect(compareVersions('0.15.10', '0.15.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '0.99.99')).toBeGreaterThan(0)
    expect(compareVersions('0.15.8', '0.15.8')).toBe(0)
    expect(compareVersions('0.15.7', '0.15.8')).toBeLessThan(0)
  })

  it('sorts a prerelease before its release', () => {
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0-beta.1', '1.0.0-beta.2')).toBeLessThan(0)
  })

  it('compares prerelease numbers as numbers, and a beta before a release candidate (DSK-04)', () => {
    expect(compareVersions('0.16.0-rc.10', '0.16.0-rc.9')).toBeGreaterThan(0)
    expect(compareVersions('0.16.0-rc.2', '0.16.0-rc.10')).toBeLessThan(0)
    expect(compareVersions('0.16.0-beta.3', '0.16.0-rc.1')).toBeLessThan(0)
    expect(compareVersions('0.16.0-rc.1', '0.16.0-rc.1')).toBe(0)
    // Semantic Versioning 2.0.0 rule 11: numeric identifiers before alphanumeric ones, a shorter list first
    expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0)
    expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBeLessThan(0)
    expect(compareVersions('1.0.0-rc.1-hotfix', '1.0.0-rc.1')).toBeGreaterThan(0)
  })
})

describe('parseVersionsIndex', () => {
  it('accepts {versions:[...]}, sorts newest first and keeps date and notes', () => {
    expect(parseVersionsIndex({
      versions: [
        { version: '0.15.7', date: '2026-10-01', notes: 'Older' },
        { version: '0.16.0', date: '2026-11-01' },
        { version: 'v0.15.10' },
      ],
    })).toEqual([
      { version: '0.16.0', date: '2026-11-01' },
      { version: '0.15.10' },
      { version: '0.15.7', date: '2026-10-01', notes: 'Older' },
    ])
  })

  it('accepts a plain array of version strings', () => {
    expect(parseVersionsIndex(['0.1.0', '0.2.0'])).toEqual([{ version: '0.2.0' }, { version: '0.1.0' }])
  })

  it('drops invalid and duplicate entries', () => {
    expect(parseVersionsIndex({
      versions: ['0.2.0', '0.2.0', 'latest', '../../etc', '1.2', null, 42, { version: 7 }, { version: '0.3.0' }],
    })).toEqual([{ version: '0.3.0' }, { version: '0.2.0' }])
    expect(parseVersionsIndex('nonsense')).toEqual([])
    expect(parseVersionsIndex(null)).toEqual([])
  })
})

describe('listPublishedVersions', () => {
  it('reads /releases/versions.json from the Nexgile release area', async () => {
    delete process.env.NEXGILE_SITE_URL
    delete process.env.NEXGILE_UPDATE_URL
    const requested: string[] = []
    globalThis.fetch = (async (input: string | URL | Request) => {
      requested.push(String(input))
      return new Response(JSON.stringify({ versions: ['0.15.7', '0.15.8'] }), { status: 200 })
    }) as unknown as typeof fetch
    expect(await listPublishedVersions()).toEqual([{ version: '0.15.8' }, { version: '0.15.7' }])
    expect(requested).toEqual(['https://code.nexgile.com/releases/versions.json'])
  })

  it('reports an unavailable list instead of returning nothing', async () => {
    globalThis.fetch = (async () => new Response("missing", { status: 404 })) as unknown as typeof fetch
    await expect(listPublishedVersions()).rejects.toThrow('HTTP 404')
  })
})
