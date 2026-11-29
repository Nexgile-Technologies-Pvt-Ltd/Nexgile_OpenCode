/**
 * Cookie import from Chrome, Edge and Firefox (issue #74, CW-52).
 * Each test builds a fake home folder with real SQLite cookie databases, encrypted as each browser does it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { listCookieSources, type CookieSourceEnv } from '../sources'
import { importCookies, toElectronCookie, cookieUrl, type CookieStore } from '../index'
import { normalizeSites, hostMatchesSites, firefoxExpiryToUnixSeconds } from '../read-cookies'
import type { ChromiumKeyProvider } from '../chromium-crypto'
import { writeChromiumProfile, writeFirefoxProfiles } from '../fixtures'
import { setSqliteLoaderForTests, sqliteAvailable, SqliteUnavailableError, type SqliteModule } from '../sqlite'

// The tests that write and read cookie databases need node:sqlite: Bun 1.3.10, the version CI pins,
// has none (docs/ci.md lists this skip). The app's Electron has it; the rest of the file runs anywhere.
const SQLITE = sqliteAvailable()
if (!SQLITE) console.warn(`cookie-import.test.ts: skipping the tests that open a cookie database: needs node:sqlite (Bun 1.4 or later), which Bun ${Bun.version} does not have (docs/ci.md)`)

const NOW = Math.floor(Date.now() / 1000)
const DAY = 86_400

let home: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cookie-import-test-'))
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

class FakeStore implements CookieStore {
  cookies: Electron.CookiesSetDetails[] = []
  reject?: (details: Electron.CookiesSetDetails) => boolean
  async set(details: Electron.CookiesSetDetails): Promise<void> {
    if (this.reject?.(details)) throw new Error('refused')
    this.cookies.push(details)
  }
  byName(name: string) {
    return this.cookies.find(c => c.name === name)
  }
}

function keys(overrides: Partial<ChromiumKeyProvider> = {}): ChromiumKeyProvider {
  return {
    keychainPassword: async () => null,
    keyringPassword: async () => null,
    dpapiUnprotect: async (data) => data,
    ...overrides,
  }
}

describe('finding browser profiles', () => {
  it.skipIf(!SQLITE)('lists Chrome, Edge and Firefox profiles on Linux with their display names', () => {
    const env: CookieSourceEnv = { platform: 'linux', home }
    writeChromiumProfile({ browser: 'chrome', env, profileName: 'Work', cookies: [] })
    writeChromiumProfile({ browser: 'edge', env, profileDir: 'Profile 1', profileName: 'Personal', cookies: [], networkFolder: false })
    writeFirefoxProfiles({ env, profiles: [
      { name: 'default', path: 'abc.default', cookies: [] },
      { name: 'default-release', path: 'xyz.default-release', isDefault: true, cookies: [] },
    ] })

    const sources = listCookieSources(env)
    expect(sources.map(s => [s.browser, s.profileName])).toEqual([
      ['chrome', 'Work'],
      ['edge', 'Personal'],
      ['firefox', 'default-release'],
      ['firefox', 'default'],
    ])
    expect(sources[0]!.id).toBe('chrome:Default')
    expect(sources[0]!.browserName).toBe('Google Chrome')
  })

  it.skipIf(!SQLITE)('looks in the macOS and Windows locations', () => {
    const mac: CookieSourceEnv = { platform: 'darwin', home }
    writeChromiumProfile({ browser: 'chrome', env: mac, cookies: [] })
    expect(listCookieSources(mac)[0]!.profilePath).toBe(join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'Default'))

    const win: CookieSourceEnv = { platform: 'win32', home, localAppData: join(home, 'Local'), appData: join(home, 'Roaming') }
    writeChromiumProfile({ browser: 'edge', env: win, cookies: [], windowsKey: randomBytes(32) })
    writeFirefoxProfiles({ env: win, profiles: [{ name: 'p', path: 'Profiles/p.default', cookies: [] }] })
    const sources = listCookieSources(win)
    expect(sources.map(s => s.profilePath)).toEqual([
      join(home, 'Local', 'Microsoft', 'Edge', 'User Data', 'Default'),
      join(home, 'Roaming', 'Mozilla', 'Firefox', 'Profiles', 'p.default'),
    ])
  })

  it('returns nothing when no browser is installed', () => {
    expect(listCookieSources({ platform: 'linux', home })).toEqual([])
  })
})

describe.skipIf(!SQLITE)('importing from Chrome and Edge', () => {
  it('decrypts Linux v10 and v11 values, with and without the host digest, and keeps attributes', async () => {
    const env: CookieSourceEnv = { platform: 'linux', home }
    writeChromiumProfile({ browser: 'chrome', env, hostDigest: true, cookies: [
      { host: '.example.com', name: 'sid', value: 'secret-1', secure: true, httpOnly: true, sameSite: 1, expires: NOW + DAY },
      { host: 'app.example.com', name: 'host_only', value: 'secret-2', path: '/app', expires: NOW + DAY, prefix: 'v11' },
      { host: 'plain.test', name: 'plain', value: 'not-encrypted', plain: true, expires: NOW + DAY },
      { host: 'session.test', name: 'session', value: 'tab-life' },
      { host: 'old.test', name: 'expired', value: 'x', expires: NOW - DAY },
      { host: 'embed.test', name: 'chips', value: 'x', expires: NOW + DAY, topFrameSiteKey: 'https://top.test' },
    ] })

    const store = new FakeStore()
    const result = await importCookies({ sourceId: 'chrome:Default' }, store, { env, keys: keys() })

    expect(result.error).toBeUndefined()
    expect(result.imported).toBe(4)
    expect(result.sites).toBe(4)
    expect(result.skipped).toEqual({ expired: 1, partitioned: 1 })

    expect(store.byName('sid')).toMatchObject({
      url: 'https://example.com/', domain: '.example.com', value: 'secret-1', secure: true, httpOnly: true, sameSite: 'lax',
    })
    expect(store.byName('sid')!.expirationDate).toBeCloseTo(NOW + DAY, 0)
    // Host-only cookies carry no domain attribute
    expect(store.byName('host_only')).toMatchObject({ url: 'http://app.example.com/app', path: '/app', value: 'secret-2' })
    expect(store.byName('host_only')!.domain).toBeUndefined()
    expect(store.byName('plain')!.value).toBe('not-encrypted')
    // Session cookies stay session cookies
    expect(store.byName('session')!.expirationDate).toBeUndefined()
  })

  it('decrypts macOS values with the Keychain password', async () => {
    const env: CookieSourceEnv = { platform: 'darwin', home }
    writeChromiumProfile({ browser: 'edge', env, keychainPassword: 'k3ych4in', cookies: [
      { host: '.github.com', name: 'user_session', value: 'abc123', secure: true, expires: NOW + DAY },
    ] })
    let askedFor: string | null = null
    const store = new FakeStore()
    const result = await importCookies({ sourceId: 'edge:Default' }, store, {
      env,
      keys: keys({ keychainPassword: async (browser) => { askedFor = browser; return 'k3ych4in' } }),
    })
    expect(askedFor === 'edge').toBe(true)
    expect(result.imported).toBe(1)
    expect(store.byName('user_session')!.value).toBe('abc123')
  })

  it('reports no-key when the Keychain refuses', async () => {
    const env: CookieSourceEnv = { platform: 'darwin', home }
    writeChromiumProfile({ browser: 'chrome', env, keychainPassword: 'pw', cookies: [
      { host: '.github.com', name: 'user_session', value: 'abc123', expires: NOW + DAY },
    ] })
    const result = await importCookies({ sourceId: 'chrome:Default' }, new FakeStore(), { env, keys: keys() })
    expect(result.imported).toBe(0)
    expect(result.error).toBe('no-key')
    expect(result.skipped['no-key']).toBe(1)
  })

  it('decrypts Windows AES-GCM values with the DPAPI key and skips app-bound (v20) values', async () => {
    const env: CookieSourceEnv = { platform: 'win32', home, localAppData: join(home, 'Local') }
    const windowsKey = randomBytes(32)
    writeChromiumProfile({ browser: 'chrome', env, windowsKey, hostDigest: true, cookies: [
      { host: '.contoso.com', name: 'auth', value: 'gcm-value', secure: true, sameSite: 0, expires: NOW + DAY },
      { host: '.contoso.com', name: 'bound', value: 'x', expires: NOW + DAY, prefix: 'v20' },
    ] })
    const store = new FakeStore()
    const result = await importCookies({ sourceId: 'chrome:Default' }, store, { env, keys: keys() })
    expect(result.imported).toBe(1)
    expect(result.skipped['app-bound']).toBe(1)
    expect(store.byName('auth')).toMatchObject({ value: 'gcm-value', sameSite: 'no_restriction', secure: true })
  })

  it('says app-bound when every value is app-bound', async () => {
    const env: CookieSourceEnv = { platform: 'win32', home, localAppData: join(home, 'Local') }
    writeChromiumProfile({ browser: 'chrome', env, windowsKey: randomBytes(32), cookies: [
      { host: '.contoso.com', name: 'bound', value: 'x', expires: NOW + DAY, prefix: 'v20' },
    ] })
    const result = await importCookies({ sourceId: 'chrome:Default' }, new FakeStore(), { env, keys: keys() })
    expect(result.error).toBe('app-bound')
  })

  it('imports only the chosen sites', async () => {
    const env: CookieSourceEnv = { platform: 'linux', home }
    writeChromiumProfile({ browser: 'chrome', env, cookies: [
      { host: '.github.com', name: 'a', value: '1', expires: NOW + DAY },
      { host: 'gist.github.com', name: 'b', value: '2', expires: NOW + DAY },
      { host: '.notgithub.com', name: 'c', value: '3', expires: NOW + DAY },
      { host: '.google.com', name: 'd', value: '4', expires: NOW + DAY },
    ] })
    const store = new FakeStore()
    const result = await importCookies({ sourceId: 'chrome:Default', sites: ['https://www.GitHub.com/login'] }, store, { env, keys: keys() })
    expect(store.cookies.map(c => c.name).sort()).toEqual(['a', 'b'])
    expect(result.skipped.filtered).toBe(2)
  })

  it('counts cookies the built-in browser refuses', async () => {
    const env: CookieSourceEnv = { platform: 'linux', home }
    writeChromiumProfile({ browser: 'chrome', env, cookies: [
      { host: '.a.test', name: 'ok', value: '1', expires: NOW + DAY },
      { host: '.b.test', name: 'bad', value: '2', expires: NOW + DAY },
    ] })
    const store = new FakeStore()
    store.reject = (c) => c.name === 'bad'
    const result = await importCookies({ sourceId: 'chrome:Default' }, store, { env, keys: keys() })
    expect(result).toMatchObject({ imported: 1, failed: 1, sites: 1 })
  })

  it('reports a profile that no longer exists', async () => {
    const result = await importCookies({ sourceId: 'chrome:Profile 9' }, new FakeStore(), { env: { platform: 'linux', home }, keys: keys() })
    expect(result.error).toBe('not-found')
  })
})

describe.skipIf(!SQLITE)('importing from Firefox', () => {
  it('imports plain values, reads millisecond expiries, and leaves out containers and expired cookies', async () => {
    const env: CookieSourceEnv = { platform: 'linux', home }
    writeFirefoxProfiles({ env, profiles: [{ name: 'default-release', path: 'p.default-release', isDefault: true, cookies: [
      { host: '.mozilla.org', name: 'session', value: 'ff-1', secure: true, httpOnly: true, sameSite: 2 },
      { host: 'bugzilla.mozilla.org', name: 'ms', value: 'ff-2', expiryInMs: true, expires: NOW + 2 * DAY },
      { host: '.mozilla.org', name: 'container', value: 'x', originAttributes: '^userContextId=2' },
      { host: '.mozilla.org', name: 'old', value: 'x', expires: NOW - DAY },
      // Firefox records SameSite=None for cookies that never set it; without Secure that becomes "unspecified"
      { host: 'insecure.test', name: 'lax_default', value: 'ff-3', sameSite: 0 },
    ] }] })

    const [source] = listCookieSources(env)
    const store = new FakeStore()
    const result = await importCookies({ sourceId: source!.id }, store, { env })

    expect(result).toMatchObject({ imported: 3, failed: 0, sites: 3 })
    expect(result.skipped).toEqual({ container: 1, expired: 1 })
    expect(store.byName('session')).toMatchObject({ value: 'ff-1', secure: true, httpOnly: true, sameSite: 'strict', domain: '.mozilla.org' })
    expect(store.byName('ms')!.expirationDate).toBeCloseTo(NOW + 2 * DAY, 0)
    expect(store.byName('lax_default')!.sameSite).toBe('unspecified')
  })
})

describe('helpers', () => {
  it('normalizes typed sites', () => {
    expect(normalizeSites([' https://www.GitHub.com/login ', '*.google.com', 'example.org/path', ''])).toEqual(['github.com', 'google.com', 'example.org'])
  })

  it('matches a site and its subdomains only', () => {
    expect(hostMatchesSites('.github.com', ['github.com'])).toBe(true)
    expect(hostMatchesSites('api.github.com', ['github.com'])).toBe(true)
    expect(hostMatchesSites('notgithub.com', ['github.com'])).toBe(false)
    expect(hostMatchesSites('anything.test', [])).toBe(true)
  })

  it('reads Firefox expiries in seconds and milliseconds', () => {
    expect(firefoxExpiryToUnixSeconds(1_900_000_000)).toBe(1_900_000_000)
    expect(firefoxExpiryToUnixSeconds(1_900_000_000_000)).toBe(1_900_000_000)
  })

  it('builds the URL Electron needs', () => {
    expect(cookieUrl({ host: '.example.com', path: '/', secure: true })).toBe('https://example.com/')
    expect(cookieUrl({ host: 'example.com', path: 'x', secure: false })).toBe('http://example.com/x')
    expect(toElectronCookie({ host: 'a.test', name: 'n', value: 'v', path: '/', secure: false, httpOnly: false, sameSite: 'lax' }))
      .toEqual({ url: 'http://a.test/', name: 'n', value: 'v', path: '/', secure: false, httpOnly: false, sameSite: 'lax' })
  })
})

describe('loading node:sqlite only when a database is opened (DSK-11)', () => {
  const folder = join(import.meta.dir, '..')

  it('does not load it when the import code is loaded, in a fresh process', () => {
    // A fresh Bun process, so nothing loaded the folder before the loader is counted; run outside
    // the repository so its bunfig preload stays out
    const script = `
      const sqlite = await import(${JSON.stringify(join(folder, 'sqlite.ts'))})
      let loads = 0
      sqlite.setSqliteLoaderForTests(() => { loads++; throw new sqlite.SqliteUnavailableError() })
      await import(${JSON.stringify(join(folder, 'index.ts'))})
      await import(${JSON.stringify(join(folder, 'read-cookies.ts'))})
      await import(${JSON.stringify(join(folder, 'sources.ts'))})
      console.log(JSON.stringify({ loads }))
    `
    const run = Bun.spawnSync([process.execPath, '-e', script], { cwd: home, env: { ...process.env, NO_COLOR: '1' } })
    expect(run.stderr.toString()).toBe('')
    expect(JSON.parse(run.stdout.toString().trim())).toEqual({ loads: 0 })
    expect(run.exitCode).toBe(0)
  })

  it('asks for it only when a database is opened, and says so where it does not exist', async () => {
    let loads = 0
    setSqliteLoaderForTests(() => {
      loads++
      throw new SqliteUnavailableError()
    })
    try {
      // Nothing that only looks at folders, sites or values needs it
      expect(listCookieSources({ platform: 'linux', home })).toEqual([])
      expect(normalizeSites(['https://www.example.com/a'])).toEqual(['example.com'])
      expect(loads).toBe(0)
      expect(await importCookies({ sourceId: 'chrome:Default' }, new FakeStore(), { env: { platform: 'linux', home } })).toMatchObject({ error: 'not-found' })
      expect(loads).toBe(0)
      // Opening one asks for it, and a runtime without it is not reported as a locked database
      const { readChromiumCookies, readFirefoxCookies } = await import('../read-cookies')
      await expect(readChromiumCookies(join(home, 'Cookies'), undefined as never)).rejects.toThrow(SqliteUnavailableError)
      expect(() => readFirefoxCookies(join(home, 'cookies.sqlite'))).toThrow(SqliteUnavailableError)
      expect(loads).toBe(2)
    } finally {
      setSqliteLoaderForTests(undefined)
    }
  })

  it('loads it once, on the first database opened', async () => {
    const real = SQLITE ? (process.getBuiltinModule('node:sqlite') as SqliteModule) : undefined
    let loads = 0
    setSqliteLoaderForTests(() => {
      loads++
      if (!real) throw new SqliteUnavailableError()
      return real
    })
    try {
      if (!real) {
        expect(() => writeFirefoxProfiles({ env: { platform: 'linux', home }, profiles: [{ name: 'p', path: 'p.default', cookies: [] }] })).toThrow(SqliteUnavailableError)
        return
      }
      writeFirefoxProfiles({ env: { platform: 'linux', home }, profiles: [{ name: 'p', path: 'p.default', cookies: [] }] })
      writeChromiumProfile({ browser: 'chrome', env: { platform: 'linux', home }, cookies: [] })
      expect(loads).toBe(1)
    } finally {
      setSqliteLoaderForTests(undefined)
    }
  })
})
