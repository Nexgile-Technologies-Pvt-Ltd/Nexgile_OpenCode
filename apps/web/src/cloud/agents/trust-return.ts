/**
 * Going back after the trust (HND-02). A workspace page opened with `?returnTo=` (`withReturnTo`: Run in cloud on an
 * item, Start building on a plan) sends the person back there once every repository is trusted.
 *
 * It does so once. The page stays mounted while another product is shown, and "Cowork" goes to the address the
 * workspace had last: with `returnTo` still in it, whoever opened the workspace afterwards was sent away again. So the
 * address alone says where to go back to, and it forgets that before the person leaves.
 */
import { useSyncExternalStore } from 'react'
import { returnToFromQuery } from '../../shell/return-to'
import { navigateShell, workspaceVisibility } from '../../shell/router'

/** Where the workspace page on screen sends the person back to, or null when they came to stay (or are elsewhere). */
export function trustReturn(): string | null {
  if (!workspaceVisibility.isActive()) return null
  const returnTo = returnToFromQuery()
  return returnTo === '/' ? null : returnTo
}

/** `trustReturn`, read again at every visit: the page outlives one, and the next may stay or go back to another place. */
export function useTrustReturn(): string | null {
  return useSyncExternalStore(workspaceVisibility.subscribe, trustReturn, () => null)
}

/** The person stays in the workspace from here on: neither a reload nor a later visit sends them back. */
export function forgetTrustReturn(): void {
  window.history.replaceState(window.history.state, '', window.location.pathname)
}

/** Sends the person back to `returnTo`. The workspace they leave opens as usual the next time, also with Back. */
export function goBackAfterTrust(returnTo: string): void {
  forgetTrustReturn()
  navigateShell(returnTo)
}
