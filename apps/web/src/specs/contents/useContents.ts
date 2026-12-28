/** DOC-7: a project's contents (`specs.contents.get`) for the Specs tab, the index and the pages of its parts (`useChangingTree`). */
import { useMemo } from 'react'
import type { SpecContents } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { itemsOf, type PartItem } from './model'
import { useChangingTree, type ContentsActions } from './useChangingTree'

export type { ContentsActions }
export type ContentsState = { status: 'loading' } | { status: 'ready'; contents: SpecContents; items: PartItem[]; error: unknown } | { status: 'error'; error: unknown }

export function useContents(client: SpecsClient, orgId: string, projectId: string): { state: ContentsState; reload(): Promise<void>; actions: ContentsActions } {
  const source = useMemo(() => ({ read: () => client.call('specs.contents.get', { params: { orgId, projectId } }), itemsOf, gapMs: 0 }), [client, orgId, projectId])
  const { state: read, reload, actions } = useChangingTree<SpecContents>(client, orgId, projectId, source)
  const state = useMemo((): ContentsState => (read.status === 'ready' ? { status: 'ready', contents: read.value, items: itemsOf(read.value), error: read.error } : read), [read])
  return { state, reload, actions }
}
