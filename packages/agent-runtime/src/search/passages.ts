/** The vectors of texts that are searched later (#1994): what the rules of the area let through goes to the model, and one text that it does not take keeps no other one from it. */
import type { PassageText, VectorModel } from './vectors.ts'
import { VectorProblem } from './vectors.ts'

export interface PassageVectorsParts {
  /** What of a text may go to a model over the network, by the rules of the area. Null: nothing of it. */
  forVendor(areaId: string, text: string, model: VectorModel): Promise<string | null>
  /** Hears what a vendor counted. */
  onTokens?(areaId: string, model: string, tokens: number): void
}

/** In the order of the texts. Null: this one has none, and is found by its words. `refused`: how many the model or the rules did not take, however often they are asked. */
export async function passageVectors({ forVendor, onTokens }: PassageVectorsParts, areaId: string, model: VectorModel, texts: readonly PassageText[], signal: AbortSignal): Promise<{ vectors: Array<Float32Array | null>; refused: number }> {
  const allowed = (
    await Promise.all(
      texts.map(async ({ heading, text }, at) => {
        if (model.isHere) return { at, heading, text }
        const [above, own] = [heading === '' ? '' : await forVendor(areaId, heading, model), await forVendor(areaId, text, model)]
        return own === null ? null : { at, heading: above ?? '', text: own }
      }),
    )
  ).filter((one) => one !== null)
  const vectors: Array<Float32Array | null> = texts.map(() => null)
  const asked = async (some: typeof allowed): Promise<number> => {
    if (some.length === 0) return 0
    try {
      const made = await model.passages(some, signal)
      if (made.tokens !== null) onTokens?.(areaId, model.name, made.tokens)
      for (const [i, { at }] of some.entries()) vectors[at] = made.vectors[i] ?? null
      return 0
    } catch (err) {
      if (!(err instanceof VectorProblem) || err.code !== 'bad_request') throw err
      if (some.length === 1) {
        // a model that does not even take one word has another problem than this part, and then somebody has to look at the settings
        await model.passages([{ heading: '', text: 'document' }], signal)
        return 1
      }
      // one of them is what it does not take: the others get their vectors all the same
      const half = Math.ceil(some.length / 2)
      return (await asked(some.slice(0, half))) + (await asked(some.slice(half)))
    }
  }
  const refused = await asked(allowed)
  return { vectors, refused: refused + texts.length - allowed.length }
}
