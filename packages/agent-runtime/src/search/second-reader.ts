/** A second model reads the best parts again, each together with the question, and says how well it answers. It comes in time or not at all. */
import { highestClass } from '@nexgile/agent-spec/classes'
import { Finder, wordsOf } from '@nexgile/agent-spec/documents'
import { whoseTexts, withTextsOf } from '../classes/index.ts'
import type { Clock, Json } from '../contracts/index.ts'
import { timeLimit } from '../engine/time-limit.ts'
import type { FoundDocumentRow } from '../store/index.ts'
import type { VectorModels } from './models.ts'
import type { Asker } from './question.ts'
import { pieceFor } from './sorting.ts'
import { type VectorModel, VectorProblem } from './vectors.ts'

/** So long whoever tries it waits for the model that sorts: on this machine it is in the memory after some seconds. */
const TRY_WITHIN_MS = 10_000

/** Why the first order holds although a second model was asked for: there is none, it does not answer, or not in time, a person has stopped it, or the rules of the area keep this from it. */
export type NotSorted = 'no_model' | 'away' | 'stopped' | 'late' | 'kept'
export type ReadAgain = { scores: number[]; model: string } | { why: NotSorted }

/** `of`: the document in which it stands. */
export interface ToRead {
  place: string
  text: string
  of?: Pick<FoundDocumentRow, 'class'>
}

export interface SecondReaderParts {
  clock: Clock
  models: Pick<VectorModels, 'sorting'>
  /** What of a text, or of several together, may go to a model over the network. Null: nothing of it. */
  forVendor<T extends Json>(areaId: string, what: T, model: Pick<VectorModel, 'name' | 'labels' | 'called' | 'connection'>, release?: string): Promise<T | null>
  onNotSorted?(areaId: string, why: NotSorted, details: string): void
  /** Tests: less patience with a model. */
  withinMs?: number
}

export class SecondReader {
  constructor(private readonly parts: SecondReaderParts) {}

  /** `isTry`: somebody waits for it on a page, and rather a little longer. */
  async read({ areaId, forRelease }: Asker, question: string, hits: ReadonlyArray<ToRead>, isTry: boolean, signal?: AbortSignal): Promise<ReadAgain> {
    const not = (why: NotSorted, details: string): ReadAgain => {
      this.parts.onNotSorted?.(areaId, why, details)
      return { why }
    }
    const model = this.parts.models.sorting(areaId)
    if (!model) return not('no_model', '')
    const words = new Finder(wordsOf(question))
    const texts = hits.slice(0, model.reads).map(({ place, text }) => {
      const heading = place === '' ? '' : `${place}\n`
      return heading + (model.letters === null ? text : pieceFor(words, text, Math.max(model.letters / 2, model.letters - heading.length)))
    })
    // the documents can have a higher class than the case that asks
    const ofClass = highestClass([whoseTexts().ofClass, ...hits.map(({ of }) => of?.class)])
    const within = this.parts.withinMs ?? (isTry ? Math.max(TRY_WITHIN_MS, model.withinMs) : model.withinMs)
    const over = new AbortController()
    const late = timeLimit(this.parts.clock, within, over.signal).then(() => 'late' as const, () => 'late' as const)
    const asked = async (): Promise<{ scores: number[]; model: string } | { why: NotSorted; details: string }> => {
      try {
        // one look at all of it: what the rules of the area hide in one of the texts is hidden, and what they refuse is not sent
        const may = model.isHere ? { question, texts } : await withTextsOf({ ...whoseTexts(), ...(ofClass && { ofClass }) }, () => this.parts.forVendor(areaId, { question, texts }, model, forRelease))
        if (may === null) return { why: 'kept', details: '' }
        return { scores: await model.scores(may.question, may.texts, over.signal), model: model.name }
      } catch (err) {
        if (err instanceof VectorProblem) return { why: err.code === 'stopped' ? err.code : 'away', details: err.message }
        return { why: 'away', details: over.signal.aborted ? 'It was ended.' : `The model "${model.name}" did not answer.` }
      }
    }
    const stopped = signal ? new Promise<never>((_, reject) => (signal.aborted ? reject(signal.reason as Error) : signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))) : null
    try {
      const got = await Promise.race([asked(), late, ...(stopped ? [stopped] : [])])
      if (got === 'late') return not('late', `The model "${model.name}" gave no order within ${within / 1000} seconds.`)
      return 'why' in got ? not(got.why, got.details) : got
    } finally {
      over.abort()
    }
  }
}
