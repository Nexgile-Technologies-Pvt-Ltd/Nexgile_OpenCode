/** WHL-5: the report of a run for a page, and asking who may know a line of it. The page of a run that still works has it as well (WHL-4). */
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type RecoveryReportLine } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { RecoveryProblem } from './model'
import { reportProblem, RunReportStore, type RunReportView } from './run-report'

export function useReportStore(client: SpecsClient, { orgId, projectId, runId }: { orgId: string; projectId: string; runId: string }): { store: RunReportStore; view: RunReportView } {
  const store = useMemo(() => {
    const at = { params: { orgId, projectId, runId } }
    return new RunReportStore({
      read: () => client.call('specs.recovery.report.get', at),
      decide: (body, idempotencyKey) => client.call('specs.recovery.report.decide', { ...at, body }, { idempotencyKey }),
      ask: (body, idempotencyKey) => client.call('specs.recovery.report.ask', { ...at, body }, { idempotencyKey }),
      order: (body) => client.call('specs.recovery.report.order', { ...at, body }),
      change: (body, idempotencyKey) => client.call('specs.recovery.report.change', { ...at, body }, { idempotencyKey }),
      weigh: (idempotencyKey) => client.call('specs.recovery.report.weigh', at, { idempotencyKey }),
    })
  }, [client, orgId, projectId, runId])
  return { store, view: useSyncExternalStore(store.subscribe, store.get, store.get) }
}

/** What a page says after something was done. The same sentence twice is said again: a screen reader passes over a text that did not change. */
export function useSaid(): [string, (words: string) => void] {
  const [said, setSaid] = useState('')
  return [said, useCallback((words: string) => setSaid((was) => (was === words ? `${words}\u00a0` : words)), [])]
}

/** Asks whom the report suggests, from the row of the line. */
export function useAskLine(store: RunReportStore, onSaid: (words: string) => void) {
  const { t } = useTranslation()
  const [asking, setAsking] = useState<ReadonlySet<string>>(new Set())
  const [problems, setProblems] = useState<ReadonlyMap<string, RecoveryProblem>>(new Map())
  const unnamed = t('specs.members.unnamed')
  const onAsk = useCallback(
    async (line: RecoveryReportLine) => {
      const person = line.mayKnow
      if (!person) return
      setAsking((now) => new Set(now).add(line.id))
      setProblems((now) => new Map([...now].filter(([id]) => id !== line.id)))
      try {
        await store.ask({ asks: [{ line: line.id, seen: line.seen, personId: person.id }] }, createIdempotencyKey())
        onSaid(t('specs.recovery.report.said.asked', { name: person.name ?? unnamed }))
      } catch (error) {
        const found = reportProblem(error)
        setProblems((now) => new Map(now).set(line.id, found))
        if (found.stale) void store.read()
      } finally {
        setAsking((now) => new Set([...now].filter((id) => id !== line.id)))
      }
    },
    [store, onSaid, t, unnamed],
  )
  return { asking, problems, onAsk: useCallback((line: RecoveryReportLine) => void onAsk(line), [onAsk]) }
}
