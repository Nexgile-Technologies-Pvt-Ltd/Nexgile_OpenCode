/**
 * Several helpers of a team can have the same question for a person at the same time (TMS-1). The person is asked once, and all of them get
 * the answer.
 */
import type { DurableContext } from '../contracts/index.ts'
import { RECORD_OPTIONS } from './steps.ts'

interface Answer {
  promise: Promise<unknown>
  resolve(value: unknown): void
  reject(error: unknown): void
}

export class SameQuestions {
  private readonly answers = new Map<string, Answer>()

  /** `key`: that of the step whose helpers these are. */
  constructor(
    private readonly ctx: DurableContext,
    private readonly key: string,
  ) {}

  /**
   * `about` is a digest of the question, and `key` that of the call that has it. Which call asks is kept: after a restart the helpers can come
   * here in another order, and the wait for the answer belongs to the one that began it.
   */
  async ask<T>(about: string, key: string, ask: () => Promise<T>): Promise<T> {
    const asker = await this.ctx.step(`${this.key}/same-question/${about}`, async () => key, RECORD_OPTIONS)
    const answer = this.answerTo(about)
    if (asker === key) ask().then(answer.resolve, answer.reject)
    return answer.promise as Promise<T>
  }

  private answerTo(about: string): Answer {
    let answer = this.answers.get(about)
    if (!answer) {
      answer = Promise.withResolvers<unknown>()
      // nobody may be there to hear of an error yet
      answer.promise.catch(() => undefined)
      this.answers.set(about, answer)
    }
    return answer
  }
}
