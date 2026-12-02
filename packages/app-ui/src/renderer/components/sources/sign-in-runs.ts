/**
 * The source sign-ins this tab is running (WEB-16), by source or by in-chat request, kept outside the components: a
 * screen mounted again while the provider's page is open (a narrower window switches the layout, or the person goes to
 * another page and back) still shows the wait, its "Continue sign-in" link and how it ended. A newer attempt for the
 * same key replaces an older one, whose late answers are then ignored.
 */
import { useSyncExternalStore } from 'react'

export type SignInRun =
  | { kind: 'running'; link: string | null }
  | { kind: 'failed'; error: string }

const runs = new Map<string, { attempt: number; run: SignInRun }>()
const listeners = new Set<() => void>()
let lastAttempt = 0

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Starts an attempt for `key` (running, no link yet); resolves to its number, which later updates name. */
export function startSignInRun(key: string): number {
  const attempt = ++lastAttempt
  runs.set(key, { attempt, run: { kind: 'running', link: null } })
  emit()
  return attempt
}

/** The attempt's new state, or null when it ended well; ignored once a newer attempt for `key` started. */
export function updateSignInRun(key: string, attempt: number, run: SignInRun | null): void {
  if (runs.get(key)?.attempt !== attempt) return
  if (run) runs.set(key, { attempt, run })
  else runs.delete(key)
  emit()
}

/** The state of the latest attempt for `key`, or null when none runs or the last one ended well. */
export function signInRun(key: string | null | undefined): SignInRun | null {
  return key ? runs.get(key)?.run ?? null : null
}

/** `signInRun(key)` for a component, which renders again when it changes. */
export function useSignInRun(key: string | null | undefined): SignInRun | null {
  return useSyncExternalStore(subscribe, () => signInRun(key), () => null)
}

/** The keys: a source of a workspace (its page), or an in-chat sign-in request (its card). */
export const sourceSignInKey = (workspaceId: string, slug: string): string => `source:${workspaceId}/${slug}`
export const authRequestSignInKey = (authRequestId: string): string => `request:${authRequestId}`
