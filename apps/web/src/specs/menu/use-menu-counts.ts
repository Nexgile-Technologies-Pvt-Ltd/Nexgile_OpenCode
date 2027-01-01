/**
 * SHL-1: the three numbers of the side menu, read with one request (`specs.projects.menuCounts`). They are read again when something
 * changed in the project (its live events), when the person goes to another page, and with the lists of a page (once a minute, and when
 * the person comes back to the tab). An answer that fails changes nothing: the menu stands without numbers, or with the last ones.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectMenuCounts } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { platform } from '../../shell/platform'
import { isOnlySums, type SpecsClient, useProjectEvents } from '../hooks/useSpecsProject'

const REFRESH_MS = 60_000
/** While somebody writes there is an event every second: the numbers are not read more often than this. */
export const COUNTS_EVERY_MS = 2_000

/** Runs `read` at once, and then at most every `everyMs`: what was asked for meanwhile runs once at the end. Never two at a time. One that fails is let go. */
export function atMostEvery(read: () => Promise<void>, everyMs: number): { ask(): void; stop(): void } {
  let isBusy = false
  let isAsked = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let isStopped = false
  const run = () => {
    if (isStopped) return
    if (isBusy || timer) {
      isAsked = true
      return
    }
    isBusy = true
    isAsked = false
    void read().catch(() => {}).finally(() => {
      isBusy = false
      timer = setTimeout(() => {
        timer = null
        if (isAsked) run()
      }, everyMs)
    })
  }
  return {
    ask: run,
    stop: () => {
      isStopped = true
      if (timer) clearTimeout(timer)
    },
  }
}

export function useMenuCounts(orgId: string, projectId: string | null, page: string, client: SpecsClient = platform): ProjectMenuCounts | null {
  const [answer, setAnswer] = useState<{ projectId: string; counts: ProjectMenuCounts } | null>(null)
  const reader = useRef<{ ask(): void } | null>(null)
  useEffect(() => {
    if (!projectId) return
    let isGone = false
    const mine = atMostEvery(async () => {
      const counts = await client.call('specs.projects.menuCounts', { params: { orgId, projectId } })
      if (!isGone) setAnswer({ projectId, counts })
    }, COUNTS_EVERY_MS)
    reader.current = mine
    return () => {
      isGone = true
      mine.stop()
      reader.current = null
    }
  }, [client, orgId, projectId])
  const ask = useCallback(() => reader.current?.ask(), [])
  // also the first time: declared after the effect that makes the reader
  useEffect(ask, [ask, projectId, page])
  useProjectEvents(orgId, projectId, ask, undefined, undefined, isOnlySums)
  usePeriodicRefresh(ask, REFRESH_MS)
  return answer !== null && answer.projectId === projectId ? answer.counts : null
}
