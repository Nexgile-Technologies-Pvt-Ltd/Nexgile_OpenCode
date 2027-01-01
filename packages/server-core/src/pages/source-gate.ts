/**
 * Shared usability gate for page action executors (mcp + api).
 *
 * Pages need a STABLE, machine-matchable error when a granted source has
 * lost authentication, so page JS can disable its buttons and point the
 * user at the host's reconnect banner instead of showing an opaque failure.
 * The prefix below is a documented part of the page authoring contract
 * (resources/docs/pages.md) — change it only with a migration note.
 */

import { isSourceUsable, type LoadedSource } from '@nexgile/shared/sources'
import { ownSignInWords, personsTurn, type OwnSignInRule, type SourceTurn } from '@nexgile/shared/sources/own-sign-ins'

export const PAGE_SOURCE_AUTH_REQUIRED_PREFIX = 'source-auth-required'

/**
 * Throws when the source cannot serve page actions right now. Auth problems
 * get the stable `source-auth-required` prefix; a deliberately disabled
 * source stays a plain (non-retryable) error.
 */
export function assertPageSourceUsable(source: LoadedSource): void {
  if (isSourceUsable(source)) return
  if (source.config.enabled === false) {
    throw new Error(`Source "${source.config.slug}" is disabled`)
  }
  throw new Error(
    `${PAGE_SOURCE_AUTH_REQUIRED_PREFIX}: reconnect "${source.config.slug}" in the app`,
  )
}

/** What a page hears when whoever pressed its button has to sign in to this source themselves (CTL-7). */
export const pageSignInNeeded = (rule: OwnSignInRule): string => `${PAGE_SOURCE_AUTH_REQUIRED_PREFIX}: ${ownSignInWords.page(rule)}`

/** Whoever pressed the button (`by`) asks a source that people sign in to themselves, with their own account. */
export const pageTurn = (by: string | undefined): SourceTurn => ({ ...personsTurn(by), signInNeeded: ({ rule }) => pageSignInNeeded(rule) })
