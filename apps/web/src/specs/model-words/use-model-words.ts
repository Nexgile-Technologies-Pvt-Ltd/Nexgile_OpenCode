/** What the words for a model mean in a project (CWK-7), and what each costs there (TIM-2), read once for a page or a dialog. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ModelWordsFor, ProjectModelWords } from '@nexgile/platform-client'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** `of`: whose work they are for, with `specs.full_depth`: the choice is then the picker with prices. Absent: the list of before. */
export type ModelWordsHere = ProjectModelWords & {
  of?: ModelWordsFor
  /** The picker is opened: what is older than a minute is read again. */
  onOpen?(): void
}

export interface ModelWordsRead {
  /** Null until it is read, while the words are switched off, and when it cannot be: then no choice is shown, and everything runs as Recommended. */
  words: ModelWordsHere | null
  /** It is being read for the first time: its place is held. */
  isComing: boolean
}

/** Prices and models change now and then, and nobody sees it but who chooses. */
export const MODEL_WORDS_FRESH_MS = 60_000

interface Kept { key: string; of: ModelWordsFor | undefined; at: number; words: ProjectModelWords | null }

export function useModelWordsRead(client: SpecsClient | undefined, orgId: string | null, projectId: string | null, forWork: ModelWordsFor): ModelWordsRead {
  const isOn = useFlag('specs.model_words', orgId)
  const isDeep = useSetFlag('specs.full_depth', orgId)
  const of = isDeep ? forWork : undefined
  const key = client && isOn && orgId && projectId ? `${orgId}:${projectId}` : null
  const [kept, setKept] = useState<Kept | null>(null)
  const last = useRef(0)
  const read = useCallback((): (() => void) => {
    let isThere = true
    const stop = () => { isThere = false }
    if (!client || !orgId || !projectId || key === null) return stop
    last.current = Date.now()
    const done = (words: ProjectModelWords | null) => {
      // what was read before stays when it cannot be read again
      if (isThere) setKept((was) => (words === null && was?.key === key && was.of === of ? was : { key, of, at: Date.now(), words }))
    }
    client.call('specs.modelWords.get', { params: { orgId, projectId }, ...(of ? { query: { for: of } } : {}) }).then(done, () => done(null))
    return stop
  }, [client, key, of, orgId, projectId])
  useEffect(read, [read])
  const onOpen = useCallback(() => {
    if (Date.now() - last.current >= MODEL_WORDS_FRESH_MS) read()
  }, [read])

  return useMemo(() => {
    const isHere = kept !== null && kept.key === key
    if (!isHere || kept.words === null) return { words: null, isComing: key !== null && !isHere }
    if (!of) return { words: kept.of ? null : kept.words, isComing: false }
    // for other work the words are the same, and only the prices are waited for
    const { prices, ...words } = kept.words
    return { words: { ...words, ...(prices && kept.of === of ? { prices } : {}), of, onOpen }, isComing: false }
  }, [kept, key, of, onOpen])
}

export const useModelWords = (client: SpecsClient, orgId: string, projectId: string | null, forWork: ModelWordsFor = 'run'): ModelWordsHere | null =>
  useModelWordsRead(client, orgId, projectId, forWork).words
