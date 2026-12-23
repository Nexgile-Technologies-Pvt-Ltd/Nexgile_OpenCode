/**
 * Where a notification leads for a guest (SGN-2.2): the document on their own page, with a comment's thread open;
 * for a change request they are to decide (SCP-3) and for questions they were asked (SCP-6), its page. The types a guest
 * gets all name a document (`guests` in platform-api's notification catalogue); anything else leads to the list of what
 * the organisation shared with them.
 */
import type { InboxItem } from '../notifications/inbox-store'
import { isProjectKey, projectPath } from '../specs/paths'
import type { GuestOrg } from './orgs'
import { guestChangePath, guestDocumentPath, guestHomePath, guestQuestionsPath, isGuestDocumentId } from './paths'

/** A comment thread's id, as `specs/notification-links.ts` checks it. */
const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/

function text(item: Pick<InboxItem, 'payload'>, field: string): string | null {
  const value = item.payload && typeof item.payload === 'object' ? (item.payload as Record<string, unknown>)[field] : undefined
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Where an item of an organisation leads its guest: with a role on the project it is about (SGN-10) to the same page as a
 * member (`pageOfMember`), else to their own pages.
 */
export function guestItemLink<T extends Pick<InboxItem, 'type' | 'payload'>>(item: T, guest: Pick<GuestOrg, 'slug' | 'projects'>, pageOfMember: (item: T, org: { slug: string }) => string | null): string | null {
  const key = item.type.startsWith('guest.') ? null : text(item, 'projectKey')
  return key !== null && guest.projects?.some(project => project.key === key) ? pageOfMember(item, guest) : guestNotificationLink(item, guest)
}

export function guestNotificationLink(item: Pick<InboxItem, 'type' | 'payload'>, org: { slug: string }): string {
  if (item.type.startsWith('specs.change_request.')) {
    const requestId = text(item, 'requestId')
    return requestId && isGuestDocumentId(requestId) ? guestChangePath(org.slug, requestId) : guestHomePath(org.slug)
  }
  // SGN-10: they have a role in the project, and its pages with it
  if (item.type === 'guest.project_added') {
    const key = text(item, 'projectKey')
    return key && isProjectKey(key) ? projectPath(org.slug, key) : guestHomePath(org.slug)
  }
  if (item.type.startsWith('specs.question_set.')) {
    const setId = text(item, 'setId')
    return setId && isGuestDocumentId(setId) ? guestQuestionsPath(org.slug, setId) : guestHomePath(org.slug)
  }
  const documentId = text(item, 'documentId')
  if (!documentId || !isGuestDocumentId(documentId)) return guestHomePath(org.slug)
  const thread = item.type.startsWith('specs.comment.') ? text(item, 'threadId') : null
  return guestDocumentPath(org.slug, documentId, thread && THREAD_ID.test(thread) ? thread : null)
}
