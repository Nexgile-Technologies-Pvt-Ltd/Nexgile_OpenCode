/** What people say while an agent works on its plan (FLW-7), as the step hears it. `stored-talk.ts` reads it from the record. */
import { besideTheStep } from '../engine/step-at-work.ts'
import { pause } from '../clock/index.ts'
import type { Clock, RunEvent, RunScope } from '../contracts/index.ts'
import type { StepEnds } from '../agent-step/index.ts'

/** Something that a person has said. `number`: of its event in the run. */
export type SaidByPerson = { number: number; kind: 'told'; words: string } | { number: number; kind: 'stopped'; worker: string }

export interface PlanTalk {
  /**
   * What people have said about this step after the event `after`, the oldest first. `last`: up to this event everything was looked at.
   *
   * - Repeat: the same, and what came since.
   * - Restart: the same.
   * - Cancel: still answers.
   */
  heard(scope: RunScope, step: string, after: number): Promise<{ said: SaidByPerson[]; last: number }>
  /**
   * Writes that nobody works on the plan any more. From then on a person can say nothing to it. False: somebody has said something after `after`
   * that nobody has read yet, and nothing was written.
   *
   * - Repeat: written once, and true again.
   * - Restart: it is there, or it is not.
   * - Cancel: a run that is over takes no event, so it rejects.
   */
  end(scope: RunScope, ended: { agent: string; after: number; event: Extract<RunEvent, { type: 'plan.ended' }> }): Promise<boolean>
}

/** So often the step asks whether a person has stopped one of its workers. */
const EVERY_MS = 1_000

/** Hears what people say while one step works on its plan. */
export class Listener {
  /** Everything up to this event was heard. */
  private last = 0
  private readonly told: Array<{ number: number; words: string }> = []
  private readonly ended = new Map<string, AbortController>()
  private asking: Promise<void> | null = null
  /** Calls to a model that are running, of all workers. */
  private calls = 0
  private done = new AbortController()

  constructor(
    private readonly talk: PlanTalk | undefined,
    private readonly scope: RunScope,
    private readonly step: string,
    private readonly clock: Clock,
    private readonly isAway: (error: unknown) => boolean,
  ) {}

  /** Asks now. Several at the same moment ask once. */
  look(): Promise<void> {
    this.asking ??= this.ask().finally(() => (this.asking = null))
    return this.asking
  }
  private async ask(): Promise<void> {
    if (!this.talk) return
    const { said, last } = await this.talk.heard(this.scope, this.step, this.last)
    this.last = last
    for (const one of said) {
      if (one.kind === 'told') this.told.push({ number: one.number, words: one.words })
      else this.endOf(one.worker).abort(new Error('A person has stopped this worker'))
    }
  }

  /** The words that came after the event `after`. Look before. */
  wordsAfter(after: number): Array<{ number: number; words: string }> {
    return this.told.filter(({ number }) => number > after)
  }

  /** For the agent step of one worker. A database that is away for a moment stops nobody: the next look finds the same. */
  endsOf(worker: string): StepEnds {
    return {
      signal: this.endOf(worker).signal,
      look: async () => {
        try {
          await this.look()
        } catch (error) {
          if (!this.isAway(error)) throw error
        }
      },
      during: (call) => this.during(call),
    }
  }
  private endOf(worker: string): AbortController {
    let end = this.ended.get(worker)
    if (!end) this.ended.set(worker, (end = new AbortController()))
    return end
  }

  /**
   * Looks again and again while a call runs, so that it ends too, and only then: a run that waits for a person leaves the memory, and a program can
   * be told to stop. What began here would never hear of either.
   */
  private async during<T>(call: () => Promise<T>): Promise<T> {
    if (!this.talk) return call()
    if (++this.calls === 1) this.watch((this.done = new AbortController()).signal)
    try {
      return await call()
    } finally {
      if (--this.calls === 0) this.done.abort(new Error('No call is running'))
    }
  }
  private watch(done: AbortSignal): void {
    void besideTheStep(async () => {
      while (!done.aborted) {
        await pause(this.clock, EVERY_MS, done)
        // what it did not hear now, it hears the next time
        await this.look().catch(() => {})
      }
    }).catch(() => {})
  }
}
