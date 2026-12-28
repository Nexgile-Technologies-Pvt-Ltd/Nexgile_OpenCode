/** RVW-2: the open findings of the document on the page, as the text, the bar above it and the list show them alike. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Transaction } from '@tiptap/pm/state'
import type { SpecCommentThread } from '@nexgile/platform-client'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { platform } from '../../shell/platform'
import { editMapping, waitAfter } from '../editor/edit-mapping'
import type { SpecDocumentContext } from '../editor/registries'
import { anchorAt, followPlaces, type PlacedAnchor } from '../sources/source-marks'
import { FOLLOW_DEBOUNCE_MS, placesIn } from '../sources/useRequirementSources'
import { startsOf } from './CommentHighlights'
import { viewFor, type FindingsView } from './findings-view'
import { allOf, countKinds, type KindCounts } from './kinds'
import { commentStoreFor, type CommentStore } from './store'

export interface Findings {
  threads: readonly SpecCommentThread[]
  counts: KindCounts
  all: number
  view: FindingsView
  /** Where each placed thread starts in the text. */
  positions: ReadonlyMap<string, number>
}

/** What `store` has now; the component is drawn again when it changes. */
export function useFindings(store: CommentStore): Findings {
  useSyncExternalStore(store.subscribe, store.version, store.version)
  const threads = store.list()
  const placed = store.placed()
  const counts = useMemo(() => countKinds(threads), [threads])
  const positions = useMemo(() => startsOf(placed), [placed])
  return { threads, counts, all: allOf(counts), view: viewFor(store.view(), counts), positions }
}

export const useDocumentComments = (ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId'>): CommentStore => useMemo(() => commentStoreFor(platform, ctx.orgId, ctx.documentId), [ctx.orgId, ctx.documentId])

/**
 * The criterion, requirement or heading that a position of the text belongs to: read again shortly after the text changed, and until then
 * each moves with its line, as the comments do. `isWanted`: nothing is read for a list that is empty.
 */
export function usePlaceAt({ editor, kind }: Pick<SpecDocumentContext, 'editor' | 'kind'>, isWanted: boolean): (position: number | undefined) => SourceAnchor | null {
  const [anchors, setAnchors] = useState<readonly PlacedAnchor[]>([])
  useEffect(() => {
    if (!editor || !isWanted) return
    let timer: ReturnType<typeof setTimeout>
    const readIn = (ms: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!editor.isDestroyed) setAnchors(placesIn(editor, kind))
      }, ms)
    }
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return
      setAnchors((before) => followPlaces(before, editMapping(transaction)))
      readIn(waitAfter({ transaction }, FOLLOW_DEBOUNCE_MS))
    }
    readIn(0)
    editor.on('transaction', onTransaction)
    return () => {
      clearTimeout(timer)
      editor.off('transaction', onTransaction)
    }
  }, [editor, isWanted, kind])
  return (position) => (position === undefined ? null : anchorAt(anchors, position))
}
