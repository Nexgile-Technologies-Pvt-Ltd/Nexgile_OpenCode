/**
 * DFT-3: Before and Next go through the differences that wait, the oldest first: those that wait for this person, or, on one that waits
 * for somebody else, all of them. The list goes from page to page in the history (`state`), so "1 of 3" stays while they are answered
 * and after a reload; what came meanwhile stands after them. Those that somebody chose in the list "Code and documents" (DFT-6) are gone
 * through as they are.
 */
import { useEffect, useMemo, useState } from 'react'
import type { Difference } from '@nexgile/platform-client'
import { navigateShell } from '../../shell/router'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { differencePath } from '../paths'
import { goneThrough, turnOf, type Turn } from './model'

const STATE = 'differences'
const PAGE = 100
/** Of a project with thousands that wait nobody goes through all. */
const PAGES_MAX = 5
const MOST = 2 * PAGE * PAGES_MAX

export interface Queue {
  /** `these`: a choice of a person, to which nothing comes. */
  of: 'mine' | 'all' | 'these'
  numbers: readonly number[]
}

/** The list that the page before handed on, or null. */
export function handedOn(state: unknown): Queue | null {
  const kept = (state as Record<string, unknown> | null)?.[STATE] as Partial<Queue> | undefined
  const { of, numbers } = kept ?? {}
  if ((of !== 'mine' && of !== 'all' && of !== 'these') || !Array.isArray(numbers)) return null
  return numbers.length <= MOST && numbers.every((n) => Number.isSafeInteger(n) && n > 0) ? { of, numbers } : null
}

export async function readQueue(client: SpecsClient, orgId: string, projectId: string, of: Exclude<Queue['of'], 'these'>): Promise<number[]> {
  const found: Array<Pick<Difference, 'number' | 'since'>> = []
  let cursor: string | undefined
  for (let page = 0; page < PAGES_MAX; page++) {
    const answer = await client.call('specs.differences.list', { params: { orgId, projectId }, query: { state: 'waiting', limit: PAGE, ...(of === 'mine' ? { mine: 'true' as const } : {}), ...(cursor ? { cursor } : {}) } })
    found.push(...answer.items)
    if (!answer.nextCursor || answer.nextCursor === cursor) break
    cursor = answer.nextCursor
  }
  return found.sort((a, b) => a.since.localeCompare(b.since) || a.number - b.number).map((d) => d.number)
}

/** Opens one of a list, whose Before and Next then go through this list; without `at` the first one. */
export function openInTurn(orgSlug: string, projectKey: string, { of, numbers }: Queue, at: number | undefined = numbers[0]): void {
  if (at === undefined) return
  const from = Math.max(0, Math.min(numbers.indexOf(at), numbers.length - MOST))
  navigateShell(differencePath(orgSlug, projectKey, at), { state: { [STATE]: { of, numbers: numbers.slice(from, from + MOST) } } })
}

export interface Going extends Turn {
  pathOf(number: number): string
  go(number: number): void
}

/** Where the difference stands among those that wait; null until the list was read, and when it could not be. */
export function useQueue(client: SpecsClient, org: { orgId: string; slug: string }, project: { id: string; key: string }, d: Pick<Difference, 'number' | 'version' | 'waits' | 'waitsForMe'> | null): Going | null {
  const [queue, setQueue] = useState<Queue | null>(() => handedOn(window.history.state))
  const [kind, setKind] = useState<Queue['of'] | null>(queue?.of ?? null)
  // what is gone through is settled by the first one that opened
  if (d && kind === null) setKind(d.waitsForMe || !d.waits ? 'mine' : 'all')
  const { orgId, slug } = org
  const { id: projectId, key } = project
  const version = d?.version
  useEffect(() => {
    if (kind === null || kind === 'these' || version === undefined) return
    let isHere = true
    readQueue(client, orgId, projectId, kind).then(
      (waiting) => isHere && setQueue((was) => ({ of: kind, numbers: was ? goneThrough(was.numbers, waiting) : waiting })),
      // without the list there is no Next; the question can be answered all the same
      () => {},
    )
    return () => {
      isHere = false
    }
    // with each change of the difference, such as its answer
  }, [client, orgId, projectId, kind, version])
  const number = d?.number
  return useMemo(() => {
    if (!queue || number === undefined) return null
    const pathOf = (n: number) => differencePath(slug, key, n)
    return { ...turnOf(queue.numbers, number), pathOf, go: (n) => navigateShell(pathOf(n), { state: { [STATE]: { of: queue.of, numbers: queue.numbers.slice(-MOST) } } }) }
  }, [queue, number, slug, key])
}
