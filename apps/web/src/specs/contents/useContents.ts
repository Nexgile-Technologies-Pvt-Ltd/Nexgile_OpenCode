/**
 * DOC-7: a project's contents (`specs.contents.get`) for the Specs tab, the index and the pages of its parts: read at once, again when
 * the project's event stream says that something changed, on focus and every minute. A move shows at once by the rules the server keeps
 * to and goes back when the server refuses it; moves made quickly one after another are sent in order. Every change answers with all
 * the folders and places, which then show.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AddSpecFolderBody, ArrangeContentsBody, ChangeSpecFolderBody, ContentsTree, MoveContentsBody, SpecContents } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { contentsProblem } from './problems'
import type { SpecsProblem } from '../specs-errors'
import { itemsOf, treeAfter, type PartItem } from './model'

export const CONTENTS_REFRESH_MS = 60_000

export type ContentsState = { status: 'loading' } | { status: 'ready'; contents: SpecContents; items: PartItem[]; error: unknown } | { status: 'error'; error: unknown }

export interface ContentsActions {
  /** Null when it was done, else why not. */
  move(body: MoveContentsBody): Promise<SpecsProblem | null>
  /** These throw what the server answered: the dialog that calls them shows it. */
  addFolder(body: AddSpecFolderBody): Promise<string>
  changeFolder(folderId: string, body: ChangeSpecFolderBody): Promise<void>
  deleteFolder(folderId: string): Promise<void>
  arrange(body: ArrangeContentsBody, idempotencyKey: string): Promise<{ foldersMade: number; specsMade: number }>
}

export function useContents(client: SpecsClient, orgId: string, projectId: string): { state: ContentsState; reload(): Promise<void>; actions: ContentsActions } {
  const [raw, setRaw] = useState<{ status: 'loading' } | { status: 'ready'; contents: SpecContents; error: unknown } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const latest = useRef(raw)
  latest.current = raw
  const round = useRef(0)
  const changing = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(async (quiet: boolean) => {
    const mine = ++round.current
    if (!quiet) setRaw({ status: 'loading' })
    try {
      const contents = await client.call('specs.contents.get', { params: { orgId, projectId } })
      // a change under way wins over a read that started before it
      if (mine === round.current && mounted.current && changing.current === 0) setRaw({ status: 'ready', contents, error: null })
    } catch (error) {
      if (mine !== round.current || !mounted.current) return
      setRaw((prev) => (quiet && prev.status === 'ready' ? { ...prev, error } : { status: 'error', error }))
    }
  }, [client, orgId, projectId])

  useEffect(() => {
    mounted.current = true
    void load(false)
    return () => {
      mounted.current = false
    }
  }, [load])
  const reload = useCallback(() => load(latest.current.status === 'ready'), [load])
  useProjectEvents(orgId, projectId, () => void reload())
  usePeriodicRefresh(() => void reload(), CONTENTS_REFRESH_MS)

  const showTree = useCallback((tree: ContentsTree) => {
    if (!mounted.current) return
    const now = latest.current
    if (now.status !== 'ready') return
    const next = { ...now, contents: { ...now.contents, tree: { folders: tree.folders, places: tree.places } } }
    latest.current = next
    setRaw(next)
  }, [])

  const queue = useRef<Promise<unknown>>(Promise.resolve())
  /** One change after another; the last answer shows, and what the server has is read once all are answered. */
  const send = useCallback(<T extends ContentsTree>(request: () => Promise<T>): Promise<T> => {
    changing.current++
    const sent = queue.current.then(async () => {
      try {
        const answer = await request()
        if (changing.current === 1) showTree(answer)
        return answer
      } finally {
        changing.current--
        if (changing.current === 0) void load(true)
      }
    })
    queue.current = sent.catch(() => undefined)
    return sent
  }, [load, showTree])

  const actions = useMemo((): ContentsActions => {
    const params = { orgId, projectId }
    return {
      async move(body) {
        const now = latest.current
        const before = now.status === 'ready' ? now.contents.tree : null
        const shown = now.status === 'ready' ? treeAfter(now.contents.tree, itemsOf(now.contents), body) : null
        if (shown) showTree(shown)
        try {
          await send(() => client.call('specs.contents.move', { params, body }))
          return null
        } catch (error) {
          if (before && changing.current === 0) showTree(before)
          return contentsProblem(error)
        }
      },
      async addFolder(body) {
        return (await send(() => client.call('specs.contents.addFolder', { params, body }))).folderId
      },
      async changeFolder(folderId, body) {
        await send(() => client.call('specs.contents.changeFolder', { params: { ...params, folderId }, body }))
      },
      async deleteFolder(folderId) {
        await send(() => client.call('specs.contents.deleteFolder', { params: { ...params, folderId } }))
      },
      async arrange(body, idempotencyKey) {
        const answer = await send(() => client.call('specs.contents.arrange', { params, body }, { idempotencyKey }))
        return { foldersMade: answer.foldersMade, specsMade: answer.specsMade.length }
      },
    }
  }, [client, orgId, projectId, send, showTree])

  const state = useMemo((): ContentsState => (raw.status === 'ready' ? { ...raw, items: itemsOf(raw.contents) } : raw), [raw])
  return { state, reload, actions }
}
