/**
 * CTL-9 (docs/cloud/customer-keys.md): the organisations whose data nobody can read for now, because their own key was taken away or does not answer. A 403
 * `own_key_refused` of any request of such a page comes here (`session.ts`), and the page that says so takes its place (`KeyGate.tsx`), as with the addresses
 * of CTL-4.
 */
import type { OwnKeyRefusedDetails } from '@nexgile/platform-client'
import { pageOfRefusal, PageRefusals, slugOfPage } from './address-refusals'

export type KeyRefusal = OwnKeyRefusedDetails

/** What the platform said, whatever it left out. */
export function keyRefusalOf(details: unknown): KeyRefusal {
  const said = (details && typeof details === 'object' ? details : {}) as Record<string, unknown>
  return {
    organisation: typeof said.organisation === 'string' ? said.organisation : '',
    reason: said.reason === 'no_answer' ? 'no_answer' : 'refused',
    since: typeof said.since === 'string' ? said.since : '',
    maySee: said.maySee === true,
  }
}

/** The one of this tab. */
export const keyRefusals = new PageRefusals<KeyRefusal>()

/** Whether the page that is open says already that nobody can read the organisation's data. */
export const isPageLocked = (path: string = typeof window === 'undefined' ? '' : window.location.pathname): boolean => keyRefusals.of(slugOfPage(path)) !== null

export function noteKeyRefusal(details: unknown, url: string, memberships: readonly { orgId: string; slug: string }[], path: string, refusals = keyRefusals): void {
  const slug = pageOfRefusal(url, memberships, path)
  if (slug !== null) refusals.note(slug, keyRefusalOf(details))
}
