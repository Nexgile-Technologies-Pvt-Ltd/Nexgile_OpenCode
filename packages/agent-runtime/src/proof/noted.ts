/** What every step of a check notes while it asks: how long its slowest answer took, and what is not as it should be. */
import type { Found, ProofStep } from './proof.ts'
import type { Apart, StepName } from './results.ts'

/** The system said no, with its reason as a word. That is the result of the step. */
export class Refused extends Error {
  /** `words`: a sentence for whoever sits in front of the check. It can name something of the company, so it never comes into the report. */
  constructor(readonly code: string, readonly words: string | null = null) {
    super(code)
  }
}

export class Noted {
  slowest: number | null = null
  readonly differs: Apart[] = []
  constructor(readonly signal: AbortSignal) {}

  /** Asks, and remembers how long that took. */
  protected async timed<T>(work: () => Promise<T>): Promise<T> {
    const begun = performance.now()
    try {
      return await work()
    } finally {
      this.slowest = Math.max(this.slowest ?? 0, Math.round(performance.now() - begun))
    }
  }
  apart(what: Apart['what'], at: string | null, ours: string, theirs: string): void {
    this.differs.push({ what, at, ours, theirs })
  }
}

export type StepOf<Asking extends Noted, Name extends StepName = StepName> = (step: Name, work: (asking: Asking) => Promise<Found | void>, more?: Partial<Pick<ProofStep, 'about' | 'needs'>>) => ProofStep
/** A step that asks. What the system refuses is its result. */
export const stepsWith = <Asking extends Noted, Name extends StepName>(begin: (signal: AbortSignal) => Asking): StepOf<Asking, Name> => (step, work, more = {}) => ({
  step, needs: ['sign_in'], ...more,
  async run(signal) {
    const asking = begin(signal)
    try {
      return { differs: asking.differs, ms: asking.slowest, ...(await work(asking)), ...(asking.slowest !== null && { ms: asking.slowest }) }
    } catch (error) {
      if (error instanceof Refused) return { state: 'refused', because: error.code, words: error.words, ms: asking.slowest }
      throw error
    }
  },
})
/** One that is not tried here, and why. */
export const notTried = (step: StepName, why: NonNullable<Found['why']>, needs: readonly StepName[] = ['sign_in']): ProofStep => ({ step, needs, run: () => Promise.resolve({ why, ms: null }) })
