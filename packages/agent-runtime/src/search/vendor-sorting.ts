/**
 * Models of vendors that read a question with each text and say how well the one answers the other, over the network of the Runtime (KBS-4).
 *
 * Read on 28 December 2026:
 * - Servers of one's own that speak like OpenAI, such as vLLM: https://docs.vllm.ai/en/stable/serving/openai_compatible_server.html, "Re-rank API".
 *   `/rerank` beside the other paths takes `model`, `query` and `documents`, and answers with `results`, each with its `index` and its
 *   `relevance_score`. The interface is the one of https://docs.cohere.com/v2/reference/rerank (at most 1,000 documents)
 * - Amazon Bedrock, `InvokeModel` with a model of Cohere: the same fields and `api_version: 2`,
 *   https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-cohere-rerank-3-5.html
 */
import type { ModelChoice } from '../models/settings.ts'
import { addressOf } from '../models/kinds.ts'
import type { SortingModel } from './sorting.ts'
import { chargedFor, searchesOf, tokensAbout } from './prices.ts'
import type { SearchCounted } from './vendor-models.ts'
import { askVendor, bearerOf, countOf, listOf, loose, nameOf, placeOf, toBedrock, type VendorConnection, type VendorRequest, type VendorTools, whose } from './vendor-calls.ts'
import { VectorProblem } from './vectors.ts'

/** `roleProblem` lets no other kind have the role. */
type SortingConnection = Extract<VendorConnection, { kind: 'openai-compatible' | 'amazon-bedrock' }>
export const canSort = (connection: VendorConnection): connection is SortingConnection => connection.kind === 'openai-compatible' || connection.kind === 'amazon-bedrock'

/** One request with all of the parts that the search has found. */
const READS = 50
/** The way there and back, and a model that is far larger than the one on this machine. */
const WITHIN_MS = 3_000

export function vendorSorting(connectionName: string, connection: SortingConnection, choice: ModelChoice, tools: VendorTools, counts?: (one: SearchCounted) => void): SortingModel {
  const place = placeOf(connectionName, choice)
  const bedrock = connection.kind === 'amazon-bedrock' ? toBedrock(connectionName, connection, choice.model, tools) : null
  const request = async (query: string, documents: readonly string[]): Promise<VendorRequest> => {
    if (bedrock) return bedrock({ api_version: 2, query, documents, top_n: documents.length })
    const server = connection as Extract<SortingConnection, { kind: 'openai-compatible' }>
    return { address: `${addressOf(server)}/rerank`, headers: await bearerOf(server, tools), body: JSON.stringify({ model: choice.model, query, documents, top_n: documents.length }) }
  }
  return {
    name: `${whose(connection)}/${nameOf(choice)}`,
    called: choice.knownAs === undefined ? [choice.model] : [choice.model, choice.knownAs],
    isHere: false,
    labels: connection.labels,
    connection: connectionName,
    reads: READS,
    letters: null,
    withinMs: WITHIN_MS,
    async scores(question, texts, signal) {
      const at = tools.now()
      const { answer } = await askVendor({ place, tools, outer: signal, withinMs: WITHIN_MS, request: () => request(question, texts) })
      if (counts) {
        // Cohere says it in `meta`, others in `usage`
        const { usage, meta } = loose(answer)
        const searches = countOf(loose(loose(meta).billed_units).search_units) ?? countOf(loose(usage).search_units) ?? searchesOf(question, texts)
        const tokens = countOf(loose(usage).total_tokens)
        counts({ at, searches, tokens: tokens ?? texts.reduce((count, text) => count + tokensAbout(question) + tokensAbout(text), 0), isEstimated: tokens === null, charged: chargedFor(connection, usage) })
      }
      const scores = texts.map((): number | null => null)
      for (const { index, relevance_score: score } of listOf(loose(answer).results).map(loose)) {
        if (typeof index === 'number' && Object.hasOwn(scores, index) && typeof score === 'number' && Number.isFinite(score)) scores[index] = score
      }
      if (scores.includes(null)) throw new VectorProblem('bad_answer', `The answer of ${place} does not say of each text how well it fits.`)
      return scores as number[]
    },
  }
}
