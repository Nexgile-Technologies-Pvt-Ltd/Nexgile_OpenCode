/**
 * Types for importing cookies into the built-in browser (issue #74).
 * No imports here: the main process, the renderer and the end-to-end tests all use this file.
 */

/** Browsers cookies can be imported from (issue #74) */
export type CookieImportBrowser = 'chrome' | 'edge' | 'firefox'

/** One browser profile with a cookie store */
export interface CookieImportSource {
  /** Stable id: "<browser>:<profile folder>" */
  id: string
  browser: CookieImportBrowser
  /** "Google Chrome", "Microsoft Edge", "Mozilla Firefox" */
  browserName: string
  /** The profile's name as the browser shows it ("Default", "Work", …) */
  profileName: string
  profilePath: string
}

export interface CookieImportRequest {
  sourceId: string
  /** Only cookies for these sites (and their subdomains); empty or absent imports every site */
  sites?: string[]
}

export interface CookieImportResult {
  imported: number
  /** Cookies the built-in browser refused */
  failed: number
  /** Cookies left out, by reason (expired, filtered by site, encrypted with a key we cannot use, …) */
  skipped: Partial<Record<'expired' | 'app-bound' | 'no-key' | 'bad-data' | 'partitioned' | 'container' | 'filtered', number>>
  /** How many different sites the imported cookies belong to */
  sites: number
  /**
   * not-found: the profile is gone; locked: the browser holds the database (close it and retry);
   * read-failed: the database could not be read; no-key: the decryption key was not available
   * (Keychain access denied); app-bound: Chrome's app-bound encryption (Windows, Chrome 127+)
   */
  error?: 'not-found' | 'locked' | 'read-failed' | 'no-key' | 'app-bound'
  errorDetail?: string
}
