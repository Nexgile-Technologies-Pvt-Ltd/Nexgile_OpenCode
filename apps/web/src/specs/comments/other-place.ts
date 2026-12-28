/** RVW-2: the other place of a finding in words, and where it opens. */
import type { CommentPlace } from '@nexgile/platform-client'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { documentPath } from '../agent/chat/answer-changes'
import { knowledgeFileHref } from '../paths'

export type ReadablePlace = Extract<CommentPlace, { readable: true }>

/** `1.2`, `REQ-CHK-003`, or the words of a heading. */
export const anchorWords = (id: string, text = ''): string => (id.startsWith('#') ? text || id.slice(1).replaceAll('-', ' ') : writtenAnchorId(id).id)

/** The page of the document or the file, from the page the person is on; null for lines of code, and where no page shows it. */
export function otherHref(place: ReadablePlace, pathname: string): string | null {
  if (place.fileId) return knowledgeFileHref(pathname, place.fileId)
  const org = /^\/o\/([^/]+)\//.exec(pathname)?.[1]
  const { document } = place
  if (!document || !org) return null
  return documentPath({ documentId: document.id, specSlug: document.specSlug, kind: document.kind as Parameters<typeof documentPath>[0]['kind'], name: document.docName ?? '' }, { orgSlug: decodeURIComponent(org), projectKey: document.projectKey })
}
