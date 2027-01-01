/**
 * DOC-7, PGE-4: what a page shows of a project's specification in its folders, and how it changes: read at once, again when the
 * project's event stream says that something changed, on focus and every minute. A move shows at once by the rules the server keeps to
 * and goes back when the server refuses it; moves made quickly one after another are sent in order. Every change of the folders answers
 * with all the folders and places, which then show.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AddSpecFolderBody, ArrangeContentsBody, ChangeSpecFolderBody, ContentsTree, MoveContentsBody } from '@nexgile/platform-client'
import type { ContentsItem } from '@nexgile/spec-model/spec-contents'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { codeOf } from '../../shell/errors'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { CallsApart } from './calls-apart'
import { treeAfter } from './model'
import { contentsProblem } from './problems'

export const CONTENTS_REFRESH_MS = 60_000

/** `error`: a later read failed, and what was read before still shows. */
export type ChangingTree<T> = { status: 'loading' } | { status: 'ready'; value: T; error: unknown } | { status: 'error'; error: unknown }

export interface ContentsActions {
  /** Null when it was done, else why not. */
  move(body: MoveContentsBody): Promise<SpecsProblem | null>
  /** These throw what the server answered: the dialog that calls them shows it. */
  addFolder(body: AddSpecFolderBody): Promise<string>
  changeFolder(folderId: string, body: ChangeSpecFolderBody): Promise<void>
  deleteFolder(folderId: string): Promise<void>
  arrange(body: ArrangeContentsBody, idempotencyKey: string): Promise<{ foldersMade: number; specsMade: number }>
}

export interface TreeSource<T> {
  read(): Promise<T>
  /** What a page reads as it opens, where that may be an answer that is under way already. */
  readAtOpening?(): Promise<T>
  /** Something changed: what is under way for a page that opens is old. */
  forget?(): void
  itemsOf(value: T): readonly ContentsItem[]
  /** Milliseconds between two reads that nobody pressed for. */
  gapMs: number
}

/** A change that shows before it is answered, and goes back when it is refused. */
export type ChangeInOrder<T> = <A>(change: { shown(now: T): T | null; send(): Promise<A>; answered?(now: T, answer: A): T }) => Promise<A>

/** `source` stays the same from drawing to drawing (`useMemo`). */
export function useChangingTree<T extends { tree: ContentsTree }>(client: SpecsClient, orgId: string, projectId: string, source: TreeSource<T>): { state: ChangingTree<T>; reload(): Promise<void>; actions: ContentsActions; change: ChangeInOrder<T> } {
  const [state, setState] = useState<ChangingTree<T>>({ status: 'loading' })
  const latest = useRef(state)
  latest.current = state
  const round = useRef(0)
  const changing = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(async (quiet: boolean, read = source.read) => {
    const mine = ++round.current
    if (!quiet) setState({ status: 'loading' })
    try {
      const value = await read()
      // a change under way wins over a read that started before it
      if (mine === round.current && mounted.current && changing.current === 0) setState({ status: 'ready', value, error: null })
    } catch (error) {
      if (mine !== round.current || !mounted.current) return
      setState((prev) => (quiet && prev.status === 'ready' ? { ...prev, error } : { status: 'error', error }))
    }
  }, [source])

  const reload = useCallback(() => load(latest.current.status === 'ready'), [load])
  const again = useRef<CallsApart | null>(null)
  useEffect(() => {
    mounted.current = true
    const calls = new CallsApart(reload, source.gapMs)
    again.current = calls
    void load(false, source.readAtOpening)
    return () => {
      mounted.current = false
      calls.stop()
    }
  }, [load, reload, source])
  useProjectEvents(orgId, projectId, () => {
    source.forget?.()
    again.current?.ask()
  })
  usePeriodicRefresh(() => again.current?.ask(), CONTENTS_REFRESH_MS)

  const show = useCallback((next: (now: T) => T | null) => {
    if (!mounted.current || latest.current.status !== 'ready') return
    const value = next(latest.current.value)
    if (value === null) return
    latest.current = { ...latest.current, value }
    setState(latest.current)
  }, [])

  const queue = useRef<Promise<unknown>>(Promise.resolve())
  /** One change after another; the last answer shows, and what the server has is read once all are answered. */
  const change = useCallback<ChangeInOrder<T>>(async ({ shown, send, answered }) => {
    const before = latest.current.status === 'ready' ? latest.current.value : null
    show(shown)
    source.forget?.()
    changing.current++
    const sent = queue.current.then(async () => {
      try {
        const answer = await send()
        if (changing.current === 1 && answered) show((now) => answered(now, answer))
        return answer
      } catch (error) {
        if (changing.current === 1 && before) show(() => before)
        throw error
      } finally {
        changing.current--
        source.forget?.()
        if (changing.current === 0) void load(true)
      }
    })
    queue.current = sent.catch(() => undefined)
    return sent
  }, [load, show, source])

  const actions = useMemo((): ContentsActions => {
    const params = { orgId, projectId }
    const withTree = (now: T, { folders, places }: ContentsTree): T => ({ ...now, tree: { folders, places } })
    const onFolders = <A extends ContentsTree>(send: () => Promise<A>) => change<A>({ shown: () => null, send, answered: withTree })
    return {
      async move(body) {
        try {
          await change({
            shown: (now) => {
              const tree = treeAfter(now.tree, source.itemsOf(now), body)
              return tree && withTree(now, tree)
            },
            send: () => client.call('specs.contents.move', { params, body }),
            answered: withTree,
          })
          return null
        } catch (error) {
          return contentsProblem(error)
        }
      },
      async addFolder(body) {
        return (await onFolders(() => client.call('specs.contents.addFolder', { params, body }))).folderId
      },
      async changeFolder(folderId, body) {
        await onFolders(() => client.call('specs.contents.changeFolder', { params: { ...params, folderId }, body }))
      },
      async deleteFolder(folderId) {
        try {
          await onFolders(() => client.call('specs.contents.deleteFolder', { params: { ...params, folderId } }))
        } catch (error) {
          // somebody else deleted it a moment before, which is what was wanted
          if (codeOf(error) !== 'not_found') throw error
          await reload()
        }
      },
      async arrange(body, idempotencyKey) {
        const answer = await onFolders(() => client.call('specs.contents.arrange', { params, body }, { idempotencyKey }))
        return { foldersMade: answer.foldersMade, specsMade: answer.specsMade.length }
      },
    }
  }, [client, orgId, projectId, change, source, reload])

  return { state, reload, actions, change }
}
