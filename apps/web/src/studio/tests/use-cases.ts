/** The cases of a set in one of its lists (EVL-4), page by page. After a change the shown pages are read again, and stay until the answer is there. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { STUDIO_TESTS_LIMITS, type StudioRunChoices, type StudioTestCase, type StudioTestCases } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { keptCount, useKeepPlace } from '../kept-place'
import { LIST_QUERY, listsOf, type CaseList } from './place'

export interface Cases {
  cases: readonly StudioTestCase[] | null
  more: boolean
  /** With a search: how many cases of each list have the words. `locked` is null for whoever may not read those. */
  found: Readonly<Record<CaseList, number | null>> | null
  /** Of real runs: what the workflows of the shown cases can end with. */
  choices: readonly StudioRunChoices[]
  error: unknown
  reading: boolean
  next(): void
  /** Answers with what the list has now, or null when it could not be read. */
  again(): Promise<readonly StudioTestCase[] | null>
  /** What a case says now, after a decision of this person. */
  put(one: StudioTestCase): void
}

const PAGE = STUDIO_TESTS_LIMITS.page
/** So many cases are read again after a change; the others come with a press. */
const MOST_AGAIN = 200
const foundIn = (found: StudioTestCases['found']): Cases['found'] => found && { open: found.open, ready: found.ready, locked: found.locked, left_out: found.leftOut }

const NOTHING: Pick<Cases, 'cases' | 'more' | 'found' | 'choices' | 'error' | 'reading'> = { cases: null, more: false, found: null, choices: [], error: null, reading: true }
/** Each workflow once, as the last answer has it. */
const joined = (known: readonly StudioRunChoices[], more: readonly StudioRunChoices[]): readonly StudioRunChoices[] => [...new Map([...known, ...more].map((one) => [one.workflow, one])).values()]

export function useCases(client: StudioClient, params: { orgId: string; projectId: string }, setId: string, list: CaseList, search: string, version: number): Cases {
  const [shown, setShown] = useState<Pick<Cases, 'cases' | 'more' | 'found' | 'choices' | 'error' | 'reading'>>(NOTHING)
  /** Counts the reads, so that a late answer for another list changes nothing. */
  const turn = useRef(0)
  const name = `cases.${setId}.${list}`
  useKeepPlace(name, shown.cases?.length ?? keptCount(name))
  /** How many are read when the list is read again. */
  const most = useRef<number>(PAGE)
  if (shown.cases) most.current = Math.max(PAGE, Math.min(shown.cases.length, MOST_AGAIN))
  /** What this person decided. A page that was read before it, and arrives after it, still has what stood there. */
  const decided = useRef(new Map<string, StudioTestCase>())

  const read = useCallback(async (from: string | null, wanted: number, before: readonly StudioTestCase[]): Promise<readonly StudioTestCase[] | null> => {
    const mine = ++turn.current
    setShown((now) => ({ ...now, reading: true, error: null }))
    try {
      const cases = [...before]
      let [after, more, found]: [string | null, boolean, Cases['found']] = [from, true, null]
      const choices: StudioRunChoices[] = []
      while (more && cases.length < before.length + wanted) {
        const page = await client.call('studio.tests.cases', { params: { ...params, setId }, query: { ...LIST_QUERY[list], limit: PAGE, ...(after && { after }), ...(search && { search }) } })
        if (mine !== turn.current) return null
        cases.push(...page.cases)
        choices.push(...(page.choices ?? []))
        ;[after, more, found] = [page.cases.at(-1)?.id ?? null, page.more, foundIn(page.found)]
      }
      const now = cases.map((one) => {
        const known = decided.current.get(one.id)
        return known && known.revision > one.revision ? known : one
      })
      setShown((shown) => ({ cases: now, more, found, choices: joined(from === null ? [] : shown.choices, choices), error: null, reading: false }))
      return now
    } catch (error) {
      if (mine === turn.current) setShown((now) => ({ ...now, error, reading: false }))
      return null
    }
  }, [client, params, setId, list, search])

  useEffect(() => {
    setShown(NOTHING)
    // Who comes back gets as many as they had
    most.current = Math.max(PAGE, keptCount(name))
  }, [name])
  useEffect(() => {
    void read(null, most.current, [])
    return () => { turn.current += 1 }
  }, [read, version])

  const again = useCallback(() => read(null, most.current, []), [read])
  const next = useCallback(() => {
    if (shown.cases && !shown.reading) void read(shown.cases.at(-1)?.id ?? null, PAGE, shown.cases)
  }, [read, shown])
  const put = useCallback((one: StudioTestCase) => {
    decided.current.set(one.id, one)
    setShown((now) => {
      const was = now.cases?.find(({ id }) => id === one.id)
      const found = was && now.found && { ...now.found }
      // It has the words still, in another list
      if (found) for (const [lists, by] of [[listsOf(was), -1], [listsOf(one), 1]] as const) for (const name of lists) found[name] = found[name] === null ? null : found[name] + by
      return { ...now, ...(found && { found }), cases: now.cases?.map((other) => (other.id === one.id ? one : other)) ?? null }
    })
  }, [])
  return { ...shown, next, again, put }
}
