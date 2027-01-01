/**
 * Builds fake Chrome, Edge and Firefox profiles with cookie databases, for the cookie import tests
 * (unit tests and the end-to-end test). Values are encrypted the way each browser does it.
 * Test-only: nothing in the app imports this file.
 */

import { mkdirSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { createHash } from 'crypto'
import { openSqliteDatabase } from './sqlite'
import { chromiumUserDataDir, firefoxRootDirs, type CookieSourceEnv } from './sources'
import { deriveCbcKey, encryptCbc, encryptGcm } from '@nexgile/shared/credentials/chromium-cipher'

export interface FixtureCookie {
  host: string
  name: string
  value: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  /** Chromium: -1 unspecified, 0 none, 1 lax, 2 strict. Firefox: 0 none, 1 lax, 2 strict */
  sameSite?: number
  /** Unix seconds; omit for a session cookie (Chromium only) */
  expires?: number
  /** Chromium: store the value as plain text instead of encrypting it */
  plain?: boolean
  /** Chromium: value prefix to encrypt with (v10, v11, v20) */
  prefix?: string
  /** Chromium: partitioned (CHIPS) cookie */
  topFrameSiteKey?: string
  /** Firefox: origin attributes (containers, private browsing) */
  originAttributes?: string
  /** Firefox: write the expiry in milliseconds (Firefox 135+) */
  expiryInMs?: boolean
}

export interface ChromiumFixtureOptions {
  browser: 'chrome' | 'edge'
  env: CookieSourceEnv
  profileDir?: string
  profileName?: string
  cookies: FixtureCookie[]
  /** Use the Network/Cookies location (newer Chromium) */
  networkFolder?: boolean
  /** Prefix values with SHA-256(host) (cookie database version 24+) */
  hostDigest?: boolean
  /** macOS Keychain password */
  keychainPassword?: string
  /** Windows: the AES-256 key that "Local State" holds (DPAPI-wrapped as-is: the test's DPAPI is identity) */
  windowsKey?: Buffer
}

const CHROMIUM_EPOCH_OFFSET_SECONDS = 11_644_473_600

function chromiumTime(unixSeconds: number): bigint {
  return BigInt(Math.round((unixSeconds + CHROMIUM_EPOCH_OFFSET_SECONDS) * 1_000_000))
}

export function writeChromiumProfile(options: ChromiumFixtureOptions): string {
  const userDataDir = chromiumUserDataDir(options.browser, options.env)!
  const profileDirName = options.profileDir ?? 'Default'
  const profileDir = join(userDataDir, profileDirName)
  const dbPath = options.networkFolder === false ? join(profileDir, 'Cookies') : join(profileDir, 'Network', 'Cookies')
  mkdirSync(dirname(dbPath), { recursive: true })

  const localState: Record<string, unknown> = {
    profile: { info_cache: { [profileDirName]: { name: options.profileName ?? 'Person 1' } } },
  }
  if (options.windowsKey) {
    localState.os_crypt = { encrypted_key: Buffer.concat([Buffer.from('DPAPI'), options.windowsKey]).toString('base64') }
  }
  writeFileSync(join(userDataDir, 'Local State'), JSON.stringify(localState))

  const db = openSqliteDatabase(dbPath)
  db.exec(`CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    INSERT INTO meta VALUES('version', '${options.hostDigest ? 24 : 21}');
    CREATE TABLE cookies(creation_utc INTEGER NOT NULL, host_key TEXT NOT NULL, top_frame_site_key TEXT NOT NULL,
      name TEXT NOT NULL, value TEXT NOT NULL, encrypted_value BLOB NOT NULL, path TEXT NOT NULL, expires_utc INTEGER NOT NULL,
      is_secure INTEGER NOT NULL, is_httponly INTEGER NOT NULL, last_access_utc INTEGER NOT NULL, has_expires INTEGER NOT NULL,
      is_persistent INTEGER NOT NULL, priority INTEGER NOT NULL, samesite INTEGER NOT NULL, source_scheme INTEGER NOT NULL,
      source_port INTEGER NOT NULL, last_update_utc INTEGER NOT NULL)`)
  const insert = db.prepare(`INSERT INTO cookies VALUES (0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, 2, 443, 0)`)

  const platform = options.env.platform
  for (const cookie of options.cookies) {
    let encrypted: Buffer = Buffer.alloc(0)
    let value = cookie.value
    if (!cookie.plain) {
      const plain = options.hostDigest
        ? Buffer.concat([createHash('sha256').update(cookie.host).digest(), Buffer.from(cookie.value)])
        : Buffer.from(cookie.value)
      const prefix = cookie.prefix ?? 'v10'
      if (platform === 'win32') {
        encrypted = encryptGcm(plain, options.windowsKey!, Buffer.alloc(12, 7), prefix)
      } else if (platform === 'darwin') {
        encrypted = encryptCbc(plain, deriveCbcKey(options.keychainPassword ?? '', 1003), prefix)
      } else {
        encrypted = encryptCbc(plain, deriveCbcKey(prefix === 'v11' ? '' : 'peanuts', 1), prefix)
      }
      value = ''
    }
    const hasExpires = cookie.expires !== undefined
    insert.run(
      cookie.host,
      cookie.topFrameSiteKey ?? '',
      cookie.name,
      value,
      encrypted,
      cookie.path ?? '/',
      hasExpires ? chromiumTime(cookie.expires!) : 0n,
      cookie.secure ? 1 : 0,
      cookie.httpOnly ? 1 : 0,
      hasExpires ? 1 : 0,
      hasExpires ? 1 : 0,
      cookie.sameSite ?? -1,
    )
  }
  db.close()
  return profileDir
}

export interface FirefoxFixtureOptions {
  env: CookieSourceEnv
  profiles: Array<{ name: string; path: string; isDefault?: boolean; cookies: FixtureCookie[] }>
}

export function writeFirefoxProfiles(options: FirefoxFixtureOptions): string {
  const root = firefoxRootDirs(options.env)[0]!
  mkdirSync(root, { recursive: true })
  const ini: string[] = ['[General]', 'StartWithLastProfile=1', 'Version=2', '']
  options.profiles.forEach((profile, index) => {
    ini.push(`[Profile${index}]`, `Name=${profile.name}`, 'IsRelative=1', `Path=${profile.path}`)
    if (profile.isDefault) ini.push('Default=1')
    ini.push('')

    const profileDir = join(root, ...profile.path.split('/'))
    mkdirSync(profileDir, { recursive: true })
    const db = openSqliteDatabase(join(profileDir, 'cookies.sqlite'))
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT '', name TEXT, value TEXT,
        host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER, creationTime INTEGER, isSecure INTEGER, isHttpOnly INTEGER,
        inBrowserElement INTEGER DEFAULT 0, sameSite INTEGER DEFAULT 0, rawSameSite INTEGER DEFAULT 0, schemeMap INTEGER DEFAULT 0,
        isPartitionedAttributeSet INTEGER DEFAULT 0)`)
    const insert = db.prepare(`INSERT INTO moz_cookies (originAttributes, name, value, host, path, expiry, lastAccessed, creationTime, isSecure, isHttpOnly, sameSite)
      VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`)
    for (const cookie of profile.cookies) {
      const expires = cookie.expires ?? Math.floor(Date.now() / 1000) + 86_400
      insert.run(
        cookie.originAttributes ?? '',
        cookie.name,
        cookie.value,
        cookie.host,
        cookie.path ?? '/',
        cookie.expiryInMs ? expires * 1000 : expires,
        cookie.secure ? 1 : 0,
        cookie.httpOnly ? 1 : 0,
        cookie.sameSite ?? 0,
      )
    }
    // Leave recent writes in the WAL, as a running Firefox would
    db.close()
  })
  writeFileSync(join(root, 'profiles.ini'), ini.join('\n'))
  return root
}
