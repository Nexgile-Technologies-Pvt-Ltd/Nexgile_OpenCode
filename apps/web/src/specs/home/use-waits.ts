/**
 * What the lines of "Waits for you" do (SHL-3), on the home and on the page of the whole list: **Not today** with its way back, and
 * the question whether somebody was faster, asked when a button is pressed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import type { ProjectWait, ProjectWaitState } from '@nexgile/platform-client'
import { toast } from '@/lib/host-toast'
import { relativeTime } from '../../cloud/agents/relative-time'
import { browserTimeZone } from '../../format'
import { serverNow } from '../../server-clock'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { Translate } from './waits'

export interface WaitsPlace {
  client: SpecsClient
  orgId: string
  projectId: string
}

const pathOf = (wait: Pick<ProjectWait, 'id' | 'kind'>) => ({ kind: wait.kind, id: wait.id.slice(wait.kind.length + 1) })

/** What a line says about who was faster; null when nobody was, or nobody knows. */
export function fasterWords(state: ProjectWaitState, t: Translate, now: number, locale: string): string | null {
  if (state.waits || !state.done) return null
  const { by, byMe, at } = state.done
  const when = relativeTime(at, now, locale) ?? ''
  return byMe ? t('specs.project.waits.done.byMe', { when }) : t('specs.project.waits.done.by', { name: by ?? t('specs.approvals.someone'), when })
}

const FASTER_SHOWN_MS = 15_000

/** Asked while the place of `wait` opens. The line stands over the page, whichever it is; an answer that fails says nothing. */
export async function sayWhoWasFaster({ client, orgId, projectId }: WaitsPlace, wait: ProjectWait, t: Translate, locale: string): Promise<void> {
  try {
    const state = await client.call('specs.projects.wait', { params: { orgId, projectId, ...pathOf(wait) } })
    const words = fasterWords(state, t, serverNow(), locale)
    if (words) toast(words, { id: 'waits-faster', duration: FASTER_SHOWN_MS })
  } catch {
    // the page that opens says what is wrong
  }
}

export interface PutOffs {
  /** The ids whose answer is on its way. */
  busy: ReadonlySet<string>
  /** Put off or taken back here: not shown while the list is read again. */
  gone: ReadonlySet<string>
  /** The last one that was put off, for its way back. */
  last: ProjectWait | null
  problem: SpecsProblem | null
  putOff(wait: ProjectWait): void
  takeBack(wait: ProjectWait): void
}

/** `refresh` reads the list again. */
export function usePutOffs({ client, orgId, projectId }: WaitsPlace, refresh: () => Promise<unknown>): PutOffs {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [last, setLast] = useState<ProjectWait | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(new Set<string>())
  const latest = useRef(refresh)
  latest.current = refresh
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  const change = useCallback(
    async (wait: ProjectWait, isOff: boolean) => {
      if (running.current.has(wait.id)) return
      const show = () => here.current && setBusy(new Set(running.current))
      running.current.add(wait.id)
      show()
      setProblem(null)
      try {
        await client.call('specs.projects.putOff', { params: { orgId, projectId, ...pathOf(wait) }, body: { putOff: isOff, timeZone: browserTimeZone() ?? 'UTC' } })
        if (!here.current) return
        setGone((before) => new Set(before).add(wait.id))
        setLast(isOff ? wait : null)
        await latest.current()
      } catch (error) {
        if (here.current) setProblem(specsProblem(error))
      } finally {
        running.current.delete(wait.id)
        if (here.current) setGone((before) => new Set([...before].filter((id) => id !== wait.id)))
        show()
      }
    },
    [client, orgId, projectId],
  )
  return { busy, gone, last, problem, putOff: (wait) => void change(wait, true), takeBack: (wait) => void change(wait, false) }
}

/** The keyboard goes on at the line that took the place of the one that went, or at `after` when it was the last. */
export function useFocusAfterRow(ids: readonly string[], list: React.RefObject<HTMLElement | null>, after: string): (id: string) => void {
  const left = useRef<number | null>(null)
  const order = ids.join(' ')
  useEffect(() => {
    if (left.current === null) return
    const at = left.current
    left.current = null
    if (!isFocusLost()) return
    const buttons = list.current?.querySelectorAll<HTMLElement>('[data-wait-put]')
    const next = buttons?.[Math.min(at, buttons.length - 1)] ?? list.current?.querySelector<HTMLElement>(after)
    next?.focus()
  }, [order, list, after])
  return (id) => {
    left.current = ids.indexOf(id)
  }
}
