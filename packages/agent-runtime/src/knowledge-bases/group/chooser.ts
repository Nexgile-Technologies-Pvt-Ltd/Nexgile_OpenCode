/**
 * The step before the search in several knowledge bases (KNW-8): which of them are asked for this question.
 *
 * - Four or fewer are all asked, and nobody has to choose. Of more, four are asked, and of a large group up to eight.
 * - By their meaning: what each base says about itself is compared with the question, as parts of documents are. By a model: it reads the same and names them.
 *   When it names fewer than four, the nearest others by their meaning are asked too: one that is asked in vain costs little.
 * - Whatever is missing for that, all of them are asked up to a limit, and the answer says why. So a group never finds less because a model is away.
 */
import type { NoVector, QuestionVectors, VectorModel } from '../../search/index.ts'
import type { Choosing } from '../../store/index.ts'
import type { NotDrafted } from '../drafts.ts'
import type { ChoosesByModel } from './by-model.ts'
import type { CardVectors } from './cards.ts'
import { type AboutBase, ALL_ASKED, askedOf, type Fit, fitsOf, MOST_AT_ONCE } from './choose.ts'

/** Why nothing could say which bases fit: no model compares the meaning or chooses here, it is away or late, the rules keep the question from it, or its money of the day is used up. */
export type NotChosen = 'no_model' | NoVector | NotDrafted

export interface ChosenBases {
  /** `all`: every base that this one may search, or as many as are asked at once. */
  by: 'all' | 'meaning' | 'model'
  /** With `all`: why nobody has chosen. Null: there are no more than are asked anyway. */
  why: NotChosen | null
  /** The model that has chosen. */
  model: string | null
  /** The best first. */
  asked: Fit[]
  left: Fit[]
  ms: number
  /** So long the model took for the vector of a question that it had already. The first question with these words waits so much longer. Null: no vector was needed. */
  savedMs: number | null
}

export interface ChooserParts {
  /** The model that makes the vectors of an area. Null: there is none. */
  modelOf(areaId: string): VectorModel | null
  questions: Pick<QuestionVectors, 'of'>
  cards: Pick<CardVectors, 'of'>
  /** Left out: no model chooses here. */
  byModel?: Pick<ChoosesByModel, 'choose'>
  /** For the log. Never a word of the question. */
  onNotChosen?(areaId: string, why: NotChosen): void
}
export interface ToChoose {
  areaId: string
  question: string
  bases: readonly AboutBase[]
  choosing: Pick<Choosing, 'by' | 'mostUsd'>
  day: string
  forRelease?: string
  signal?: AbortSignal
}

export class BaseChooser {
  constructor(private readonly parts: ChooserParts) {}

  async choose(asked: ToChoose): Promise<ChosenBases> {
    const begun = performance.now()
    const { areaId, bases, choosing, question } = asked
    const done = (chosen: Omit<ChosenBases, 'ms'>): ChosenBases => ({ ...chosen, ms: performance.now() - begun })
    const unknown = (some: readonly string[]): Fit[] => some.map((base) => ({ base, score: null }))
    if (bases.length <= ALL_ASKED) return done({ by: 'all', why: null, model: null, asked: unknown(bases.map(({ id }) => id)), left: [], savedMs: null })

    const got = choosing.by === 'model' ? await this.byModel(asked) : await this.byMeaning(asked)
    if (!('asked' in got)) {
      this.parts.onNotChosen?.(areaId, got.why)
      // its words are enough to say which ones are left out when there are more than are asked at once
      const all = fitsOf(question, bases, null, null)
      const left = all.slice(MOST_AT_ONCE)
      const first = all.slice(0, MOST_AT_ONCE)
      return done({ by: 'all', why: got.why, model: null, asked: left.length === 0 ? unknown(first.map(({ base }) => base)) : first, left, savedMs: null })
    }
    return done(got)
  }

  private async byModel(asked: ToChoose): Promise<Omit<ChosenBases, 'ms'> | { why: NotChosen }> {
    const { choosing, signal, bases, ...rest } = asked
    const got = this.parts.byModel ? await untilEnded(this.parts.byModel.choose({ ...rest, bases, mostUsd: choosing.mostUsd }), signal) : { without: 'no_model' as const }
    if ('without' in got) return { why: got.without }
    // it says that none fits. The nearest ones by their meaning are asked all the same: it has seen the descriptions and not the documents
    if (got.bases.length === 0) return this.byMeaning(asked)
    const others = bases.filter(({ id }) => !got.bases.includes(id))
    const near = got.bases.length < ALL_ASKED ? await this.byMeaning({ ...asked, bases: others }) : null
    const left = near && 'asked' in near ? [...near.asked, ...near.left] : others.map(({ id }): Fit => ({ base: id, score: null }))
    const more = near && 'asked' in near ? ALL_ASKED - got.bases.length : 0
    return { by: 'model', why: null, model: got.model, asked: [...got.bases.map((base) => ({ base, score: null })), ...left.slice(0, more)], left: left.slice(more), savedMs: near && 'asked' in near ? near.savedMs : null }
  }

  private async byMeaning({ areaId, forRelease, question, bases, signal }: ToChoose): Promise<Omit<ChosenBases, 'ms'> | { why: NotChosen }> {
    const { modelOf, questions, cards } = this.parts
    const model = modelOf(areaId)
    if (!model) return { why: 'no_model' }
    const asker = { areaId, ...(forRelease !== undefined && { forRelease }) }
    const [asked, made] = await Promise.all([questions.of(asker, model, question, signal), cards.of(asker, model, bases, signal)])
    if ('without' in asked) return { why: asked.without }
    if ('without' in made) return { why: made.without }
    const likeness = (base: string) => (made.get(base) ?? []).map((vector) => (vector === null ? null : product(vector, asked.vector)))
    const fits = fitsOf(question, bases, likeness, model.scale)
    return { by: 'meaning', why: null, model: model.name, asked: fits.slice(0, askedOf(bases.length)), left: fits.slice(askedOf(bases.length)), savedMs: asked.savedMs }
  }
}

function product(one: Float32Array, other: Float32Array): number {
  let sum = 0
  for (let i = 0; i < Math.min(one.length, other.length); i++) sum += one[i]! * other[i]!
  return sum
}
/** The model goes on for the next one who asks the same; whoever has ended this search does not wait for it. */
function untilEnded<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const end = () => reject(signal.reason as Error)
    signal.addEventListener('abort', end, { once: true })
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', end))
  })
}
