/**
 * What the page knows of a cloud run stays as new as the platform's (CWK-2): it is read again after each answer, soon while something
 * moves and seldom when it is over, while somebody looks at the tab, and an answer never replaces one that was asked for after it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CloudRun, LabelStart } from '@nexgile/platform-client'
import { serverNow } from '../../../server-clock'
import { ReadSoon } from '../../home/use-agents-at-work'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../../specs-errors'
import { CLOUD_RUN_POLL_MS } from '../cloud-run-model'
import { hasSteps, isInSteps, isMoving, RUN_OVER_POLL_MS, RUN_STEPS_POLL_MS } from './run-model'

/** How long after an answer a run is read again; null when nothing of it can move any more. */
export function readAgainAfter(run: CloudRun | null | undefined, now: number, labelStart: LabelStart | null = null): number | null {
  // CWK-6: a label was taken up and its run is not made yet; or the item waits for its turn, which may take a day
  if (labelStart?.state === 'running' && labelStart.runId === null) return RUN_STEPS_POLL_MS
  if (labelStart?.state === 'waiting' && !(run && isMoving(run, now))) return RUN_OVER_POLL_MS
  if (!run) return null
  if (!isMoving(run, now)) return hasSteps(run) ? RUN_OVER_POLL_MS : null
  return isInSteps(run) ? RUN_STEPS_POLL_MS : CLOUD_RUN_POLL_MS
}

/**
 * The questions of one page to the platform, in the order they were asked: an answer counts unless a later question was answered before
 * it. So a slow read that began before **Stop** does not show the run at work again after it.
 */
export class AnswerOrder {
  private asked = 0
  private answered = 0

  /** Before a question; what it returns says, with the answer, whether that still counts. */
  ask(): () => boolean {
    const mine = ++this.asked
    return () => {
      if (mine < this.answered) return false
      this.answered = mine
      return true
    }
  }
}

/** Whether somebody looks at the tab, and when that changes. */
export interface Seen {
  now(): boolean
  onChange(tell: () => void): () => void
}

const tabSeen: Seen = {
  now: () => typeof document === 'undefined' || document.visibilityState === 'visible',
  onChange: (tell) => {
    document.addEventListener('visibilitychange', tell)
    return () => document.removeEventListener('visibilitychange', tell)
  },
}

/** `read` again `everyMs` after its last answer, one at a time, while the tab is seen; and at once when it is seen again. Returns what ends it. */
export function keepReading(read: () => Promise<unknown>, everyMs: number, seen: Seen = tabSeen): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let isReading = false
  let isOver = false
  const wait = () => {
    if (!isOver) timer = setTimeout(() => void again(), everyMs)
  }
  const again = async () => {
    if (isReading || isOver) return
    if (timer) clearTimeout(timer)
    timer = null
    // Out of sight nothing is asked, and nothing waits: `onChange` goes on
    if (!seen.now()) return
    isReading = true
    try {
      await read()
    } catch {
      // `read` says itself what went wrong; the next one may work
    } finally {
      isReading = false
      wait()
    }
  }
  wait()
  const forget = seen.onChange(() => void again())
  return () => {
    isOver = true
    if (timer) clearTimeout(timer)
    forget()
  }
}

/** `read` a moment after it is called, once for calls that come together: agents tell of every step. */
export function useReadSoon(read: () => Promise<unknown>): () => void {
  const reader = useRef<ReadSoon | null>(null)
  useEffect(() => {
    const own = new ReadSoon(read)
    reader.current = own
    return () => own.end()
  }, [read])
  return useCallback(() => reader.current?.tell(), [])
}

/** `keepReading` while `everyMs` is a number. */
export function useReadAgain(read: () => Promise<unknown>, everyMs: number | null): void {
  useEffect(() => (everyMs === null ? undefined : keepReading(read, everyMs)), [read, everyMs])
}

export interface CloudRunState {
  run: CloudRun | null
  is: 'loading' | 'ready' | 'missing' | 'failed'
  /** The last read failed, or Stop was refused. What was read before it stays. */
  problem: SpecsProblem | null
  isStopping: boolean
  reload(): Promise<void>
  stop(): Promise<void>
  /** Throws what the platform refused it with. `key`: the same one for the same words sent again. */
  askForChange(text: string, key: string): Promise<void>
}

/** One run, by its id. */
export function useCloudRun(client: SpecsClient, orgId: string, runId: string): CloudRunState {
  const [run, setRun] = useState<CloudRun | null>(null)
  const [is, setIs] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading')
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [isStopping, setIsStopping] = useState(false)
  const order = useRef(new AnswerOrder())
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => { isThere.current = false }
  }, [])

  const reload = useCallback(async () => {
    const counts = order.current.ask()
    try {
      const answer = await client.call('specs.cloudRuns.get', { params: { orgId, runId } })
      if (!isThere.current || !counts()) return
      setRun(answer.run)
      setIs('ready')
      setProblem((before) => (before?.retryable ? null : before))
    } catch (error) {
      if (!isThere.current || !counts()) return
      const found = specsProblem(error)
      if (found.gone || found.notAllowed) return setIs('missing')
      setIs((before) => (before === 'loading' ? 'failed' : before))
      if (!found.silent) setProblem({ ...found, retryable: true })
    }
  }, [client, orgId, runId])
  useEffect(() => { void reload() }, [reload])
  useReadAgain(reload, readAgainAfter(run, serverNow()))

  const stop = useCallback(async () => {
    setIsStopping(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.cloudRuns.stop', { params: { orgId, runId } })
      // Asked for now: no read that began before counts any more
      if (isThere.current && order.current.ask()()) setRun(answer.run)
    } catch (error) {
      if (!isThere.current) return
      const found = specsProblem(error)
      if (!found.silent) setProblem(found)
    } finally {
      if (isThere.current) setIsStopping(false)
    }
  }, [client, orgId, runId])

  const askForChange = useCallback(async (text: string, idempotencyKey: string) => {
    const answer = await client.call('specs.cloudRuns.askForChange', { params: { orgId, runId }, body: { text } }, { idempotencyKey })
    if (isThere.current && order.current.ask()()) setRun(answer.run)
  }, [client, orgId, runId])

  return { run, is, problem, isStopping, reload, stop, askForChange }
}
