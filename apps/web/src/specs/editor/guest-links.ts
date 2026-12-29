/**
 * Links in a document or a comment as a guest reads them (SGN-2.2, docs/specs/guests.md). Members link to pages of
 * their organisation and to other files of the spec, and all of those answer a guest with "nothing is here". So for a
 * guest a link into this site is drawn as text, as an unsafe one is: only a place in the same document, an attachment
 * of their organisation and the guest pages themselves stay links. Other sites are not ours to judge.
 *
 * A link to another document that is shared with them too leads to that one's page for guests: the server says which ones those are
 * (`GuestDocumentDetail.links`), so nothing here tells of a document that they may not open.
 */
import type { AnyExtension } from '@tiptap/core'
import { isSafeHref } from '@nexgile/spec-editor/links'
import { guestSlugOfPath } from '../../guest/paths'

/** Whether a guest of the organisation `orgId` can follow `href` from a page of `origin`. */
export function guestMayFollow(href: string, orgId: string, origin: string): boolean {
  const written = href.trim()
  if (written === '' || !isSafeHref(written)) return false
  if (written.startsWith('#')) return true
  // a relative reference names another file of the spec or a page beside this one
  if (!/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(written)) return false
  let url: URL
  try {
    url = new URL(written, origin)
  } catch {
    return false
  }
  if (url.origin !== origin) return true
  return url.pathname.startsWith(`/api/v1/orgs/${orgId}/attachments/`) || guestSlugOfPath(url.pathname) !== null
}

export interface GuestLinks {
  /** The organisation whose guest reads it. */
  orgId: string
  /** The guest's page of the document that a link of this text leads to; null for every other link. */
  pathOf?: ((href: string) => string | null) | undefined
}

/** `extension` (the link mark) drawing what a guest cannot follow as text; the document keeps the link. */
export function linkForGuests(extension: AnyExtension, { orgId, pathOf }: GuestLinks, origin: string = window.location.origin): AnyExtension {
  return (extension as unknown as { extend: (config: object) => AnyExtension }).extend({
    renderHTML(this: { parent?: (props: { HTMLAttributes: Record<string, unknown> }) => unknown }, props: { HTMLAttributes: Record<string, unknown> }) {
      const href = typeof props.HTMLAttributes.href === 'string' ? props.HTMLAttributes.href : ''
      const own = pathOf?.(href.trim())
      if (own) return ['a', { href: own, 'data-guest-own-link': '' }, 0]
      if (!guestMayFollow(href, orgId, origin)) return ['span', { 'data-guest-plain-link': '' }, 0]
      return this.parent?.(props)
    },
  })
}
