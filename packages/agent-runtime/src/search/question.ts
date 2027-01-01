/** The vector of a question (#1994), for everybody who searches by meaning: in documents, and in what agents remember. It comes in time or not at all. */
import type { Clock, Json } from '../contracts/index.ts'
import { timeLimit } from '../engine/time-limit.ts'
import { type VectorModel, VectorProblem } from './vectors.ts'

/** A question that has no vector by then is answered by its words. */
const QUESTION_WITHIN_MS = 5_000
const LATE_IS_AWAY = 3
const QUESTIONS_KEPT = 200

/** The model does not answer, or not in time, a person has stopped it, the rules of the area keep this question from it, or it gave nothing for this question. */
export type NoVector = 'away' | 'stopped' | 'late' | 'kept' | 'no_vector'

/** For whom a text goes to a model. */
export interface Asker {
  areaId: string
  /** The digest of the release whose run asks: what the package keeps from its models does not go to those of the search either. */
  forRelease?: string
}

export interface QuestionVectorsParts {
  clock: Clock
  /** What of a text may go to a model over the network, by the rules of the area. Null: nothing of it. */
  forVendor<T extends Json>(areaId: string, what: T, model: Pick<VectorModel, 'name' | 'labels' | 'called' | 'connection'>, release?: string): Promise<T | null>
  /** Tests: less patience with a model. */
  withinMs?: number
}

export class QuestionVectors {
  private readonly questions = new Map<string, { vector: Float32Array; ms: number }>()
  /** How often in a row the model of an area came too late. */
  private readonly late = new Map<string, number>()

  constructor(private readonly parts: QuestionVectorsParts) {}

  /** `savedMs`: so long the model took for a vector that is known already. */
  async of({ areaId, forRelease }: Asker, model: VectorModel, question: string, signal?: AbortSignal): Promise<{ vector: Float32Array; savedMs: number } | { without: NoVector; why: string }> {
    let text: string | null = question
    try {
      if (!model.isHere) text = await this.parts.forVendor(areaId, question, model, forRelease)
    } catch (err) {
      if (!(err instanceof VectorProblem)) throw err
      return { without: 'away', why: err.message }
    }
    if (text === null) return { without: 'kept', why: '' }
    const key = `${model.name} ${text}`
    const known = this.questions.get(key)
    if (known) {
      this.questions.delete(key)
      this.questions.set(key, known)
      return { vector: known.vector, savedMs: known.ms }
    }
    const { withinMs: within = QUESTION_WITHIN_MS } = this.parts
    const begun = performance.now()
    const over = new AbortController()
    const late = timeLimit(this.parts.clock, within, over.signal).then(() => 'late' as const, () => 'late' as const)
    const asked = model.question(text, over.signal).then(
      (vector) => {
        // one that comes too late is there for the next time
        if (vector) this.questions.set(key, { vector, ms: performance.now() - begun })
        if (this.questions.size > QUESTIONS_KEPT) this.questions.delete(this.questions.keys().next().value!)
        return vector ? { vector, savedMs: 0 } : ({ without: 'no_vector', why: '' } as const)
      },
      // a question that it does not take says nothing about the next one
      (err: unknown) => (err instanceof VectorProblem ? { without: err.code === 'bad_request' ? ('no_vector' as const) : err.code === 'stopped' ? err.code : ('away' as const), why: err.message } : { without: 'away' as const, why: 'The model did not answer.' }),
    )
    const stopped = signal ? new Promise<never>((_, reject) => (signal.aborted ? reject(signal.reason as Error) : signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))) : null
    try {
      const got = await Promise.race([asked, late, ...(stopped ? [stopped] : [])])
      if (got !== 'late') {
        this.late.delete(areaId)
        return got
      }
      const times = (this.late.get(areaId) ?? 0) + 1
      this.late.set(areaId, times)
      // one can be late on a busy machine. One that always is, is not there, and then somebody has to look at it
      return { without: times < LATE_IS_AWAY ? 'late' : 'away', why: `The model gave no vector within ${within / 1000} seconds.` }
    } finally {
      // a model over the network need not go on for nobody; the one on this machine comes to its end, and its vector is kept
      over.abort()
    }
  }
}
