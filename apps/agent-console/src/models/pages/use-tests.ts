/** Tests models one beside the other, says how it went, and asks the page for what holds then. */
import { useEffect, useRef, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, type Lost } from '../../state/lost.ts'
import type { ModelsOfArea, Tested } from '../draft.ts'

/** So many at a time. A provider holds back whoever asks for more at once. */
const AT_ONCE = 5

export function useTests(area: string, known: Shown<ModelsOfArea>) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  /** How many of them are not over yet. */
  const [running, setRunning] = useState(0)
  const [problem, setProblem] = useState<ApiError | Lost | 'long' | null>(null)
  const isBusy = useRef(false)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => void (isThere.current = false)
  }, [])
  const run = async (tests: readonly Tested[]): Promise<void> => {
    if (isBusy.current || tests.length === 0) return
    isBusy.current = true
    setProblem(null)
    setRunning(tests.length)
    voice.say(t('models.test.runs', { count: tests.length }))
    let trouble: typeof problem = null
    let good = 0
    const waiting = [...tests]
    const work = async (): Promise<void> => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        try {
          const { state, test } = await client('models.test', { params: { area }, body: next }, { timeoutMs: 30_000 })
          if (state === 'running') trouble ??= 'long'
          if (test?.problem === null) good++
        } catch (error) {
          trouble = failureOf(error)
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    // the card says what came of it, and not for a moment what was known before
    await known.refresh()
    isBusy.current = false
    if (!isThere.current) return
    setRunning(0)
    setProblem(trouble)
    if (trouble === null) voice.say(t('models.test.over', { good, count: tests.length }))
  }
  return { run, running, problem }
}
