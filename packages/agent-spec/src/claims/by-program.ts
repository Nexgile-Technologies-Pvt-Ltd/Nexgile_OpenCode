/**
 * What a program alone can say about the sentences of an answer (SAF-5): which number, day or name no source says, and which value stands in a source just
 * so. The others are `unknown` until a model has compared what they mean (`packages/agent-runtime/src/claims`). Studio's server has no model, so what
 * its page shows ends here.
 */
import { type Claim, claimsOf, type NumberedPassage, ReadIndex, type ReadSource } from './hold.ts'
import type { Share } from './score.ts'
import type { AnswerText } from './texts.ts'

export interface HeldClaim {
  field: string
  /** Its place in the text. */
  start: number
  end: number
  text: string
  /** `none`: no source says it. `nothing`: it claims nothing. `unknown`: nobody could be asked. */
  is: 'held' | 'none' | 'nothing' | 'unknown'
  /** The passages that say it, by their numbers in `passages`. Of a sentence with no source: those that say something else about it. */
  by: number[]
  /** What the sources say instead, in the words of the model. Empty: it named nothing, or the sentence has a source. */
  says: string
  /** What of it no source says, such as "5 days": a program has found it. */
  missing: string[]
}

export interface HeldAnswer {
  claims: HeldClaim[]
  /** `unknown` sentences claim something, and nobody holds them. */
  share: Share
  /** Why the model gave no answer. Null: it did, or nobody had to ask it. */
  problem: string | null
  /** Those that are named, by their numbers. */
  passages: Map<number, NumberedPassage>
}

export interface HeldByProgram {
  claims: HeldClaim[]
  /** Beside `claims`, with the numbers and the names in each. */
  read: Claim[]
  index: ReadIndex
}

export function heldByProgram(texts: readonly AnswerText[], sources: readonly ReadSource[]): HeldByProgram {
  const index = new ReadIndex(sources)
  const all = texts.flatMap(({ field, text }) => claimsOf(text).map((claim) => ({ field, claim, missing: index.missing(claim) })))
  const claims: HeldClaim[] = all.map(({ field, claim: { start, end, text, isCourtesy }, missing }) => ({ field, start, end, text, is: missing.length > 0 ? 'none' : isCourtesy ? 'nothing' : 'unknown', by: [], says: '', missing }))
  // a name or a number that stands alone in its field, just as a source has it
  const often = Map.groupBy(all, ({ field }) => field)
  for (const [at, { field, claim }] of all.entries()) {
    if (claims[at]!.is !== 'unknown' || field === '' || often.get(field)!.length > 1) continue
    const by = index.quoting(claim)
    if (by && by.length > 0) Object.assign(claims[at]!, { is: 'held', by: by.slice(0, 1) })
  }
  // whoever has read nothing can have nothing from there
  if (index.passages.length === 0) for (const one of claims) if (one.is === 'unknown') one.is = 'none'
  return { claims, read: all.map(({ claim }) => claim), index }
}

/** `problem`: why sentences are left that nobody has compared. */
export function asHeldAnswer({ claims, index }: Pick<HeldByProgram, 'claims' | 'index'>, problem: string | null): HeldAnswer {
  const share = { claims: claims.filter(({ is }) => is !== 'nothing').length, held: claims.filter(({ is }) => is === 'held').length }
  const named = new Set(claims.flatMap(({ by }) => by))
  return { claims, share, problem, passages: new Map(index.passages.filter(({ number }) => named.has(number)).map((one) => [one.number, one])) }
}
