/**
 * PGE-4: the tree beside a document (`specs.contents.tree`), read as the contents are (`useChangingTree`), with its folders, places and
 * features changed from here. Somebody writing in a document changes its requirements all the time, so two reads are at least
 * `TREE_GAP_MS` apart.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SPEC_TREE_LIMITS, type MoveFeatureBody, type SpecTree, type TreeFeature } from '@nexgile/platform-client'
import { applyMove, type PlacedFeature } from '../features/tree-model'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { searchWords } from '@nexgile/spec-model/document-parts'
import { treeItems, type TreeHits, type TreeItem } from './spec-tree'
import { ReadOnce } from './read-once'
import { useChangingTree, type ChangingTree, type ContentsActions } from './useChangingTree'

/** Somebody else's change shows within this time and what the server needs to answer. */
export const TREE_GAP_MS = 2_000
/** After the last key of a search, before the texts are searched. */
const SEARCH_AFTER_MS = 250

export type SpecTreeState = { status: 'loading' } | { status: 'ready'; tree: SpecTree; items: TreeItem[]; error: unknown } | { status: 'error'; error: unknown }

/** The features with their level, as the moves of the Features page need them. */
export function placedFeatures(features: readonly TreeFeature[]): (TreeFeature & PlacedFeature)[] {
  const levels = new Map<string, number>()
  // a feature stands after the one it belongs to
  return features.map((feature) => {
    const level = (feature.parentId === null ? 0 : (levels.get(feature.parentId) ?? 0)) + 1
    levels.set(feature.id, level)
    return { ...feature, level }
  })
}

export interface SpecTreeActions extends ContentsActions {
  /** Throws what the server answered. */
  moveFeature(featureId: string, body: MoveFeatureBody): Promise<void>
}

/** The page of a document opens twice: with the frame while the document is read, and with the document. In a large project the tree takes longer than that. */
const opening = new ReadOnce<SpecTree>()

export function useSpecTree(client: SpecsClient, orgId: string, projectId: string): { state: SpecTreeState; reload(): Promise<void>; actions: SpecTreeActions } {
  const source = useMemo(() => {
    const read = () => client.call('specs.contents.tree', { params: { orgId, projectId } })
    return { read, readAtOpening: () => opening.read(client, projectId, read), forget: () => opening.forget(client, projectId), itemsOf: treeItems, gapMs: TREE_GAP_MS }
  }, [client, orgId, projectId])
  const { state: read, reload, actions: folders, change } = useChangingTree<SpecTree>(client, orgId, projectId, source)
  const state = useMemo(() => stateOf(read), [read])
  const moveFeature = useCallback<SpecTreeActions['moveFeature']>(
    async (featureId, body) => {
      await change({
        shown: (now) => ({ ...now, features: applyMove(placedFeatures(now.features), featureId, body).map(({ level: _, ...feature }) => feature) }),
        send: () => client.call('specs.features.move', { params: { orgId, documentId: featureId }, body }),
      })
    },
    [change, client, orgId],
  )
  const actions = useMemo(() => ({ ...folders, moveFeature }), [folders, moveFeature])
  return { state, reload, actions }
}

const stateOf = (read: ChangingTree<SpecTree>): SpecTreeState => (read.status === 'ready' ? { status: 'ready', tree: read.value, items: treeItems(read.value), error: read.error } : read)

/**
 * The parts whose text has the words of a search. The names are searched in the browser with each key; this asks the server, a moment
 * after the last one. `failed`: only the names were searched. `cut`: more
 * documents have the words than this many, which are all that the server names.
 */
export function useTreeSearch(client: SpecsClient, orgId: string, projectId: string, text: string, tree: SpecTree | null): { hits: TreeHits | null; isSearching: boolean; failed: boolean; cut: number | null } {
  const words = searchWords(text)
  const [answer, setAnswer] = useState<{ words: string; hits: TreeHits | null; cut: number | null }>({ words: '', hits: null, cut: null })
  const round = useRef(0)
  // `tree`: a text that changed is searched again
  useEffect(() => {
    const mine = ++round.current
    if (words === '' || tree === null) return
    const timer = setTimeout(async () => {
      let hits: TreeHits | null = null
      let cut: number | null = null
      try {
        const { documents, more } = await client.call('specs.contents.search', { params: { orgId, projectId }, query: { q: words.slice(0, SPEC_TREE_LIMITS.searchChars) } })
        hits = new Map(documents.map((d) => [d.id, new Set(d.parts)]))
        if (more > 0) cut = documents.length
      } catch {
        // the names are searched all the same
      }
      if (mine === round.current) setAnswer({ words, hits, cut })
    }, SEARCH_AFTER_MS)
    return () => clearTimeout(timer)
  }, [client, orgId, projectId, words, tree])
  // what was found for the words before narrows nothing: a longer word can only be found in fewer places
  const isMine = words !== '' && answer.words === words
  return { hits: isMine ? answer.hits : null, isSearching: words !== '' && !isMine, failed: isMine && answer.hits === null, cut: isMine ? answer.cut : null }
}
