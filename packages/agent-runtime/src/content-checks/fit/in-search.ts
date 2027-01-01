/** The search by meaning of an area as the one who says to which topics a text belongs (GRD-5). What the area hides from the model of its search is hidden here too. */
import type { AllowedTopic } from '@nexgile/agent-spec/content-rules'
import type { Asker, QuestionVectors } from '../../search/question.ts'
import { type VectorModel, VectorProblem } from '../../search/vectors.ts'
import { ByMeaning, type VectorOf } from './by-meaning.ts'
import type { Judged } from './question.ts'
import type { SaidBefore } from './talk.ts'

export interface TopicsInSearchParts {
  /** The model for the search by meaning. Null: the area has none, or its rules do not allow it. */
  modelOf(areaId: string): VectorModel | null
  questions: Pick<QuestionVectors, 'of'>
}

/** Not a problem of the text: the model does not answer now. */
class Away extends Error {}
/** Nor this: a person holds the model back. */
class Stopped extends Error {}
class Kept extends Error {}

export class TopicsInSearch {
  private readonly byMeaning = new ByMeaning()

  constructor(private readonly parts: TopicsInSearchParts) {}

  has(areaId: string): boolean {
    return this.parts.modelOf(areaId) !== null
  }

  async judge(of: Asker, topics: readonly AllowedTopic[], before: readonly SaidBefore[], text: string, signal: AbortSignal): Promise<Judged | { problem: 'away' | 'stopped' | 'kept' | 'no_vector' }> {
    const model = this.parts.modelOf(of.areaId)
    if (model === null) return { problem: 'away' }
    const vectorOf: VectorOf = async (words) => {
      const got = await this.parts.questions.of(of, model, words, signal)
      if ('vector' in got) return got.vector
      if (got.without === 'kept') throw new Kept()
      if (got.without === 'no_vector') return null
      throw got.without === 'stopped' ? new Stopped() : new Away()
    }
    try {
      // the text first: when the rules of the area keep it from this model, the model hears nothing at all
      if ((await vectorOf(text)) === null) return { problem: 'no_vector' }
      return (await this.byMeaning.judge(model, topics, before, text, vectorOf, signal)) ?? { problem: 'no_vector' }
    } catch (error) {
      if (error instanceof Kept) return { problem: 'kept' }
      if (error instanceof Stopped) return { problem: 'stopped' }
      if (error instanceof Away) return { problem: 'away' }
      if (error instanceof VectorProblem) return { problem: error.code === 'bad_request' ? 'no_vector' : error.code === 'stopped' ? error.code : 'away' }
      throw error
    }
  }
}
