/**
 * Reads cookies out of a browser's cookie database (issue #74).
 *
 * The browser may have the database open (and on Windows, locked), so the file and its journal are
 * copied to a temporary folder first and the copy is read. Chrome and Edge use the Chromium schema
 * (`cookies` table, values encrypted, times in microseconds since 1601); Firefox uses `moz_cookies`
 * (plain values, expiry in seconds or, since Firefox 135, milliseconds).
 */

import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import type { DatabaseSync } from 'node:sqlite'
import type { ChromiumCookieDecryptor } from './chromium-crypto'
import { loadSqlite } from './sqlite'

export type ImportedSameSite = 'unspecified' | 'no_restriction' | 'lax' | 'strict'

/** A cookie in the shape Electron's `session.cookies.set` takes, plus where it came from. */
export interface ImportedCookie {
  /** host_key as the browser stored it; a leading dot means "this domain and its subdomains" */
  host: string
  name: string
  value: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: ImportedSameSite
  /** Seconds since the Unix epoch; absent for a session cookie */
  expirationDate?: number
}

export type SkipReason = 'expired' | 'app-bound' | 'no-key' | 'bad-data' | 'partitioned' | 'container' | 'filtered'

export interface ReadCookiesResult {
  cookies: ImportedCookie[]
  skipped: Partial<Record<SkipReason, number>>
}

export class CookieDatabaseLockedError extends Error {
  constructor(path: string, cause: unknown) {
    super(`Could not read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'CookieDatabaseLockedError'
  }
}

/** Microseconds between 1601-01-01 (Windows/Chromium epoch) and 1970-01-01. */
const CHROMIUM_EPOCH_OFFSET_SECONDS = 11_644_473_600

export function chromiumTimeToUnixSeconds(expiresUtc: number | bigint): number {
  return Number(expiresUtc) / 1_000_000 - CHROMIUM_EPOCH_OFFSET_SECONDS
}

/** Firefox stored seconds until version 135 and milliseconds since; real expiries in seconds stay below 1e11. */
export function firefoxExpiryToUnixSeconds(expiry: number | bigint): number {
  const n = Number(expiry)
  return n > 1e11 ? n / 1000 : n
}

const CHROMIUM_SAMESITE: Record<number, ImportedSameSite> = { [-1]: 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict' }

const FIREFOX_SAMESITE: Record<number, ImportedSameSite> = { 0: 'no_restriction', 1: 'lax', 2: 'strict' }

/** Does `host` belong to one of `sites` (the site itself or a subdomain)? Empty `sites` matches everything. */
export function hostMatchesSites(host: string, sites: string[]): boolean {
  if (sites.length === 0) return true
  const bare = host.replace(/^\./, '').toLowerCase()
  return sites.some(site => bare === site || bare.endsWith(`.${site}`))
}

/** Normalizes what the user typed ("https://www.github.com/x", " GitHub.com ") into bare domains. */
export function normalizeSites(input: string[] | undefined): string[] {
  const sites = new Set<string>()
  for (const raw of input ?? []) {
    let site = raw.trim().toLowerCase()
    if (!site) continue
    try {
      if (site.includes('://')) site = new URL(site).hostname
    } catch {
      // keep as typed
    }
    site = site.replace(/\/.*$/, '').replace(/^\*?\./, '').replace(/^www\./, '')
    if (site) sites.add(site)
  }
  return [...sites]
}

/** Copies the database (and journal files) somewhere the browser is not using, and opens the copy. */
function openCopy(dbPath: string): { db: DatabaseSync; cleanup: () => void } {
  // Loaded here, not at import (sqlite.ts); a runtime without it is not a locked database
  const sqlite = loadSqlite()
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-cookie-import-'))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  const copy = join(dir, basename(dbPath))
  try {
    copyFileSync(dbPath, copy)
    for (const suffix of ['-wal', '-journal']) {
      if (existsSync(dbPath + suffix)) {
        try {
          copyFileSync(dbPath + suffix, copy + suffix)
        } catch {
          // The main file is enough; the journal only holds the last few writes
        }
      }
    }
  } catch (error) {
    cleanup()
    throw new CookieDatabaseLockedError(dbPath, error)
  }
  try {
    // Not read-only: SQLite replays a copied WAL into the database when it opens
    return { db: new sqlite.DatabaseSync(copy), cleanup }
  } catch (error) {
    cleanup()
    throw new CookieDatabaseLockedError(dbPath, error)
  }
}

function bump(skipped: ReadCookiesResult['skipped'], reason: SkipReason): void {
  skipped[reason] = (skipped[reason] ?? 0) + 1
}

interface ChromiumRow {
  host_key: string
  name: string
  value: string
  encrypted_value: Uint8Array | null
  path: string
  expires_utc: number | bigint
  is_secure: number | bigint
  is_httponly: number | bigint
  samesite: number | bigint
  has_expires?: number | bigint
  top_frame_site_key?: string | null
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  return new Set(rows.map(r => r.name))
}

export async function readChromiumCookies(
  dbPath: string,
  decryptor: ChromiumCookieDecryptor,
  options: { sites?: string[]; now?: number } = {},
): Promise<ReadCookiesResult> {
  const sites = options.sites ?? []
  const now = options.now ?? Date.now() / 1000
  const { db, cleanup } = openCopy(dbPath)
  const result: ReadCookiesResult = { cookies: [], skipped: {} }
  try {
    const columns = tableColumns(db, 'cookies')
    const optional = ['has_expires', 'top_frame_site_key'].filter(c => columns.has(c))
    const statement = db.prepare(
      `SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite${optional.map(c => `, ${c}`).join('')} FROM cookies`,
    )
    // expires_utc (microseconds since 1601) is past Number.MAX_SAFE_INTEGER
    statement.setReadBigInts(true)
    const rows = statement.all() as unknown as ChromiumRow[]

    for (const row of rows) {
      if (!hostMatchesSites(row.host_key, sites)) { bump(result.skipped, 'filtered'); continue }
      // Cookies partitioned by top-level site (CHIPS) have no equivalent in Electron's cookie API
      if (row.top_frame_site_key) { bump(result.skipped, 'partitioned'); continue }

      const persistent = row.has_expires === undefined ? Number(row.expires_utc) > 0 : Number(row.has_expires) === 1
      const expirationDate = persistent ? chromiumTimeToUnixSeconds(row.expires_utc) : undefined
      if (expirationDate !== undefined && expirationDate <= now) { bump(result.skipped, 'expired'); continue }

      let value = row.value
      const encrypted = row.encrypted_value ? Buffer.from(row.encrypted_value) : Buffer.alloc(0)
      if (encrypted.length > 0) {
        const outcome = await decryptor.decrypt(encrypted, row.host_key)
        if (!outcome.ok) { bump(result.skipped, outcome.reason); continue }
        value = outcome.value
      }

      result.cookies.push({
        host: row.host_key,
        name: row.name,
        value,
        path: row.path || '/',
        secure: Number(row.is_secure) === 1,
        httpOnly: Number(row.is_httponly) === 1,
        sameSite: CHROMIUM_SAMESITE[Number(row.samesite)] ?? 'unspecified',
        expirationDate,
      })
    }
  } finally {
    db.close()
    cleanup()
  }
  return result
}

interface FirefoxRow {
  host: string
  name: string
  value: string
  path: string
  expiry: number | bigint
  isSecure: number | bigint
  isHttpOnly: number | bigint
  sameSite: number | bigint
  originAttributes: string
  isPartitionedAttributeSet?: number | bigint
}

export function readFirefoxCookies(dbPath: string, options: { sites?: string[]; now?: number } = {}): ReadCookiesResult {
  const sites = options.sites ?? []
  const now = options.now ?? Date.now() / 1000
  const { db, cleanup } = openCopy(dbPath)
  const result: ReadCookiesResult = { cookies: [], skipped: {} }
  try {
    const columns = tableColumns(db, 'moz_cookies')
    const partitionColumn = columns.has('isPartitionedAttributeSet') ? ', isPartitionedAttributeSet' : ''
    const rows = db.prepare(
      `SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite, originAttributes${partitionColumn} FROM moz_cookies`,
    ).all() as unknown as FirefoxRow[]

    for (const row of rows) {
      if (!hostMatchesSites(row.host, sites)) { bump(result.skipped, 'filtered'); continue }
      // Container tabs, private browsing and partitioned (third-party) storage carry origin attributes
      if (row.originAttributes) {
        bump(result.skipped, row.originAttributes.includes('partitionKey') ? 'partitioned' : 'container')
        continue
      }
      if (row.isPartitionedAttributeSet !== undefined && Number(row.isPartitionedAttributeSet) === 1) {
        bump(result.skipped, 'partitioned')
        continue
      }
      // Firefox keeps session cookies only in memory; every stored cookie has an expiry
      const expirationDate = firefoxExpiryToUnixSeconds(row.expiry)
      if (expirationDate <= now) { bump(result.skipped, 'expired'); continue }

      result.cookies.push({
        host: row.host,
        name: row.name,
        value: row.value,
        path: row.path || '/',
        secure: Number(row.isSecure) === 1,
        httpOnly: Number(row.isHttpOnly) === 1,
        sameSite: FIREFOX_SAMESITE[Number(row.sameSite)] ?? 'unspecified',
        expirationDate,
      })
    }
  } finally {
    db.close()
    cleanup()
  }
  return result
}
