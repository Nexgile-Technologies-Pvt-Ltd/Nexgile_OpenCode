/**
 * A question that the code graph of the project's agent answers (DBR-4, DBR-2, DBR-8), without React: it is asked when it opens,
 * and again by itself while the agent's machine starts or builds its first graph. Nothing but **Start** wakes the machine.
 */
import type { BatchJobsCode, CodeUsesAnswer, ConfigTableCandidates, FeatureFlagReads, PlatformClient, UnusedCodeLooked } from '@nexgile/platform-client'
import type { SpecsProblem } from '../specs-errors'
import { usesProblem } from './model'

export type GraphClient = Pick<PlatformClient, 'call'>
type GraphAnswer = CodeUsesAnswer | ConfigTableCandidates | FeatureFlagReads | UnusedCodeLooked | BatchJobsCode

export interface GraphSnapshot<A extends GraphAnswer> {
  /** Null while the first answer is on its way, and when it was refused (`problem`). */
  answer: A | null
  /** The question, or more of its answer, is on its way, asked by the person. */
  asking: boolean
  /** **Start** is on its way. */
  starting: boolean
  /** Why the last question or start was refused. */
  problem: SpecsProblem | null
}

/** The first two minutes every 5 seconds, then every 15: well within the platform's 30 questions a minute. */
export const ASK_AGAIN_MS = 5_000
export const ASK_AGAIN_LATER_MS = 15_000
export const ASK_AGAIN_SOON = 24
/** A machine that was just asked to start may still read as stopped for a moment. */
const STARTED_FOR_MS = 60_000
/** A machine that has just started is busy: so many answers in a row may come too late before the page says so. */
const LATE_ANSWERS = 3

export interface UsesClock {
  now(): number
  after(ms: number, run: () => void): () => void
  /** Nobody looks at the tab: it does not ask. */
  hidden(): boolean
}
export const browserClock: UsesClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
  hidden: () => document.hidden,
}

export const FIRST_LOOK = { answer: null, asking: true, starting: false, problem: null }

export abstract class GraphQuestion<A extends GraphAnswer, S extends GraphSnapshot<A> = GraphSnapshot<A>> {
  private readonly listeners = new Set<() => void>()
  /** Counts the questions: an answer to an older one is dropped. */
  protected round = 0
  private again = 0
  private late = 0
  private startedAt: number | null = null
  private cancel: (() => void) | null = null

  constructor(
    protected readonly client: GraphClient,
    protected readonly project: { orgId: string; projectId: string },
    private readonly clock: UsesClock,
    protected snap: S,
  ) {}

  protected abstract get(): Promise<A>
  /** What an answer shows; null: none. */
  protected abstract shown(answer: A | null): Partial<S>

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): S => this.snap

  protected set(next: Partial<GraphSnapshot<A>>, shown: Partial<S> = {}): void {
    this.snap = { ...this.snap, ...next, ...shown }
    for (const listener of [...this.listeners]) listener()
  }

  /** Asks from the start. What is shown stays until the answer is there; `quiet` is a question nobody pressed for. */
  ask = async (quiet = false): Promise<void> => {
    this.stop()
    const mine = this.round
    this.set(quiet ? {} : { problem: null, asking: true })
    try {
      const answer = this.after(await this.get())
      if (mine !== this.round) return
      this.late = quiet && answer.state === 'unavailable' && answer.reason === 'timeout' ? this.late + 1 : 0
      if (this.late > 0 && this.late <= LATE_ANSWERS) return this.waitFor()
      // The machine still looks: for the person it is one question, and nothing of it is refused
      if (answer.state === 'looking') {
        this.set({ asking: true, problem: null }, this.shown(null))
        return this.waitFor()
      }
      this.set({ asking: false, problem: null }, this.shown(answer))
      if (answer.state === 'starting' || answer.state === 'building') this.waitFor()
    } catch (error) {
      if (mine !== this.round) return
      const problem = usesProblem(error)
      // While it waits for the machine, a question that did not get through is asked again
      if (quiet && problem.retryable && (this.snap.answer || this.snap.asking)) return this.waitFor()
      this.set({ problem, asking: false }, this.shown(null))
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
      this.set({ starting: false }, this.shown({ state: 'starting' } as A))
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

  private after(answer: A): A {
    if ((answer.state === 'asleep' || answer.state === 'not_fetched') && this.startedAt !== null && this.clock.now() - this.startedAt < STARTED_FOR_MS) return { state: 'starting' } as A
    return answer
  }

  private waitFor(): void {
    this.again++
    this.cancel = this.clock.after(this.again <= ASK_AGAIN_SOON ? ASK_AGAIN_MS : ASK_AGAIN_LATER_MS, () => (this.clock.hidden() ? this.waitFor() : void this.ask(true)))
  }
}
