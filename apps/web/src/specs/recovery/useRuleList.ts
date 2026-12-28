/** OLD-3: the rules of a run in one state, a page at a time, read again when something of the run changed: then as many as the page shows. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RuleVerdictList, RuleVerdictView } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { RunParams } from './dialogs'
import type { RecoveryProblem, RuleShown } from './model'
import { rulesProblem, stateQuery } from './rules-model'

export interface RuleList {
  items: readonly RuleVerdictView[]
  next: string | null
  mayDecide: boolean
}

/** The pages after `cursor`; from the first one until there are `wanted` rules, or no more. Null: `going` said no. */
export async function readRules(client: SpecsClient, params: RunParams, shown: RuleShown, o: { cursor: string | null; wanted: number; going(): boolean }): Promise<RuleList | null> {
  const items: RuleVerdictView[] = []
  let { cursor } = o
  let page: RuleVerdictList
  do {
    page = await client.call('specs.ruleVerdicts.list', { params, query: { ...stateQuery(shown), ...(cursor ? { after: cursor } : {}) } })
    if (!o.going()) return null
    items.push(...page.items)
    cursor = page.next
  } while (cursor && items.length < o.wanted)
  return { items, next: cursor, mayDecide: page.mayDecide }
}

export function useRuleList(client: SpecsClient, { orgId, projectId, runId }: RunParams, shown: RuleShown, /** Another one: the rules changed. */ version: string) {
  const [read, setRead] = useState<{ of: string; list: RuleList } | null>(null)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const [isReading, setReading] = useState(false)
  const round = useRef(0)
  const of = `${runId} ${shown}`
  const list = read?.of === of ? read.list : null
  const loaded = useRef(0)
  loaded.current = list?.items.length ?? 0

  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++round.current
      const going = () => mine === round.current
      setReading(true)
      try {
        const now = await readRules(client, { orgId, projectId, runId }, shown, { cursor, wanted: cursor === null ? loaded.current : 0, going })
        if (!now) return
        setRead((was) => ({ of, list: cursor && was?.of === of ? { ...now, items: [...was.list.items, ...now.items.filter((r) => !was.list.items.some((one) => one.id === r.id))] } : now }))
        setProblem(null)
      } catch (error) {
        if (going()) setProblem(rulesProblem(error))
      } finally {
        if (going()) setReading(false)
      }
    },
    [client, orgId, projectId, runId, shown, of],
  )
  useEffect(() => {
    void load(null)
    return () => {
      // an answer after the page is left, or for another state, is nobody's
      round.current += 1
    }
  }, [load, version])
  /** A rule as it is now; a list that was asked for before has it as it was. */
  const replace = useCallback((rule: RuleVerdictView) => {
    round.current += 1
    setReading(false)
    setRead((was) => was && { ...was, list: { ...was.list, items: was.list.items.map((r) => (r.id === rule.id ? rule : r)) } })
  }, [])
  return { list, problem, isReading, load, replace }
}
