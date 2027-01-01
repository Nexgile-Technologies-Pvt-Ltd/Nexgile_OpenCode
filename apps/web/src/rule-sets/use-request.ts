/** One request at a time, and what is said when it is refused. */
import { useRef, useState } from 'react'
import { reportSettingsProblem } from '../settings/settings-crash'
import { ruleSetProblem, type RuleSetProblem } from './model'

export interface Request {
  busy: boolean
  problem: RuleSetProblem | null
  setProblem(problem: RuleSetProblem | null): void
  /** Null: it worked, or another one was running. */
  run(work: () => Promise<void>): Promise<RuleSetProblem | null>
}

export function useRequest(): Request {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RuleSetProblem | null>(null)
  const running = useRef(false)
  async function run(work: () => Promise<void>): Promise<RuleSetProblem | null> {
    if (running.current) return null
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await work()
      return null
    } catch (error) {
      const found = ruleSetProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'rule-sets')
      if (found.silent) return null
      setProblem(found)
      return found
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, setProblem, run }
}
