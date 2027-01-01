/**
 * What agents do in the project, as new as the platform's (SHL-4). The home's own answer has the first entries; the project's event
 * stream then tells that something of them changed, and only this small list is read again. Nothing is asked while nothing happens.
 *
 * Two questions may be on their way at once, the home's and this one's: what was asked for last counts, whichever answer comes last.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AGENT_WORK_LIMITS, type AgentsAtWork } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { useKeptOpen } from '../../shell/kept-place'
import { useAgentsAtWorkEvents, type SpecsClient, type SubscribeEvents } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** Several changes at once, such as a step that ends and the next that begins, are one question. */
export const WORK_SETTLE_MS = 200
/** However much happens, no question sooner after the answer before it. */
export const WORK_GAP_MS = 1_000

let questions = 0
/** The place of a question among all of this tab. */
export const nextQuestion = (): number => ++questions

export interface AnsweredWork {
  work: AgentsAtWork
  /** `nextQuestion()` of when it was asked for. */
  asked: number
}

export const newerWork = (a: AnsweredWork | null, b: AnsweredWork | null): AnsweredWork | null => (a && b ? (a.asked > b.asked ? a : b) : (a ?? b))

/** `read` soon after it is told that something changed: once for changes that come together, and once more for those that came while it read. */
export class ReadSoon {
  private timer: ReturnType<typeof setTimeout> | null = null
  private isReading = false
  private isDue = false
  private isOver = false

  constructor(private readonly read: () => Promise<unknown>) {}

  tell(): void {
    if (this.isOver || this.timer) return
    if (this.isReading) this.isDue = true
    else this.wait(WORK_SETTLE_MS)
  }

  end(): void {
    this.isOver = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private wait(ms: number): void {
    this.timer = setTimeout(() => {
      this.timer = null
      void this.go()
    }, ms)
  }

  private async go(): Promise<void> {
    this.isReading = true
    this.isDue = false
    try {
      await this.read()
    } catch {
      // `read` says itself what went wrong
    } finally {
      this.isReading = false
      if (this.isDue && !this.isOver) this.wait(WORK_GAP_MS)
    }
  }
}

export interface AgentsAtWorkState {
  /** Null before the first answer, and for who has no such list. */
  work: AgentsAtWork | null
  /** Every entry, not only the first. */
  isWhole: boolean
  isReading: boolean
  /** Why the whole list could not be read. */
  problem: SpecsProblem | null
  showAll(): void
  showFirst(): void
  retry(): void
}

/** `fromHome`: of the home's answer; null while it is not there, and while the project has no such list. */
export function useAgentsAtWork({ client, orgId, projectId }: { client: SpecsClient; orgId: string; projectId: string }, fromHome: AnsweredWork | null, subscribe?: SubscribeEvents): AgentsAtWorkState {
  const [own, setOwn] = useState<AnsweredWork | null>(null)
  const [isWhole, setIsWhole] = useKeptOpen('agents-at-work')
  const [isReading, setIsReading] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => {
      isThere.current = false
    }
  }, [])

  const wholeNow = useRef(isWhole)
  wholeNow.current = isWhole
  const read = useCallback(async () => {
    const asked = nextQuestion()
    const all = wholeNow.current
    try {
      const work = await client.call('specs.projects.agentsAtWork', { params: { orgId, projectId }, query: { limit: all ? AGENT_WORK_LIMITS.listed : AGENT_WORK_LIMITS.shown } })
      // somebody opened or closed the list meanwhile: the question that belongs to that is on its way
      if (!isThere.current || all !== wholeNow.current) return
      setOwn((before) => newerWork(before, { work, asked }))
      setProblem(null)
    } catch (error) {
      if (!isThere.current || all !== wholeNow.current) return
      const found = specsProblem(error)
      // the entries that are there stay; the home says when the project itself cannot be reached
      if (all && !found.silent) setProblem({ ...found, retryable: true })
    }
  }, [client, orgId, projectId])

  const isOn = fromHome !== null
  const soon = useRef<ReadSoon | null>(null)
  /** Told while the home's answer was still on its way, which may have been written before. */
  const isBehind = useRef(false)
  useEffect(() => {
    isBehind.current = false
  }, [orgId, projectId])
  useEffect(() => {
    if (!isOn) return
    const reader = new ReadSoon(read)
    soon.current = reader
    if (isBehind.current) reader.tell()
    isBehind.current = false
    return () => {
      reader.end()
      soon.current = null
    }
  }, [isOn, read])
  useAgentsAtWorkEvents(orgId, projectId, () => (soon.current ? soon.current.tell() : void (isBehind.current = true)), subscribe)

  // the home was read again (after the stream was away, and each minute): it has only the first entries of an open list
  const homeAsked = fromHome?.asked ?? null
  useEffect(() => {
    if (wholeNow.current && homeAsked !== null) soon.current?.tell()
  }, [homeAsked])

  const show = (all: boolean) => {
    wholeNow.current = all
    setIsWhole(all)
    setProblem(null)
    if (!all) return
    setIsReading(true)
    void read().finally(() => isThere.current && setIsReading(false))
  }
  const newest = isWhole && own ? own : newerWork(own, fromHome)
  return { work: isOn ? (newest?.work ?? null) : null, isWhole, isReading, problem, showAll: () => show(true), showFirst: () => show(false), retry: () => show(isWhole) }
}

const TICK_MS = 10_000

/** The server's time, again and again while `isOn`: what counts minutes goes on by itself, and is right at once in a tab that was away. */
export function useClock(everyMs: number = TICK_MS): number {
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    const look = () => document.visibilityState === 'visible' && setNow(serverNow())
    look()
    const timer = setInterval(look, everyMs)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [everyMs])
  return now
}
