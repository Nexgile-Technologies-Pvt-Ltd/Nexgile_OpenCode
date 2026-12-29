/**
 * What the lines of "Waits for you" do (SHL-3), on the home and on the page of the whole list: **Not today** with its way back, and
 * the question whether somebody was faster, asked when a button is pressed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
    const state = await client.call('specs.projects.wait', { params: { orgId, projectId, ...pathOf(wait) }, query: { tz: browserTimeZone() ?? 'UTC' } })
    const words = fasterWords(state, t, serverNow(), locale)
    if (words) toast(words, { id: 'waits-faster', duration: FASTER_SHOWN_MS })
  } catch {
    // the page that opens says what is wrong
  }
}

/** What the person did last with a line: put it off, or brought it back. */
export type PutOffChanges = ReadonlyMap<string, 'off' | 'back'>

/** The lines that the person moved out of the list they stand in; an answer that was asked for before that still has them. */
export const movedOut = (changes: PutOffChanges, list: 'waiting' | 'put_off'): ReadonlySet<string> =>
  new Set([...changes].filter(([, change]) => change === (list === 'waiting' ? 'off' : 'back')).map(([id]) => id))

/** Without the lines that the list itself no longer has: a line that comes back tomorrow is shown then. */
export function stillToGo(changes: PutOffChanges, list: 'waiting' | 'put_off', shown: ReadonlySet<string>): PutOffChanges {
  const out = movedOut(changes, list)
  const kept = [...changes].filter(([id]) => !out.has(id) || shown.has(id))
  return kept.length === changes.size ? changes : new Map(kept)
}

export interface PutOffs {
  /** The ids whose answer is on its way. */
  busy: ReadonlySet<string>
  /** Not shown, though the list as it was read last has them. */
  gone: ReadonlySet<string>
  /** The last one that was put off, for its way back. */
  last: ProjectWait | null
  problem: SpecsProblem | null
  putOff(wait: ProjectWait): void
  takeBack(wait: ProjectWait): void
}

/** `items`: the list as it was read last, null before the first answer. `refresh` reads it again. */
export function usePutOffs({ client, orgId, projectId }: WaitsPlace, list: 'waiting' | 'put_off', items: readonly ProjectWait[] | null, refresh: () => Promise<unknown>): PutOffs {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [changes, setChanges] = useState<PutOffChanges>(new Map())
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
  useEffect(() => {
    if (items) setChanges((before) => stillToGo(before, list, new Set(items.map((wait) => wait.id))))
  }, [items, list])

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
        setChanges((before) => new Map(before).set(wait.id, isOff ? 'off' : 'back'))
        setLast(isOff ? wait : null)
        await latest.current()
      } catch (error) {
        if (here.current) setProblem(specsProblem(error))
      } finally {
        running.current.delete(wait.id)
        show()
      }
    },
    [client, orgId, projectId],
  )
  const gone = useMemo(() => movedOut(changes, list), [changes, list])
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
