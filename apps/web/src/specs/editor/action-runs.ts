/**
 * Runs what a person chose on a document, once at a time, and keeps what there is to say about it (PGE-2): that it still
 * runs, what it answered, or why it failed. The text stays as it is.
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { codeOf } from '../../shell/errors'
import { specsProblem } from '../specs-errors'
import { SaidProblem } from './document-menu'
import { reportEditorProblem } from './report'

export interface ActionRuns {
  /** The names of what runs now, by its id. */
  running: ReadonlyMap<string, string>
  said: { words: string; isFailure: boolean } | null
  clear(): void
  say(words: string): void
  /** A string that `act` answers with is said. */
  run(id: string, name: string, act: () => unknown): Promise<void>
}

export function useActionRuns(): ActionRuns {
  const { t } = useTranslation()
  const [running, setRunning] = useState<ReadonlyMap<string, string>>(new Map())
  const [said, setSaid] = useState<ActionRuns['said']>(null)
  const now = useRef(new Set<string>())

  const wordsOf = (error: unknown, name: string): string => {
    const problem = error instanceof SaidProblem ? error.problem : codeOf(error) ? specsProblem(error) : null
    if (problem) return t(problem.key, problem.values)
    return error instanceof Error && error.message ? error.message.slice(0, 300) : t('specs.editor.action.failed', { action: name })
  }
  const run = async (id: string, name: string, act: () => unknown) => {
    if (now.current.has(id)) return
    now.current.add(id)
    setSaid(null)
    try {
      const answer = act()
      if (!(answer instanceof Promise)) return
      setRunning((all) => new Map(all).set(id, name))
      const words: unknown = await answer
      if (typeof words === 'string') setSaid({ words, isFailure: false })
    } catch (error) {
      if (!(error instanceof SaidProblem)) reportEditorProblem(error, 'action', id)
      setSaid({ words: wordsOf(error, name), isFailure: true })
    } finally {
      now.current.delete(id)
      setRunning((all) => (all.has(id) ? new Map([...all].filter(([one]) => one !== id)) : all))
    }
  }
  const say = useCallback((words: string) => setSaid({ words, isFailure: false }), [])
  return { running, said, clear: () => setSaid(null), say, run }
}
