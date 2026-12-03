/**
 * OPS-10 step 9: whether the beta allow-list is on for the signed-in person, from `cloud.beta_allowlist` in OPS-16's
 * `GET /api/v1/me/flags` (evaluated without an organisation, so the same in every organisation). While it is on, the
 * shell's header shows the "Beta" badge (BetaBadge.tsx) and the Help menu has "Send feedback" (help-links.ts).
 *
 * Only an answer that says on counts: signed out, before the first answer, after a failed load and without the key
 * there is no badge, so a person outside the beta never sees one. The answer is read again every 60 s (flags.ts), so
 * the badge goes within a minute of the beta's end.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { FlagKey } from '@nexgile/platform-client'
import { flagsStore, type FlagsStore } from './flags'
import { useKnownSession } from './session'

export const BETA_FLAG: FlagKey = 'cloud.beta_allowlist'

/** The beta allow-list is on for a signed-in person, as the platform last answered. */
export function betaShown(signedIn: boolean, store: Pick<FlagsStore, 'isSetOn'>): boolean {
  return signedIn && store.isSetOn('me', BETA_FLAG)
}

/** Whether the beta is on for the person; reads the flags (without an organisation) only while someone is signed in. */
export function useBetaAllowlist(store: FlagsStore = flagsStore): boolean {
  const signedIn = useKnownSession().state === 'signed-in'
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => (signedIn ? store.watch('me') : undefined), [store, signedIn])
  return betaShown(signedIn, store)
}
