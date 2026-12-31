/**
 * To which topics of an agent a text belongs that somebody tries (GRD-5, docs/agents/only-these-topics.md#try-it), as this server can say it: by meaning, with
 * the language model of the search in Specs and the code with which a Runtime does it where its area has no model that judges. It is less exact than such a
 * model, and the page says so. What it reads stays in memory.
 */
import { ByMeaning, type PassageModel, type SaysTopics } from '@nexgile/agent-runtime/content-checks/alone'
import { EmbedUnavailable, type KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'

type Embedder = Pick<KnowledgeEmbedder, 'model' | 'embed'>
/** The first text waits for the model to load and for the vectors of all subjects. */
const WITHIN_MS = 30_000
const AT_ONCE = 32
/** The model reads the beginning of a longer text. */
const MOST_CHARS = 8_000

export function topicsHere(embedder: () => Embedder, withinMs = WITHIN_MS): SaysTopics {
  const byMeaning = new ByMeaning()
  const modelOf = ({ model, embed }: Embedder): PassageModel => ({
    name: model,
    atOnce: AT_ONCE,
    passages: async (texts, signal) => ({ vectors: await embed('passage', texts.map(({ text }) => text), { signal }), tokens: null }),
  })
  return async (topics, before, text, signal) => {
    const late = AbortSignal.timeout(withinMs)
    const until = signal ? AbortSignal.any([signal, late]) : late
    const now = embedder()
    const vectorOf = async (words: string) => (await now.embed('question', [words.slice(0, MOST_CHARS)], { signal: until }))[0] ?? null
    try {
      const judged = await byMeaning.judge(modelOf(now), topics, before, text, vectorOf, until)
      return judged ? { judged, by: 'meaning' } : { problem: 'no_vector' }
    } catch (error) {
      signal?.throwIfAborted()
      if (late.aborted) return { problem: 'too_slow' }
      if (error instanceof EmbedUnavailable) return { problem: 'model_unavailable' }
      throw error
    }
  }
}
