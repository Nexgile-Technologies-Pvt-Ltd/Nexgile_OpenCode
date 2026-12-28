/**
 * How the examples that must stay right are with one version of the rules (SAF-2). They run when the page opens, after each change of the rules or of an
 * example, and when somebody presses the button. Studio answers some at a time, and the last whole answer stays until the next one is there.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { StudioRuleExampleRun, StudioWhichRules } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'

export interface ExampleCounts { of: number; right: number; broken: number; notRun: number }
export interface ExampleRuns {
  /** Null: nobody knows yet. */
  counts: ExampleCounts | null
  results: ReadonlyMap<string, StudioRuleExampleRun>
  isRunning: boolean
  error: unknown
  again(): void
}

export const countsOf = (runs: Iterable<StudioRuleExampleRun>): ExampleCounts => {
  const counts = { of: 0, right: 0, broken: 0, notRun: 0 }
  for (const { state } of runs) {
    counts.of += 1
    counts[state === 'not_run' ? 'notRun' : state] += 1
  }
  return counts
}

/** All of them, one answer after the other. */
export async function runAll(client: StudioClient, orgId: string, rules: StudioWhichRules, signal: AbortSignal): Promise<Map<string, StudioRuleExampleRun>> {
  const runs = new Map<string, StudioRuleExampleRun>()
  let after: string | null = null
  do {
    const part: { results: StudioRuleExampleRun[]; next: string | null } = await client.call('studio.contentRules.runExamples', { params: { orgId }, body: { rules, after } }, { signal })
    for (const one of part.results) runs.set(one.id, one)
    after = part.next
  } while (after !== null)
  return runs
}

const NONE: ReadonlyMap<string, StudioRuleExampleRun> = new Map()
/** `rules`: null while nobody knows with which. `key`: another one when the rules or an example are others now. */
export function useExampleRuns(client: StudioClient, orgId: string, rules: StudioWhichRules | null, key: string): ExampleRuns {
  const [turn, setTurn] = useState(0)
  const name = `${rules} ${key} ${turn}`
  const [last, setLast] = useState<{ name: string; results: ReadonlyMap<string, StudioRuleExampleRun> | null; error: unknown }>({ name: '', results: null, error: null })
  useEffect(() => {
    if (rules === null) return
    const stop = new AbortController()
    runAll(client, orgId, rules, stop.signal).then(
      (results) => { if (!stop.signal.aborted) setLast({ name, results, error: null }) },
      (error: unknown) => { if (!stop.signal.aborted) setLast((before) => ({ name, results: before.results, error })) },
    )
    return () => stop.abort()
  }, [client, orgId, rules, name])
  const again = useCallback(() => setTurn((now) => now + 1), [])
  const { results } = last
  const counts = useMemo(() => results && countsOf(results.values()), [results])
  const isRunning = rules !== null && last.name !== name
  return { counts, results: results ?? NONE, isRunning, error: isRunning ? null : last.error, again }
}
