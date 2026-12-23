/**
 * One question about uses (DBR-4), without React: it is asked when it opens, page by page on **Show more**, and again by
 * itself while the agent's machine starts or builds its first graph. Nothing but **Start** wakes the machine.
 */
import type { CodeUse, CodeUsesAnswer, CodeUsesQuery, PlatformClient } from '@nexgile/platform-client'
import type { SpecsProblem } from '../specs-errors'
import { sameGraph, usesProblem } from './model'

export type UsesClient = Pick<PlatformClient, 'call'>

export interface UsesSnapshot {
  /** Null while the first answer is on its way, and when it was refused (`problem`). */
  answer: CodeUsesAnswer | null
  /** The uses of every page read so far. */
  uses: readonly CodeUse[]
  /** The question or its next page is on its way, asked by the person. */
  asking: boolean
  /** **Start** is on its way. */
  starting: boolean
  /** Why the last question, page or start was refused. */
  problem: SpecsProblem | null
}

/** The first two minutes every 5 seconds, then every 15: well within the platform's 30 questions a minute. */
export const ASK_AGAIN_MS = 5_000
export const ASK_AGAIN_LATER_MS = 15_000
export const ASK_AGAIN_SOON = 24
/** A machine that was just asked to start may still read as stopped for a moment. */
const STARTED_FOR_MS = 60_000

export interface UsesClock {
  now(): number
  after(ms: number, run: () => void): () => void
  /** Nobody looks at the tab: it does not ask. */
  hidden(): boolean
}
const browserClock: UsesClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
  hidden: () => document.hidden,
}

const FIRST: UsesSnapshot = { answer: null, uses: [], asking: true, starting: false, problem: null }

export class UsesStore {
  private snap = FIRST
  private readonly listeners = new Set<() => void>()
  private round = 0
  private again = 0
  private startedAt: number | null = null
  private cancel: (() => void) | null = null

  constructor(
    private readonly client: UsesClient,
    private readonly project: { orgId: string; projectId: string },
    private query: CodeUsesQuery,
    private readonly clock: UsesClock = browserClock,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): UsesSnapshot => this.snap

  private set(next: Partial<UsesSnapshot>): void {
    this.snap = { ...this.snap, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  /** The same question with other filters: what is shown stays until the answer is there. */
  filter = (query: CodeUsesQuery): Promise<void> => {
    this.query = query
    return this.ask()
  }

  /** Asks from the start. What is shown stays until the answer is there; `quiet` is a question nobody pressed for. */
  ask = async (quiet = false): Promise<void> => {
    this.stop()
    const mine = this.round
    this.set(quiet ? {} : { problem: null, asking: true })
    try {
      const answer = this.after(await this.get())
      if (mine !== this.round) return
      this.set({ answer, uses: answer.state === 'answered' ? answer.uses : [], asking: false, problem: null })
      if (answer.state === 'starting' || answer.state === 'building') this.waitFor()
    } catch (error) {
      if (mine !== this.round) return
      const problem = usesProblem(error)
      // While it waits for the machine, a question that did not get through is asked again
      if (quiet && problem.retryable && this.snap.answer) return this.waitFor()
      this.set({ problem, asking: false, answer: null, uses: [] })
    }
  }

  /** The next page. When the graph was built again meanwhile, its places are other ones: from the start. */
  more = async (): Promise<void> => {
    const held = this.snap.answer
    if (held?.state !== 'answered' || this.snap.asking) return
    const mine = ++this.round
    this.set({ asking: true, problem: null })
    try {
      const next = await this.get(this.snap.uses.length)
      if (mine !== this.round) return
      if (next.state !== 'answered' || !sameGraph(held, next)) return await this.ask()
      this.set({ answer: { ...held, more: next.more }, uses: [...this.snap.uses, ...next.uses], asking: false })
    } catch (error) {
      if (mine === this.round) this.set({ asking: false, problem: usesProblem(error) })
    }
  }

  /** Wakes the agent's machine, or has it fetch the repository, and asks until it answers. */
  start = async (): Promise<void> => {
    if (this.snap.starting) return
    this.stop()
    const mine = this.round
    this.set({ starting: true, problem: null })
    try {
      await this.client.call('specs.codeUses.start', { params: this.project })
      if (mine !== this.round) return
      this.startedAt = this.clock.now()
      this.again = 0
      this.set({ starting: false, answer: { state: 'starting' }, uses: [] })
      this.waitFor()
    } catch (error) {
      if (mine === this.round) this.set({ starting: false, problem: usesProblem(error) })
    }
  }

  /** Nothing more is asked, and an answer that is still to come is dropped. */
  stop = (): void => {
    this.round++
    this.cancel?.()
    this.cancel = null
  }

  private get(offset = 0): Promise<CodeUsesAnswer> {
    return this.client.call('specs.codeUses.get', { params: this.project, query: { ...this.query, ...(offset > 0 ? { offset } : {}) } })
  }

  private after(answer: CodeUsesAnswer): CodeUsesAnswer {
    if ((answer.state === 'asleep' || answer.state === 'not_fetched') && this.startedAt !== null && this.clock.now() - this.startedAt < STARTED_FOR_MS) return { state: 'starting' }
    return answer
  }

  private waitFor(): void {
    this.again++
    this.cancel = this.clock.after(this.again <= ASK_AGAIN_SOON ? ASK_AGAIN_MS : ASK_AGAIN_LATER_MS, () => (this.clock.hidden() ? this.waitFor() : void this.ask(true)))
  }
}
