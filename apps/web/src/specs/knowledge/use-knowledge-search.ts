/** KNW-1: what the files of a project say to the words of a search (SAG-02), and the files whose name has them. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgeHit, PlatformClient } from '@nexgile/platform-client'
import type { SpecsProblem } from '../specs-errors'
import { knowledgeProblem } from './model'
import { askedName, type NamedFile } from './SearchHits'
import { useFindFiles } from './useFileActions'

/** As many as `useFindFiles` has of the others. */
const OWN_NAMED = 8

export type KnowledgeSearch =
  | { state: 'searching' }
  | { state: 'failed'; problem: SpecsProblem }
  | { state: 'done'; query: string; hits: readonly KnowledgeHit[]; named: readonly NamedFile[]; notChecked: readonly string[] }

/** `ownId`: the place in which the person keeps what only they see (KNW-3); null: there is none. `text` null: nothing is searched. */
export function useKnowledgeSearch(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, ownId: string | null, text: string | null): { search: KnowledgeSearch; again(): void } {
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
      const [answer, named, own] = await Promise.all([
        client.call('specs.knowledge.search', { params: { orgId, projectId }, query: { q: text } }),
        // the passages are the answer: without the names it is still one
        name ? findFiles(name).catch(() => []) : [],
        name && ownId !== null ? client.call('specs.knowledge.project.list', { params: { orgId, projectId: ownId }, query: { query: name, limit: OWN_NAMED } }).then(({ items }) => items.filter(({ status }) => status === 'ready'), () => []) : [],
      ])
      show({ state: 'done', query: text, hits: answer.hits, named: [...named, ...own.map(({ id, name }) => ({ id, name, private: true as const }))], notChecked: answer.notChecked ?? [] })
    } catch (error) {
      show({ state: 'failed', problem: knowledgeProblem(error) })
    }
  }, [client, orgId, projectId, ownId, text, findFiles])
  useEffect(() => {
    void run()
    return () => {
      turn.current += 1
    }
  }, [run])
  // what was found for other words is never shown under these
  return { search: held.text === text ? held.search : { state: 'searching' }, again: () => void run() }
}
