/** RVW-2: the other place of a finding in words, and where it opens. */
import type { CommentPlace } from '@nexgile/platform-client'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { documentPath } from '../agent/chat/answer-changes'
import { knowledgeFileHref } from '../paths'

export type ReadablePlace = Extract<CommentPlace, { readable: true }>

/** `1.2`, `REQ-CHK-003`, or the words of a heading. */
export const anchorWords = (id: string, text = ''): string => (id.startsWith('#') ? text || id.slice(1).replaceAll('-', ' ') : writtenAnchorId(id).id)

/** What the place is called: a comment of a copied ticket by its number too. */
export const placeWords = ({ name, code, ticket }: ReadablePlace, t: (key: string, values?: Record<string, unknown>) => string): string =>
  code ? code.path : ticket?.comment ? t('specs.comments.flags.ticketComment', { name, n: ticket.comment }) : name

/** `src/basket.ts, line 14`. */
export const codeWords = (code: NonNullable<ReadablePlace['code']>, t: (key: string, values?: Record<string, unknown>) => string): string =>
  t(code.endLine > code.line ? 'specs.comments.kinds.codeLines' : 'specs.comments.kinds.codeLine', { path: code.repository ? `${code.repository}: ${code.path}` : code.path, line: code.line, end: code.endLine })

/** The page of the document, or the file at the words that the comment `threadId` quotes, from the page the person is on; null for lines of code, and where no page shows it. */
export function otherHref(place: ReadablePlace, pathname: string, threadId?: string): string | null {
  if (place.fileId) return knowledgeFileHref(pathname, place.fileId, threadId && place.quote ? { passage: threadId } : {})
  const org = /^\/o\/([^/]+)\//.exec(pathname)?.[1]
  const { document } = place
  if (!document || !org) return null
  return documentPath({ documentId: document.id, specSlug: document.specSlug, kind: document.kind as Parameters<typeof documentPath>[0]['kind'], name: document.docName ?? '' }, { orgSlug: decodeURIComponent(org), projectKey: document.projectKey })
}
