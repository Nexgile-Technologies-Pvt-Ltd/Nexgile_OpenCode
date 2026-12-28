/** KNW-1: what the files of a project say to the words of a search (SAG-02), and the files whose name has them. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgeHit, PlatformClient } from '@nexgile/platform-client'
import type { SpecsProblem } from '../specs-errors'
import { knowledgeProblem } from './model'
import { askedName } from './SearchHits'
import { useFindFiles } from './useFileActions'

export type KnowledgeSearch =
  | { state: 'searching' }
  | { state: 'failed'; problem: SpecsProblem }
  | { state: 'done'; query: string; hits: readonly KnowledgeHit[]; named: ReadonlyArray<{ id: string; name: string }>; notChecked: readonly string[] }

/** `text` null: nothing is searched. */
export function useKnowledgeSearch(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, text: string | null): { search: KnowledgeSearch; again(): void } {
  const [held, setHeld] = useState<{ text: string | null; search: KnowledgeSearch }>({ text: null, search: { state: 'searching' } })
  const findFiles = useFindFiles(client, { orgId, projectId })
  const turn = useRef(0)
  const run = useCallback(async () => {
    if (text === null) return
    const mine = ++turn.current
    const show = (search: KnowledgeSearch) => mine === turn.current && setHeld({ text, search })
    show({ state: 'searching' })
    try {
      const name = askedName(text)
      const [answer, named] = await Promise.all([
        client.call('specs.knowledge.search', { params: { orgId, projectId }, query: { q: text } }),
        // the passages are the answer: without the names it is still one
        name ? findFiles(name).catch(() => []) : [],
      ])
      show({ state: 'done', query: text, hits: answer.hits, named, notChecked: answer.notChecked ?? [] })
    } catch (error) {
      show({ state: 'failed', problem: knowledgeProblem(error) })
    }
  }, [client, orgId, projectId, text, findFiles])
  useEffect(() => {
    void run()
    return () => {
      turn.current += 1
    }
  }, [run])
  // what was found for other words is never shown under these
  return { search: held.text === text ? held.search : { state: 'searching' }, again: () => void run() }
}
