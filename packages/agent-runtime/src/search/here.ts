/** The model that Specs uses, too (docs/adr/0021-search-by-meaning.md): it runs on this machine, in processes of its own, and needs no network. */
import { availableParallelism } from 'node:os'
import { EmbedUnavailable, type KnowledgeEmbedder, processEmbedder } from '@nexgile/text-vectors/embedder'
import { freeMemoryBytes } from '@nexgile/text-vectors/memory'
import { EMBEDDING_MODEL, hasModelFiles } from '@nexgile/text-vectors/model'
import type { Scale } from './order.ts'
import { passageText, type VectorModel, VectorProblem } from './vectors.ts'

export const HERE = EMBEDDING_MODEL.name
/** Measured with the questions of Specs: the right part has 0.813 or more, the nearest one of a question without an answer 0.79 in the middle (ADR 0021). */
const LEAST = 0.81
/** Measured with 40 questions about what agents remember (#2081), in other words than the entries have: 39 of the right ones have 0.78 or more. */
const LEAST_OF_SENTENCE = 0.78
/** Measured with 20 pairs of what is remembered about a customer (#2167): two that say the same or contradict each other have 0.849 or more. So have many others, and a model has to look at them. */
const LEAST_ALIKE = 0.82
/**
 * Measured with the 60 questions of #944 and 20 that no document answers: even the nearest part of one of those has 0.756, and nine of ten right
 * parts have 0.916 or less. Two passages say the same from 0.9 on: one rule in other words has 0.906, two rules about one thing have at most 0.891.
 */
const SCALE: Scale = { from: 0.756, to: 0.916, alike: 0.9 }
/** One process holds the model once: 1.4 GB at the most, and it is started again above that. */
const MOST_MB = 1_400

export interface HereOptions {
  folder: string
  /** Processes for documents side by side; each works on one processor. Default: as many as there are processors and room for, at most 4. */
  processes?: number
  /** Tests: another program in place of the model. */
  command?: readonly string[]
  freeBytes?: () => number
}

/** What one process takes when it works, and what is left to everything else on this machine. */
const NEEDS_BYTES = 900_000_000
const LEFT_BYTES = 1_000_000_000
/** They work with the lowest priority, so they may take every processor. */
const processesFor = (free: number): number => Math.max(1, Math.min(4, availableParallelism(), Math.floor((free - LEFT_BYTES) / NEEDS_BYTES)))

/** The processes start with the first text, and those for documents end after a minute without one. */
export function modelHere({ folder, command, freeBytes, processes = processesFor((freeBytes ?? freeMemoryBytes)()) }: HereOptions): VectorModel & { close(): Promise<void> } {
  const isThere = () => command !== undefined || hasModelFiles(folder)
  const options = { modelDir: folder, maxRssMb: MOST_MB, ...(command && { command }), ...(freeBytes && { freeBytes }) }
  const forQuestions = processEmbedder({ ...options, threads: 1 })
  // a process with one thread does more work in the same time than one with several
  const forPassages = Array.from({ length: processes }, () => ({ embedder: processEmbedder({ ...options, threads: 1 }), busy: 0 }))

  const asked = async <T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    if (!isThere()) throw new VectorProblem('not_there', `The files of the model "${HERE}" are not in the folder that the settings name.`)
    try {
      return await work()
    } catch (err) {
      signal.throwIfAborted()
      if (err instanceof EmbedUnavailable) throw new VectorProblem('away', `The model "${HERE}" did not answer: ${err.message}`)
      throw err
    }
  }
  const embed = (embedder: KnowledgeEmbedder, kind: 'question' | 'passage', texts: readonly string[], signal: AbortSignal) => asked(() => embedder.embed(kind, texts, { signal }), signal)

  return {
    name: EMBEDDING_MODEL.id,
    called: [EMBEDDING_MODEL.id],
    isHere: true,
    labels: [],
    least: LEAST,
    leastOfSentence: LEAST_OF_SENTENCE,
    leastAlike: LEAST_ALIKE,
    scale: SCALE,
    atOnce: 8,
    sideBySide: processes,
    async question(text, signal) {
      return (await embed(forQuestions, 'question', [text], signal))[0] ?? null
    },
    async passages(texts, signal) {
      const free = forPassages.reduce((least, one) => (one.busy < least.busy ? one : least))
      free.busy++
      try {
        return { vectors: await embed(free.embedder, 'passage', texts.map(passageText), signal), tokens: null }
      } finally {
        free.busy--
      }
    },
    warm() {
      if (isThere()) forQuestions.warm()
    },
    async close() {
      await Promise.all([forQuestions, ...forPassages.map(({ embedder }) => embedder)].map((one) => one.close()))
    },
  }
}
