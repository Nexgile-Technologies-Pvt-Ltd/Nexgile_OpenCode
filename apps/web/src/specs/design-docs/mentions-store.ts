/**
 * The mentions of the open documents (DOC-4): one read of `specs.designDocs.mentions` per document, read again when
 * the project's event stream says something changed (a document's new revision: the service rebuilds its mentions
 * with its links just after; a work item's or theme's change: the titles and statuses the chips show), and once more
 * `LINKS_REBUILD_MS` later. What `@` just wrote is shown at once (`rememberMention`) until the next read has it.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { DocumentMention } from '@nexgile/platform-client'
import { oneReading, type OneReading } from '../../shell/one-reading'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { LINKS_REBUILD_MS, useProjectEventsOf } from './links-store'

const EMPTY: readonly DocumentMention[] = Object.freeze([])

const views = new Map<string, readonly DocumentMention[]>()
/** What `@` wrote and the service has not read yet, per document. */
const pending = new Map<string, DocumentMention[]>()
const listeners = new Set<() => void>()
const readings = new Map<string, OneReading<void>>()

function emit(): void {
  for (const l of [...listeners]) l()
}

function merged(documentId: string, read: readonly DocumentMention[]): readonly DocumentMention[] {
  const extra = (pending.get(documentId) ?? []).filter(p => !read.some(r => r.href === p.href))
  if (extra.length === 0) pending.delete(documentId)
  else pending.set(documentId, extra)
  return extra.length ? [...read, ...extra] : read
}

/**
 * Reads a document's mentions again (one read at a time per document); a failed read keeps what was shown. `isChanged`: something changed a
 * moment ago, which a read that is on its way can be from before.
 */
export function loadMentions(client: Pick<SpecsClient, 'call'>, orgId: string, documentId: string, isChanged = false): Promise<void> {
  const reading = readings.get(documentId) ?? oneReading(async () => {
    try {
      const list = await client.call('specs.designDocs.mentions', { params: { orgId, documentId } })
      views.set(documentId, merged(documentId, list.items))
      emit()
    } catch {
      // the chips keep what they showed; the next event reads again
    }
  })
  readings.set(documentId, reading)
  return isChanged ? reading.anew() : reading.share()
}

/** Shows a chip for what `@` just wrote, before the service has read the document. */
export function rememberMention(documentId: string, mention: DocumentMention): void {
  pending.set(documentId, [...(pending.get(documentId) ?? []).filter(p => p.href !== mention.href), mention])
  const shown = views.get(documentId) ?? EMPTY
  views.set(documentId, [...shown.filter(m => m.href !== mention.href), mention])
  emit()
}

export function mentionsOf(documentId: string): readonly DocumentMention[] {
  return views.get(documentId) ?? EMPTY
}

export function subscribeMentions(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tests: forget every document. */
export function resetMentions(): void {
  views.clear()
  pending.clear()
  readings.clear()
}

/** The document's mentions, read when it opens and after the project's events. */
export function useDocumentMentions(orgId: string, projectId: string, documentId: string, client: Pick<SpecsClient, 'call'> = platform): readonly DocumentMention[] {
  useEffect(() => {
    void loadMentions(client, orgId, documentId)
  }, [client, documentId, orgId])
  useProjectEventsOf(
    orgId,
    projectId,
    () => true,
    () => {
      void loadMentions(client, orgId, documentId, true)
      setTimeout(() => void loadMentions(client, orgId, documentId, true), LINKS_REBUILD_MS)
    },
  )
  return useSyncExternalStore(subscribeMentions, () => mentionsOf(documentId), () => EMPTY)
}
