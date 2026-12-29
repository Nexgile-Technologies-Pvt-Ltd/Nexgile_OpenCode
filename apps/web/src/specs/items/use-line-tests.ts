/**
 * The tests at the lines of an open item (WRK-3): read when it opens, again when its lines are others, when something of the project
 * changed (`reload`: a run that has a result, a case that is linked) and when the window gets the focus back. An older answer never
 * takes the place of a newer one.
 *
 * `onStale`: a line says something else by now than the item that is shown, so the item is to be read again.
 *
 * Null: there is nothing to say about tests here, because they are off for the organisation or not for this person.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LineTests, LineTestsAnswer, WorkItemDetail } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { refusesCounts } from '../tests/useCriterionTests'
import { testsProblem, type TestsProblem } from '../tests/errors'
import { isReworded } from './errors'
import { lineKey, linesKey, lineToSend, type ItemLine } from './line-tests'

export interface LineTestsState {
  /** `error`: they could not be read, and nothing is shown of them. */
  status: 'loading' | 'ready' | 'error'
  /** The tests of a line; null while they are not read. */
  of(line: ItemLine): LineTests | null
  all: readonly LineTests[]
  /** Results are said; false for somebody with a part of the project. */
  runs: boolean
  /** The person may link tests, and draft them. */
  mayWrite: boolean
  retry(): void
  /** Links cases to a line, or takes them off it. Null when it is stored, else what is wrong. */
  change(line: ItemLine, change: { add?: string[]; remove?: string[] }): Promise<TestsProblem | null>
}

interface Read {
  status: LineTestsState['status'] | 'none'
  answer: LineTestsAnswer | null
}

export function useLineTests({ orgId, projectId, item, isOn, reload, client, onStale }: { orgId: string; projectId: string; item: Pick<WorkItemDetail, 'id' | 'description' | 'criteria'>; isOn: boolean; reload: unknown; client: SpecsClient; onStale(): void }): LineTestsState | null {
  const [read, setRead] = useState<Read>({ status: 'loading', answer: null })
  const asked = useRef(0)
  const shown = useRef(0)
  const { id } = item
  const lines = linesKey(item)
  const isNeeded = isOn && lines !== '[]'
  const take = useCallback((mine: number, next: Read | ((now: Read) => Read)) => {
    if (mine < shown.current) return
    shown.current = mine
    setRead(next)
  }, [])
  const load = useCallback(async () => {
    const mine = ++asked.current
    try {
      const answer = await client.call('specs.lineTests.list', { params: { orgId, projectId }, query: { item: [id], parts: 'true' } })
      take(mine, { status: 'ready', answer })
    } catch (error) {
      // what is shown stays until the next read; without anything to show it is said
      take(mine, (now) => (refusesCounts(error) ? { status: 'none', answer: null } : now.answer ? now : { status: 'error', answer: null }))
    }
  }, [client, orgId, projectId, id, take])
  useEffect(() => {
    if (!isNeeded) return
    void load()
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [isNeeded, load, lines, reload])

  if (!isNeeded || read.status === 'none') return null
  const all = read.answer?.items.find((one) => one.itemId === id)?.lines ?? []
  return {
    status: read.status,
    of: (line) => all.find((one) => lineKey(one) === lineKey(line)) ?? null,
    all,
    runs: read.answer?.runs ?? false,
    mayWrite: read.answer?.allowed.includes('tests.write') ?? false,
    retry: () => {
      setRead({ status: 'loading', answer: null })
      void load()
    },
    change: async (line, { add = [], remove = [] }) => {
      const named = lineToSend(line)
      if (!named) return null
      try {
        const answer = await client.call('specs.lineTests.change', { params: { orgId, projectId }, body: { item: id, line: named, ...(add.length > 0 ? { add } : {}), ...(remove.length > 0 ? { remove } : {}) } })
        take(++asked.current, { status: 'ready', answer })
        return null
      } catch (error) {
        void load()
        if (!isReworded(error)) return testsProblem(error)
        onStale()
        return { key: 'specs.workItems.lines.reworded' }
      }
    },
  }
}
