/**
 * The addresses of a guest's own pages (SGN-2, docs/specs/guests.md), outside `/o/…`: a guest is no member of the
 * organisation, so none of its pages is theirs. No React here: the notification links and the tests use them too.
 *
 *   /shared/<org>                  what the organisation shared with the guest, and what waits for them
 *   /shared/<org>/<documentId>     one document, with a comment thread open for `?thread=<id>`
 *   /shared/<org>/changes/<id>     a change request the guest is to decide (SCP-3)
 *   /guest-invite#token=…          an invitation's link; the token is in the fragment, which no server sees
 */
export const GUEST_INVITE_PATH = '/guest-invite'

const enc = encodeURIComponent

export function guestHomePath(orgSlug: string): string {
  return `/shared/${enc(orgSlug)}`
}

export function guestDocumentPath(orgSlug: string, documentId: string, threadId?: string | null): string {
  const base = `${guestHomePath(orgSlug)}/${enc(documentId)}`
  return threadId ? `${base}?thread=${enc(threadId)}` : base
}

export function guestChangePath(orgSlug: string, requestId: string): string {
  return `${guestHomePath(orgSlug)}/changes/${enc(requestId)}`
}

/** The organisation of a guest's page, by its address; null on every other page. */
export function guestSlugOfPath(path: string): string | null {
  const raw = /^\/shared\/([^/]+)(?:\/(?:changes\/)?[^/]+)?\/?$/.exec(path)?.[1]
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

/** The id of a document or a change request in an address (a UUID): anything else is no page. */
export function isGuestDocumentId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
