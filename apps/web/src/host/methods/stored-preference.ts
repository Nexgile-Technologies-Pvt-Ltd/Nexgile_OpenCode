/**
 * The web host's preferences kept in this browser (`localStorage`): only non-secret choices
 * (notifications, crash reports, the colour theme), each under a versioned `nexgile.web.*` key.
 * Storage that throws or is missing (a private window, blocked site data) reads as unset and
 * writes nothing: the page works with the defaults.
 */
import type { WebPage } from './types'

export function readStored(page: Pick<WebPage, 'storage'>, key: string): unknown {
  try {
    const raw = page.storage()?.getItem(key)
    return raw == null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** Writes the value; false when the browser refused it. */
export function writeStored(page: Pick<WebPage, 'storage'>, key: string, value: unknown): boolean {
  try {
    const storage = page.storage()
    if (!storage) return false
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
