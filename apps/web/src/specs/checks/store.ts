/**
 * What the checks of each open document found (SPC-08 step 5), for the Checks tab and the line under the editor. The
 * runner (`runner.ts`) writes it; the views read it with `useSpecChecksView`. Kept by document id, outside React, so
 * the tab shows the same findings whether it was open during the run or not.
 */
import { useSyncExternalStore } from 'react'
import type { SpecCheckDocumentKind, SpecCheckFinding, SpecCheckLanguage } from '@nexgile/spec-model/checks'
import type { SpecTraceability } from '@nexgile/spec-model/traceability'
import type { ChecksFailureReason } from './worker-client'

/** A finding as the tab lists it: an id, the words shown and whether it has an underline. */
export interface ShownFinding extends SpecCheckFinding {
  id: string
  text: string
  underlined: boolean
  /** DSI-4: a pending suggestion already proposes another word here. */
  suggested?: boolean
  /** The words that it proposes, of a finding that has several to choose from (`readings`). */
  proposed?: string
}

/** What can be suggested in place of a finding's words: the agreed word, or each thing that they can mean. The readings of a source are not for the page: somebody says which is meant. */
export const choicesOf = ({ readings, replacement, sourceId }: Pick<SpecCheckFinding, 'readings' | 'replacement' | 'sourceId'>): readonly string[] =>
  readings && sourceId === undefined ? readings : replacement === undefined ? [] : [replacement]

export type ChecksStatus = 'idle' | 'running' | 'ready' | 'unavailable'

export interface ChecksView {
  status: ChecksStatus
  /** The open document's kind: its findings are drawn; the other documents' are listed. */
  kind: SpecCheckDocumentKind | null
  findings: readonly ShownFinding[]
  omitted: number
  failure: ChecksFailureReason | 'broken' | null
  /** The last run's time in ms. */
  durationMs: number | null
  /** The spec's criteria and the tasks that name them (step 7); null for a product or steering document. */
  traceability: SpecTraceability | null
  /** LNG-3: the language a requirements document or a bug report was read in; null for any other document. */
  language: Pick<SpecCheckLanguage, 'language' | 'unavailable'> | null
  /** The server's credential check (ART-23), which the browser cannot run. */
  server: { status: 'idle' | 'loading' | 'ready' | 'unavailable'; findings: readonly ShownFinding[] }
}

export const EMPTY_CHECKS_VIEW: ChecksView = Object.freeze({
  status: 'idle',
  kind: null,
  findings: [],
  omitted: 0,
  failure: null,
  durationMs: null,
  traceability: null,
  language: null,
  server: Object.freeze({ status: 'idle', findings: [] }),
}) as ChecksView

interface Entry {
  view: ChecksView
  actions: { retry(): void; reveal(id: string): void; replace(id: string, text?: string): Promise<void> } | null
}

const entries = new Map<string, Entry>()
const listeners = new Map<string, Set<() => void>>()

function emit(documentId: string): void {
  for (const listener of [...(listeners.get(documentId) ?? [])]) listener()
}

export const checksStore = {
  get(documentId: string): ChecksView {
    return entries.get(documentId)?.view ?? EMPTY_CHECKS_VIEW
  },
  update(documentId: string, change: Partial<ChecksView>): void {
    const entry = entries.get(documentId) ?? { view: EMPTY_CHECKS_VIEW, actions: null }
    entries.set(documentId, { ...entry, view: { ...entry.view, ...change } })
    emit(documentId)
  },
  /** The runner's Retry, "go to finding" and Replace; the function returned removes them and the document's findings. */
  attach(documentId: string, actions: Entry['actions']): () => void {
    const entry = entries.get(documentId) ?? { view: EMPTY_CHECKS_VIEW, actions: null }
    entries.set(documentId, { ...entry, actions })
    emit(documentId)
    return () => {
      if (entries.get(documentId)?.actions !== actions) return
      entries.delete(documentId)
      emit(documentId)
    }
  },
  retry(documentId: string): void {
    entries.get(documentId)?.actions?.retry()
  },
  reveal(documentId: string, id: string): void {
    entries.get(documentId)?.actions?.reveal(id)
  },
  /** Proposes the finding's `replacement`, or the one of its `readings` that somebody chose, as a suggestion (DSI-4); rejects when it could not be made. */
  replace(documentId: string, id: string, text?: string): Promise<void> {
    return entries.get(documentId)?.actions?.replace(id, text) ?? Promise.reject(new Error('the document is not checked'))
  },
  subscribe(documentId: string, listener: () => void): () => void {
    let set = listeners.get(documentId)
    if (!set) listeners.set(documentId, (set = new Set()))
    set.add(listener)
    return () => {
      set!.delete(listener)
      if (set!.size === 0) listeners.delete(documentId)
    }
  },
}

export function useSpecChecksView(documentId: string): ChecksView {
  return useSyncExternalStore(
    (listener) => checksStore.subscribe(documentId, listener),
    () => checksStore.get(documentId),
    () => checksStore.get(documentId),
  )
}
