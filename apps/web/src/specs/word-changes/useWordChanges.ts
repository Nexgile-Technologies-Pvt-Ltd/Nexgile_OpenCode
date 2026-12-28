/** OLD-6: the changes of words of a project, read again while one works, and after every event of the project. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { WordChange, WordChanges } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { RESTING_REFRESH_MS, WORKING_REFRESH_MS, type ProjectParams } from '../old-system/useOldSystem'
import { isWorking, wordsProblem, type WordsProblem } from './model'

export interface WordChangesRead {
  view: WordChanges | null
  problem: WordsProblem | null
  /** Counts what happened in the project: the texts that show are read again too. */
  seq: number
  readAgain(): void
  /** An answer to something that was done: what was asked for before is older than it. */
  show(change: WordChange): void
}

/** `changes` with this one as it is now: a new one is the first. */
export const withChange = (changes: readonly WordChange[], change: WordChange): WordChange[] => (changes.some((c) => c.id === change.id) ? changes.map((c) => (c.id === change.id ? change : c)) : [change, ...changes])

export function useWordChanges(client: SpecsClient, { orgId, projectId }: ProjectParams): WordChangesRead {
  const [view, setView] = useState<WordChanges | null>(null)
  const [problem, setProblem] = useState<WordsProblem | null>(null)
  const [seq, setSeq] = useState(0)
  const round = useRef(0)
  const reading = useRef(false)
  const load = useCallback(async () => {
    const mine = ++round.current
    reading.current = true
    try {
      const next = await client.call('specs.wordChanges.list', { params: { orgId, projectId } })
      if (mine !== round.current) return
      setView(next)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(wordsProblem(error))
    } finally {
      if (mine === round.current) reading.current = false
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    void load()
    return () => {
      round.current += 1
    }
  }, [load])
  const readAgain = useCallback(() => void load(), [load])
  useProjectEvents(orgId, projectId, () => {
    readAgain()
    setSeq((n) => n + 1)
  })
  const works = view?.changes.some(isWorking) ?? false
  // a slow answer is waited for, not asked for again
  usePeriodicRefresh(() => void (reading.current || load()), works ? WORKING_REFRESH_MS : RESTING_REFRESH_MS)
  const show = useCallback((change: WordChange) => {
    round.current += 1
    reading.current = false
    setProblem(null)
    setView((now) => now && { ...now, changes: withChange(now.changes, change) })
  }, [])
  return useMemo(() => ({ view, problem, seq, readAgain, show }), [view, problem, seq, readAgain, show])
}
