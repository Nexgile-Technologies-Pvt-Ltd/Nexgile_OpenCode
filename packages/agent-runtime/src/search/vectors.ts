/**
 * Whoever makes vectors of texts (#1994): the model on this machine, in a process of its own, or a model of a vendor over the network. The
 * settings name one for the role `embedding` of an area. Texts whose vectors are near to each other say the same, also in other words and in
 * another language.
 */
import type { EmbedKind } from '@nexgile/text-vectors/embedder'
import type { Scale } from './order.ts'

export interface PassageText {
  /** Where it stands: the title of its document and its headings. */
  heading: string
  text: string
}

export interface Made {
  /** In the order of the texts, each with the length 1. Null: the model gives none for this text, however often it is asked. */
  vectors: Array<Float32Array | null>
  /** What the vendor counted. Null: it said nothing, or nobody has to pay. */
  tokens: number | null
}

export interface VectorModel {
  /** Whose model it is, which one, and how long its vectors are. Two vectors are compared only when this is the same. */
  readonly name: string
  /** What a rule about models calls it: the name in the settings, and the model that it is. */
  readonly called: readonly string[]
  /** Nothing that it reads leaves this machine. */
  readonly isHere: boolean
  /** What holds for all that it reads, by the settings of its connection, such as `eu`. */
  readonly labels: readonly string[]
  /** The name of its connection in the settings, for the rules about classes such as PROTECTED. Missing: it has none, and is on this machine. */
  readonly connection?: string
  /** A part that is less like the question than this says something else. Null: nobody has measured it for this model. */
  readonly least: number | null
  /** The same for a single sentence, such as what an agent remembers. Without it, `least`. */
  readonly leastOfSentence?: number
  /** Two sentences that are less like each other than this neither say the same nor contradict each other. Without it, `leastOfSentence`. */
  readonly leastAlike?: number
  /** What its likeness means as a number from 0 to 1. Null: nobody has measured it. */
  readonly scale: Scale | null
  /** Texts in one call, and calls at the same time. */
  readonly atOnce: number
  readonly sideBySide: number
  question(text: string, signal: AbortSignal): Promise<Float32Array | null>
  passages(texts: readonly PassageText[], signal: AbortSignal): Promise<Made>
  /** Gets ready, so that the first question does not wait. */
  warm?(): void
}

export type { EmbedKind }

/** `stopped`: a person holds the area, the connection or the model back. */
export type VectorProblemCode = 'stopped' | 'not_there' | 'away' | 'not_allowed' | 'model_gone' | 'too_many' | 'bad_request' | 'bad_answer' | 'refused'
/** No vectors. The message never holds a text or a key. All of them can pass by themselves, except `bad_request` and `refused`: the model does not want this call. */
export class VectorProblem extends Error {
  override readonly name = 'VectorProblem'
  constructor(
    readonly code: VectorProblemCode,
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message)
  }
}

export const passageText = ({ heading, text }: PassageText): string => (heading === '' ? text : `${heading}\n${text}`)

/** With the length 1, the product of two vectors is their likeness. Null for one without a direction, or with something in it that is no number. */
export function ofLengthOne(numbers: ArrayLike<number>): Float32Array | null {
  let sum = 0
  for (let i = 0; i < numbers.length; i++) sum += numbers[i]! * numbers[i]!
  const length = Math.sqrt(sum)
  if (!Number.isFinite(length) || length < 1e-12) return null
  return Float32Array.from({ length: numbers.length }, (_, i) => numbers[i]! / length)
}
