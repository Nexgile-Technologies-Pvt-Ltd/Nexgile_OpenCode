/**
 * What drives a check of a database, an index, a model or a check of texts (RDY-4, docs/agents/check-a-connection.md): one step after the other, waiting
 * while the system is busy or away, writing down what it is about to make, and taking all of it away again.
 */
import { type CheckState, countsOf as countStates } from '@nexgile/agent-connectors/proof'
import type { Apart, Facts, ProofKind, ProofReport, ProofWhy, StepName, StepResult } from './results.ts'

/** Why a step cannot go on now. `busy` and `away` may pass, and the check waits for them. After `sign_in` nothing more is tried. */
export class NotNow extends Error {
  override readonly name = 'NotNow'
  /** `message`: a code, never a sentence of the system: it stands in the report. */
  constructor(readonly why: Extract<ProofWhy, 'busy' | 'away' | 'sign_in'>, message: string, readonly afterMs?: number, readonly words: string | null = null) {
    super(message)
  }
}

export interface Found {
  /** Without it: `differs` when something is apart, else `works`. */
  state?: CheckState
  why?: ProofWhy
  because?: string
  /** For whoever sits in front of it, and not for the report. */
  words?: string | null
  differs?: readonly Apart[]
  facts?: Facts
  /** Without it, the time of the whole step. Null: nothing was asked. */
  ms?: number | null
}

export interface ProofStep {
  step: StepName
  about?: string
  /** Steps that have to work before this one. */
  needs?: readonly StepName[]
  /** Rejects with a `NotNow`, or with what the program does not know. */
  run(signal: AbortSignal): Promise<Found | void>
}

/** Something that the check makes over there: it stands in the journal before it is made. */
export interface MadeThing {
  /** Made by the check, such as `nexgile_check_480213`. */
  name: string
}

export interface ProofPlan {
  kind: ProofKind
  system: string
  title: string
  steps: readonly ProofStep[]
  /** What it says about itself, as soon as a step has heard it. */
  version(): string | null
  /** Whether it might make something. */
  isWhole: boolean
  /** Takes away what has this name, also when it was only begun. One that is not there is no mistake. */
  takeAway?(name: string, signal: AbortSignal): Promise<void>
  close?(): void | Promise<void>
}

export type ProofSaid = { kind: 'begins'; step: StepName; about: string | null } | { kind: 'ends'; result: StepResult; /** Why, in a sentence of the system or of our own. It can name something of the company, and stands nowhere else. */ words?: string } | { kind: 'waits'; why: 'busy' | 'away'; ms: number }

export interface ProofOptions {
  now?(): Date
  /** Ends it after the call that runs. What it has made is taken away. */
  signal?: AbortSignal
  /** Ends it at once. What it has made stays, and stands in the journal. */
  atOnce?: AbortSignal
  tell?(said: ProofSaid): void
  /** Writes down what is there from now on. Nothing is made before it has come back. */
  journal?(made: readonly string[]): Promise<void>
  /** So long it waits altogether for a system that is busy or away. */
  patienceMs?: number
}

const PATIENCE_MS = 10 * 60_000
const WAITS_MS = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000]
/** What was made goes away also when somebody has stopped the check, and nobody waits longer for it. */
const AWAY_WITHIN_MS = 60_000

export class Proof {
  private readonly results: StepResult[] = []
  private readonly made: string[] = []
  private readonly left: string[] = []
  private countMade = 0
  private readonly began: number
  private readonly day: string
  private waitedMs = 0
  private words: string | null = null
  private readonly own = new AbortController()

  constructor(private readonly plan: ProofPlan, private readonly options: ProofOptions = {}) {
    const at = options.now?.() ?? new Date()
    this.began = performance.now()
    this.day = at.toISOString().slice(0, 10)
  }

  /** Before something is made: when it comes back, its name is written down. */
  readonly makes = async (name: string): Promise<void> => {
    this.made.push(name)
    this.countMade++
    await this.writeDown()
  }
  /** It is gone: a step has taken it away itself. */
  readonly isGone = async (name: string): Promise<void> => {
    if (!this.made.includes(name)) return
    this.made.splice(this.made.indexOf(name), 1)
    await this.writeDown()
  }

  /** What could not be taken away is there still, so its name stays, too. */
  private writeDown = async (): Promise<void> => this.options.journal?.([...this.left, ...this.made])

  async run(): Promise<ProofReport> {
    const { steps } = this.plan
    let end: ProofWhy | null = null
    try {
      for (const one of steps) {
        const { step, about = null, needs = [] } = one
        const before = needs.find((name) => !this.works(name))
        if (this.isStopped) end = 'stopped'
        const result = end !== null ? this.notTried(one, end) : before !== undefined ? this.notTried(one, ...this.whyBefore(before)) : (this.options.tell?.({ kind: 'begins', step, about }), await this.tried(one))
        if (result.why === 'sign_in' && result.state === 'not_tried') end = 'sign_in'
        this.results.push(result)
        this.options.tell?.({ kind: 'ends', result, ...(this.words !== null && { words: this.words }) })
        this.words = null
      }
    } finally {
      if (!this.options.atOnce?.aborted) await this.takeAll()
      await this.plan.close?.()
    }
    return this.report()
  }

  /** Only takes away what an earlier check has left. Gives the names that stay. */
  async takesAway(names: readonly string[]): Promise<string[]> {
    this.made.push(...names)
    try {
      await this.takeAll()
    } finally {
      await this.plan.close?.()
    }
    return [...this.left]
  }

  report(): ProofReport {
    const { kind, system, title, isWhole } = this.plan
    return {
      kind, system, title, version: this.plan.version(), day: this.day, ms: Math.round(performance.now() - this.began), isWhole, isStopped: this.isStopped,
      results: [...this.results], made: this.countMade, takenAway: this.countMade - this.made.length - this.left.length, left: [...this.left],
    }
  }

  // --------------------------------------------------------------------------------------------------------------------------------------------

  private get isStopped(): boolean {
    return this.options.signal?.aborted === true || this.options.atOnce?.aborted === true
  }
  private works(step: StepName): boolean {
    const some = this.results.filter((one) => one.step === step)
    return some.length > 0 && some.every(({ state }) => state === 'works')
  }
  /** Something that nobody allowed, or that is not there, is the reason for all that needs it. */
  private whyBefore(step: StepName): [why: ProofWhy, because: string | null] {
    const { state, why } = this.results.find((one) => one.step === step && one.state !== 'works') ?? {}
    return state === 'not_tried' && why ? [why, null] : ['before', step]
  }
  private notTried = ({ step, about }: ProofStep, why: ProofWhy, because: string | null = null): StepResult => ({ step, about: about ?? null, state: 'not_tried', why, because, differs: [], facts: {}, ms: null })

  private async tried(one: ProofStep): Promise<StepResult> {
    const { step, about = null } = one
    const { signal, atOnce, patienceMs = PATIENCE_MS } = this.options
    const both = AbortSignal.any([this.own.signal, ...(signal ? [signal] : []), ...(atOnce ? [atOnce] : [])])
    for (let attempt = 0; ; attempt++) {
      const begun = performance.now()
      try {
        const { state, why = null, because = null, words = null, differs = [], facts = {}, ms } = (await one.run(both)) ?? {}
        this.words = words
        return { step, about, state: state ?? (differs.length > 0 ? 'differs' : why === null ? 'works' : 'not_tried'), why, because, differs: [...differs], facts, ms: ms === undefined ? Math.round(performance.now() - begun) : ms }
      } catch (error) {
        if (this.isStopped) return this.notTried(one, 'stopped')
        if (!(error instanceof NotNow)) throw error
        this.words = error.words
        if (error.why === 'sign_in') return this.notTried(one, 'sign_in', error.message)
        const wait = Math.max(error.afterMs ?? 0, WAITS_MS[Math.min(attempt, WAITS_MS.length - 1)]!)
        if (this.waitedMs + wait > patienceMs) return this.notTried(one, error.why, error.message)
        this.waitedMs += wait
        this.words = null
        this.options.tell?.({ kind: 'waits', why: error.why, ms: wait })
        await waited(wait, both)
      }
    }
  }

  /** The newest goes first. */
  private async takeAll(): Promise<void> {
    // an account that is not let in any more is not let in a moment later either
    let isShutOut = false
    for (const name of this.made.toReversed()) {
      const signal = AbortSignal.any([AbortSignal.timeout(AWAY_WITHIN_MS), ...(this.options.atOnce ? [this.options.atOnce] : [])])
      let isGone = false
      for (let attempt = 0; !isGone && !isShutOut && !signal.aborted; attempt++) {
        isGone = await this.plan.takeAway!(name, signal).then(() => true, (error: unknown) => {
          isShutOut = error instanceof NotNow && error.why === 'sign_in'
          return false
        })
        if (!isGone && !isShutOut) await waited(WAITS_MS[Math.min(attempt, WAITS_MS.length - 1)]!, signal)
      }
      if (this.options.atOnce?.aborted) return
      if (isGone) await this.isGone(name)
      else {
        this.made.splice(this.made.indexOf(name), 1)
        this.left.push(name)
      }
    }
  }
}

/** Comes back when the time is over or somebody has stopped it. */
export const waited = (ms: number, signal: AbortSignal): Promise<void> => {
  if (signal.aborted) return Promise.resolve()
  const { promise, resolve } = Promise.withResolvers<void>()
  const timer = setTimeout(resolve, ms)
  const stop = () => resolve()
  signal.addEventListener('abort', stop, { once: true })
  return promise.finally(() => {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  })
}

/** How many of its steps have which result. The sign-in itself is counted too: it is what somebody looks for first. */
export const countsOf = (results: readonly Pick<StepResult, 'state'>[]): Record<CheckState, number> => countStates(results as never)
