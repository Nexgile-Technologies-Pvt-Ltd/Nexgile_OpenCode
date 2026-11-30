/**
 * Signed-in people for a run against staging (SPC-18 step 4, OPS-03): there is no development
 * sign-in there, so OPS-03's `scripts/deploy/staging-sign-in.ts` writes one Playwright storage
 * state per person into `E2E_STORAGE_STATE_DIR`, named after the part of the email before `@`
 * (`owner@acme.test` → `owner.json`). `signInAs` adds that file's cookies to the page's context.
 *
 * A plain module (no Playwright runner), so `bun test` checks it.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** A cookie as Playwright's storage state holds it (`BrowserContext.addCookies` takes the same fields). */
export interface StoredCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: number
  httpOnly: boolean
  secure: boolean
  sameSite: 'Strict' | 'Lax' | 'None'
}

const LOCAL_PART = /^[A-Za-z0-9._+-]{1,64}$/

/** `<dir>/<part of the email before @>.json`; an email that could leave the folder is refused. */
export function stagingStatePath(dir: string, email: string): string {
  const at = email.indexOf('@')
  const local = at > 0 ? email.slice(0, at) : ''
  if (!LOCAL_PART.test(local) || local === '.' || local === '..') throw new Error(`"${email.slice(0, 80)}" is not an email address whose name can be a file name`)
  return join(dir, `${local}.json`)
}

/** The cookies of a person's storage state; a missing or malformed file throws naming its path. */
export function readStagingCookies(dir: string, email: string): StoredCookie[] {
  const file = stagingStatePath(dir, email)
  if (!existsSync(file)) throw new Error(`No storage state for ${email} in E2E_STORAGE_STATE_DIR: ${file} does not exist (OPS-03's scripts/deploy/staging-sign-in.ts writes it)`)
  let state: unknown
  try {
    state = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${file} is not JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  const cookies = (state as { cookies?: unknown } | null)?.cookies
  if (!Array.isArray(cookies)) throw new Error(`${file} is not a Playwright storage state: it has no "cookies" list`)
  const good = cookies.filter((c): c is StoredCookie => !!c && typeof c === 'object' && typeof (c as StoredCookie).name === 'string' && typeof (c as StoredCookie).value === 'string' && typeof (c as StoredCookie).domain === 'string')
  if (good.length === 0) throw new Error(`${file} holds no cookies: sign ${email} in again with OPS-03's staging-sign-in.ts`)
  return good
}
