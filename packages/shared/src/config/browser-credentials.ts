/**
 * Settings → Browser → Test accounts and Saved sign-ins (BRW-01, issue #127): the values the
 * browser keeps in the OS keychain credential store, never in a project file.
 *
 * - A test account's `secret:<key>` ref is filled from the `browser_secret::<key>` credential.
 * - A saved sign-in is one environment's cookies and site storage (`browser_signin`), kept for 30
 *   days and handed only to a new browser session. Nothing is ever kept for production.
 */

import { createHash } from 'node:crypto'
import { getCredentialManager } from '../credentials/index.ts'
import { normalizeFolderPath } from './trusted-folders.ts'
import type { BrowserEnvironmentKind } from './browser-project-file.ts'

/** How long a saved sign-in is kept. */
export const BROWSER_SIGN_IN_TTL_MS = 30 * 24 * 60 * 60 * 1000

export interface BrowserSavedSignIn {
  folder: string
  environment: string
  kind: BrowserEnvironmentKind
  /** The agent's browser session the sign-in is for (`main` unless the agent named another). */
  session: string
  savedAt: number
  expiresAt: number
  cookies: number
  sites: string[]
}

interface StoredSignIn extends BrowserSavedSignIn {
  /** Electron cookies and localStorage, as the browser exported them. */
  state: unknown
}

function folderKey(folder: string): string {
  return createHash('sha256').update(normalizeFolderPath(folder)).digest('hex').slice(0, 16)
}

function signInName(folder: string, environment: string, session: string): string {
  return `${folderKey(folder)}|${environment}|${session}`
}

/** Which of these `secret:` keys have a value saved. */
export async function savedBrowserSecretKeys(keys: string[]): Promise<string[]> {
  const manager = getCredentialManager()
  const saved: string[] = []
  for (const key of keys) {
    if (await manager.get({ type: 'browser_secret', name: key })) saved.push(key)
  }
  return saved
}

export async function setBrowserSecret(key: string, value: string): Promise<void> {
  if (!key || !/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(key)) throw new Error(`Not a secret key: ${key}`)
  if (!value) throw new Error('Enter a value')
  await getCredentialManager().set({ type: 'browser_secret', name: key }, { value })
}

export async function deleteBrowserSecret(key: string): Promise<void> {
  await getCredentialManager().delete({ type: 'browser_secret', name: key })
}

/** The value of a `secret:<key>` ref, for the browser only (never the agent). */
export async function getBrowserSecret(key: string): Promise<string | null> {
  return (await getCredentialManager().get({ type: 'browser_secret', name: key }))?.value ?? null
}

/** Keep a sign-in. Refused for production. */
export async function saveBrowserSignIn(input: Omit<BrowserSavedSignIn, 'savedAt' | 'expiresAt' | 'folder'> & { folder: string; state: unknown }, now = Date.now()): Promise<BrowserSavedSignIn> {
  if (input.kind === 'production') throw new Error('Nothing is ever kept for production.')
  const record: StoredSignIn = { ...input, folder: normalizeFolderPath(input.folder), savedAt: now, expiresAt: now + BROWSER_SIGN_IN_TTL_MS }
  await getCredentialManager().set(
    { type: 'browser_signin', name: signInName(input.folder, input.environment, input.session) },
    { value: JSON.stringify(record), expiresAt: record.expiresAt },
  )
  const { state: _state, ...summary } = record
  return summary
}

async function readSignIn(name: string): Promise<StoredSignIn | null> {
  const stored = await getCredentialManager().get({ type: 'browser_signin', name })
  if (!stored) return null
  try {
    return JSON.parse(stored.value) as StoredSignIn
  } catch {
    return null
  }
}

/** The folder's saved sign-ins, newest first. Expired ones are removed as they are found. */
export async function listBrowserSignIns(folder: string, now = Date.now()): Promise<BrowserSavedSignIn[]> {
  const manager = getCredentialManager()
  const prefix = `${folderKey(folder)}|`
  const ids = await manager.list({ type: 'browser_signin' })
  const out: BrowserSavedSignIn[] = []
  for (const id of ids) {
    if (!id.name?.startsWith(prefix)) continue
    const record = await readSignIn(id.name)
    if (!record) continue
    if (record.expiresAt <= now) {
      await manager.delete({ type: 'browser_signin', name: id.name })
      continue
    }
    const { state: _state, ...summary } = record
    out.push(summary)
  }
  return out.sort((a, b) => b.savedAt - a.savedAt)
}

/** The saved state of one sign-in, for a new browser session. */
export async function getBrowserSignInState(folder: string, environment: string, session: string, now = Date.now()): Promise<unknown | null> {
  const record = await readSignIn(signInName(folder, environment, session))
  if (!record || record.expiresAt <= now) return null
  return record.state
}

export async function forgetBrowserSignIn(folder: string, environment: string, session: string): Promise<void> {
  await getCredentialManager().delete({ type: 'browser_signin', name: signInName(folder, environment, session) })
}

export async function forgetAllBrowserSignIns(folder: string): Promise<void> {
  for (const signIn of await listBrowserSignIns(folder)) {
    await forgetBrowserSignIn(folder, signIn.environment, signIn.session)
  }
}
