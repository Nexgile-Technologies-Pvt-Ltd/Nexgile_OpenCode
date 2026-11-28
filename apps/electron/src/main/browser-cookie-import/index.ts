/**
 * Cookie import into the built-in browser (issue #74, CW-52).
 *
 * The user picks a browser profile (Chrome, Edge or Firefox) and, optionally, the sites to bring over.
 * The cookies are read from that profile's database, decrypted where needed, and set in the built-in
 * browser's session, so sites the user is signed in to over there are signed in here too.
 * Nothing is sent anywhere and nothing is kept besides the cookies themselves.
 */

import { dirname, join } from 'path'
import { homedir } from 'os'
import type { Session as ElectronSession } from 'electron'
import type { CookieImportRequest, CookieImportResult, CookieImportSource } from '@nexgile/app-ui/shared/cookie-import-types'
import { listCookieSources, currentCookieSourceEnv, chromiumCookieDb, type CookieSourceEnv } from './sources'
import { ChromiumCookieDecryptor, systemKeyProvider, type ChromiumKeyProvider } from './chromium-crypto'
import { readChromiumCookies, readFirefoxCookies, normalizeSites, CookieDatabaseLockedError, type ImportedCookie, type ReadCookiesResult } from './read-cookies'

export { listCookieSources, currentCookieSourceEnv } from './sources'
export type { CookieSourceEnv } from './sources'

/** The part of Electron's cookie store the import uses (tests pass a fake). */
export interface CookieStore {
  set(details: Electron.CookiesSetDetails): Promise<void>
}

export interface CookieImportDeps {
  env?: CookieSourceEnv
  keys?: ChromiumKeyProvider
  now?: number
}

/** The URL Electron needs to set a cookie for `host` and `path`. */
export function cookieUrl(cookie: Pick<ImportedCookie, 'host' | 'path' | 'secure'>): string {
  const host = cookie.host.replace(/^\./, '')
  const path = cookie.path.startsWith('/') ? cookie.path : `/${cookie.path}`
  return `${cookie.secure ? 'https' : 'http'}://${host}${path}`
}

export function toElectronCookie(cookie: ImportedCookie): Electron.CookiesSetDetails {
  // A cookie stored as ".example.com" is a domain cookie; "example.com" is host-only (no domain attribute)
  const domain = cookie.host.startsWith('.') ? cookie.host : undefined
  // SameSite=None needs Secure in Chromium; Firefox records None for cookies that never set the attribute
  const sameSite = cookie.sameSite === 'no_restriction' && !cookie.secure ? 'unspecified' : cookie.sameSite
  return {
    url: cookieUrl(cookie),
    name: cookie.name,
    value: cookie.value,
    ...(domain ? { domain } : {}),
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite,
    ...(cookie.expirationDate !== undefined ? { expirationDate: cookie.expirationDate } : {}),
  }
}

function sourceFor(id: string, env: CookieSourceEnv): CookieImportSource | null {
  return listCookieSources(env).find(s => s.id === id) ?? null
}

async function readSource(source: CookieImportSource, sites: string[], deps: CookieImportDeps, env: CookieSourceEnv): Promise<ReadCookiesResult> {
  if (source.browser === 'firefox') {
    return readFirefoxCookies(join(source.profilePath, 'cookies.sqlite'), { sites, now: deps.now })
  }
  const dbPath = chromiumCookieDb(source.profilePath)
  if (!dbPath) throw new Error(`No cookie database in ${source.profilePath}`)
  const decryptor = new ChromiumCookieDecryptor(source.browser, env.platform, dirname(source.profilePath), deps.keys ?? systemKeyProvider)
  return readChromiumCookies(dbPath, decryptor, { sites, now: deps.now })
}

/** Imports one profile's cookies into `store`. Never throws: problems come back in `error`. */
export async function importCookies(
  request: CookieImportRequest,
  store: CookieStore,
  deps: CookieImportDeps = {},
): Promise<CookieImportResult> {
  const env = deps.env ?? currentCookieSourceEnv(homedir())
  const empty: CookieImportResult = { imported: 0, failed: 0, skipped: {}, sites: 0 }
  const source = sourceFor(request.sourceId, env)
  if (!source) return { ...empty, error: 'not-found' }

  let read: ReadCookiesResult
  try {
    read = await readSource(source, normalizeSites(request.sites), deps, env)
  } catch (error) {
    return { ...empty, error: error instanceof CookieDatabaseLockedError ? 'locked' : 'read-failed', errorDetail: error instanceof Error ? error.message : String(error) }
  }

  let imported = 0
  let failed = 0
  const sites = new Set<string>()
  // Electron sets cookies one by one; a few dozen at a time keeps a large profile quick
  const BATCH = 50
  for (let i = 0; i < read.cookies.length; i += BATCH) {
    const batch = read.cookies.slice(i, i + BATCH)
    const results = await Promise.allSettled(batch.map(cookie => store.set(toElectronCookie(cookie))))
    results.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        imported++
        sites.add(batch[index]!.host.replace(/^\./, ''))
      } else {
        failed++
      }
    })
  }

  const result: CookieImportResult = { imported, failed, skipped: read.skipped, sites: sites.size }
  // Every value was locked away (no Keychain access, or all app-bound): say so instead of "0 imported"
  if (imported === 0 && read.cookies.length === 0) {
    if (read.skipped['app-bound']) result.error = 'app-bound'
    else if (read.skipped['no-key']) result.error = 'no-key'
  }
  return result
}

/** Imports into the built-in browser's own session. */
export async function importCookiesIntoSession(request: CookieImportRequest, ses: ElectronSession, deps?: CookieImportDeps): Promise<CookieImportResult> {
  const result = await importCookies(request, ses.cookies, deps)
  // Write them to disk now, so they survive the app closing right after
  if (result.imported > 0) await ses.cookies.flushStore().catch(() => {})
  return result
}
