/** The vectors of what knowledge bases say about themselves (KNW-8). They are made once and kept for as long as this program runs, so a question waits for them once at the most. */
import { createHash } from 'node:crypto'
import { OF_NO_CASE, withTextsOf } from '../../classes/index.ts'
import type { Json } from '../../contracts/index.ts'
import { timeLimit } from '../../engine/time-limit.ts'
import type { Asker, NoVector, VectorModel } from '../../search/index.ts'
import { VectorProblem } from '../../search/vectors.ts'
import type { Clock } from '../../contracts/index.ts'
import { type AboutBase, sentencesOf } from './choose.ts'

/** A question that waits longer goes to all bases. The vectors come all the same, and are there for the next one. */
const WITHIN_MS = 3_000
const MAKE_WITHIN_MS = 60_000
const KEPT = 5_000

export interface CardVectorsParts {
  clock: Clock
  /** What of a text may go to a model over the network, by the rules of the area. Null: nothing of it. */
  forVendor<T extends Json>(areaId: string, what: T, model: Pick<VectorModel, 'name' | 'labels' | 'called' | 'connection'>, release?: string): Promise<T | null>
  /** Tests: less patience. */
  withinMs?: number
}
type Made = { vector: Float32Array | null } | { without: NoVector }

export class CardVectors {
  private readonly kept = new Map<string, Promise<Made>>()

  constructor(private readonly parts: CardVectorsParts) {}

  /** By the name of each base: a vector for each of its sentences. Null for one that has none. */
  async of(asker: Asker, model: VectorModel, bases: readonly AboutBase[], signal?: AbortSignal): Promise<ReadonlyMap<string, Array<Float32Array | null>> | { without: NoVector }> {
    const sentences = bases.map((base) => ({ base: base.id, texts: sentencesOf(base) }))
    // what a package keeps from its models is taken out of these texts too, so they are other ones for it
    const keyOf = (text: string): string => createHash('sha256').update(JSON.stringify([model.name, model.isHere ? null : [asker.areaId, asker.forRelease ?? null], text])).digest('base64url')
    const missing = [...new Set(sentences.flatMap(({ texts }) => texts))].filter((text) => !this.kept.has(keyOf(text)))
    for (let at = 0; at < missing.length; at += model.atOnce) this.make(asker, model, missing.slice(at, at + model.atOnce), keyOf)
    const wanted = Promise.all(sentences.map(async ({ base, texts }) => ({ base, made: await Promise.all(texts.map((text) => this.take(keyOf(text)))) })))
    const over = new AbortController()
    const late = timeLimit(this.parts.clock, this.parts.withinMs ?? WITHIN_MS, over.signal).then(() => 'late' as const, () => 'late' as const)
    const stopped = signal ? new Promise<never>((_, reject) => (signal.aborted ? reject(signal.reason as Error) : signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))) : null
    try {
      const got = await Promise.race([wanted, late, ...(stopped ? [stopped] : [])])
      if (got === 'late') return { without: 'late' }
      const without = got.flatMap(({ made }) => made).find((one) => 'without' in one)
      return without && 'without' in without ? without : new Map(got.map(({ base, made }) => [base, made.map((one) => ('vector' in one ? one.vector : null))]))
    } finally {
      over.abort()
    }
  }

  private take(key: string): Promise<Made> {
    const one = this.kept.get(key) ?? Promise.resolve<Made>({ without: 'away' })
    if (this.kept.delete(key)) this.kept.set(key, one)
    return one
  }

  /** One call for these. It goes on when nobody waits any more. What could not be had is asked for again the next time. */
  private make({ areaId, forRelease }: Asker, model: VectorModel, texts: readonly string[], keyOf: (text: string) => string): void {
    const all = (async (): Promise<Made[]> => {
      try {
        const may = model.isHere ? [...texts] : await withTextsOf(OF_NO_CASE, () => this.parts.forVendor(areaId, [...texts], model, forRelease))
        if (may === null) return texts.map(() => ({ without: 'kept' }))
        const { vectors } = await model.passages(may.map((text) => ({ heading: '', text })), AbortSignal.timeout(MAKE_WITHIN_MS))
        return texts.map((_, at) => ({ vector: vectors[at] ?? null }))
      } catch (err) {
        if (!(err instanceof VectorProblem) && !(err instanceof Error)) throw err
        return texts.map(() => ({ without: err instanceof VectorProblem && err.code === 'stopped' ? err.code : 'away' }))
      }
    })()
    texts.forEach((text, at) => {
      const key = keyOf(text)
      const one = all.then((made) => made[at]!)
      this.kept.set(key, one)
      void one.then((made) => 'without' in made && this.kept.get(key) === one && this.kept.delete(key))
    })
    while (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!)
  }
}
