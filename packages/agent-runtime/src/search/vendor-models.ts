/**
 * Models of vendors that make vectors, over the network of the Runtime (#1994). One call is one request: whoever indexes repeats it later, and a
 * question that gets no vector is answered by its words.
 *
 * Read on 28 December 2026:
 * - OpenAI, and the many servers that speak like it: https://developers.openai.com/api/reference/resources/embeddings/methods/create
 *   (at most 2,048 texts and 300,000 tokens in one request, 8,192 tokens in one text)
 * - Azure OpenAI: https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/embeddings
 * - Google Vertex: https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/models/text-embeddings-api, and for gemini-embedding-2
 *   `models.embedContent` of https://aiplatform.googleapis.com/$discovery/rest?version=v1 and https://ai.google.dev/gemini-api/docs/embeddings
 * - Amazon Bedrock: https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-titan-embed-text.html and
 *   https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-embed-v4.html
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { ModelChoice } from '../models/settings.ts'
import { azureVectorsAddress, withAzureToken } from '../models/azure.ts'
import { vertexPath, addressOf } from '../models/kinds.ts'
import { azureRepair } from '../models/repair.ts'
import { MOST_NUMBERS } from '../store/index.ts'
import { chargedFor, lettersOf, type SearchUse, tokensAbout } from './prices.ts'
import { askVendor, bearerOf, countOf, listOf, loose, nameOf, placeOf, toBedrock, type VendorConnection, type VendorRequest, type VendorTools, whose } from './vendor-calls.ts'
import type { Decimal } from '../contracts/index.ts'
import { type Made, ofLengthOne, passageText, type PassageText, type VectorModel, VectorProblem } from './vectors.ts'

const WITHIN_MS = 60_000

/** For a question or for passages: many models want to know which of the two a text is. */
type Kind = 'question' | 'passage'
interface Way {
  atOnce: number
  sideBySide: number
  request(kind: Kind, texts: readonly PassageText[], signal: AbortSignal): Promise<VendorRequest>
  /** The lists of numbers, in the order of the texts, and the tokens that were counted. */
  read(answer: unknown, headers: Headers): { vectors: unknown[]; tokens: number | null }
}

/** One call that its vendor counts. */
export interface SearchCounted extends SearchUse {
  at: Date
  /** The vendor did not say how much it has read. */
  isEstimated: boolean
  /** What it says that it has charged. Null: it says nothing. */
  charged: Decimal | null
}

export function vendorModel(connectionName: string, connection: VendorConnection, choice: ModelChoice, tools: VendorTools, counts?: (one: SearchCounted) => void): VectorModel {
  const way = wayTo(connectionName, connection, choice, tools)
  const place = placeOf(connectionName, choice)
  const ask = async (kind: Kind, texts: readonly PassageText[], outer: AbortSignal): Promise<Made> => {
    const at = tools.now()
    const { answer, headers } = await askVendor({ place, tools, outer, withinMs: WITHIN_MS, request: (signal) => way.request(kind, texts, signal) })
    const { vectors, tokens } = way.read(answer, headers)
    if (counts) {
      const written = texts.map(passageText)
      // an answer that is of no use is on the bill like any other
      counts({
        at, tokens: tokens ?? written.reduce((count, text) => count + tokensAbout(text), 0), letters: lettersOf(written), isEstimated: tokens === null,
        charged: chargedFor(connection, loose(answer).usage),
      })
    }
    if (vectors.length !== texts.length) throw new VectorProblem('bad_answer', `The answer of ${place} has ${vectors.length} vectors for ${texts.length} texts.`)
    return {
      tokens,
      vectors: vectors.map((one) => {
        if (!Array.isArray(one) || one.length === 0 || !one.every((number) => typeof number === 'number')) throw new VectorProblem('bad_answer', `The answer of ${place} has something in it that is no vector.`)
        if (one.length > MOST_NUMBERS) throw new VectorProblem('bad_answer', `The vectors of ${place} have ${one.length} numbers, and at most ${MOST_NUMBERS} can be kept. Write "dimensions" to the model in the settings.`)
        return ofLengthOne(one as number[])
      }),
    }
  }
  return {
    name: `${whose(connection)}/${choice.knownAs ?? choice.model}:${choice.dimensions ?? 'usual'}`,
    called: choice.knownAs === undefined ? [choice.model] : [choice.model, choice.knownAs],
    isHere: false,
    labels: connection.labels,
    connection: connectionName,
    least: null,
    scale: null,
    atOnce: way.atOnce,
    sideBySide: way.sideBySide,
    async question(text, signal) {
      return (await ask('question', [{ heading: '', text }], signal)).vectors[0] ?? null
    },
    passages: (texts, signal) => ask('passage', texts, signal),
  }
}

function wayTo(name: string, connection: VendorConnection, choice: ModelChoice, tools: VendorTools): Way {
  switch (connection.kind) {
    case 'openai-compatible':
      return {
        ...LIKE_OPENAI,
        async request(kind, texts) {
          return { address: `${addressOf(connection)}/embeddings`, headers: await bearerOf(connection, tools), body: openAiBody(kind, texts, choice) }
        },
      }
    case 'azure-openai':
      return {
        ...LIKE_OPENAI,
        async request(kind, texts) {
          const { access } = connection
          const login = access === undefined ? null : tools.azure(name, { ...connection, access })
          const secret = login ? await login.token() : await tools.secrets.read(connection.key!)
          const headers: Record<string, string> = login ? {} : { 'api-key': secret }
          return { address: azureVectorsAddress(connection, choice.model), headers, body: openAiBody(kind, texts, choice), repair: azureRepair(name, connection, choice.model, login && secret), ...(login && { send: withAzureToken(tools.fetch, login, secret, () => {}) }) }
        },
      }
    case 'google-vertex': {
      const send = async (path: string, body: Record<string, unknown>, signal: AbortSignal): Promise<VendorRequest> => {
        const account = connection.access === 'machine' ? null : await tools.secrets.read(connection.access.serviceAccount)
        return { address: `${addressOf(connection)}/v1/${vertexPath(connection.project, connection.location, choice.model)}:${path}`, headers: { authorization: `Bearer ${await tools.google.token(account, signal)}` }, body: JSON.stringify(body) }
      }
      const size = choice.dimensions === undefined ? {} : { outputDimensionality: choice.dimensions }
      if (/gemini-embedding-(?!001)/.test(nameOf(choice))) {
        return {
          // one content is one vector, and what the text is for stands in the text itself
          atOnce: 1,
          sideBySide: 8,
          request: (kind, [one], signal) => send('embedContent', { content: { role: 'user', parts: [{ text: kind === 'question' ? `task: search result | query: ${one!.text}` : `title: ${one!.heading.replaceAll('\n', ' ') || 'none'} | text: ${one!.text}` }] }, embedContentConfig: size }, signal),
          read(answer) {
            const { embedding, usageMetadata } = loose(answer)
            return { vectors: [loose(embedding).values], tokens: countOf(loose(usageMetadata).promptTokenCount) }
          },
        }
      }
      return {
        atOnce: /gemini-embedding-001/.test(nameOf(choice)) ? 1 : 5,
        sideBySide: 8,
        request: (kind, texts, signal) =>
          send('predict', {
            instances: texts.map(({ heading, text }) => (kind === 'question' ? { task_type: 'RETRIEVAL_QUERY', content: text } : { task_type: 'RETRIEVAL_DOCUMENT', content: text, ...(heading !== '' && { title: heading.replaceAll('\n', ' ') }) })),
            parameters: { autoTruncate: true, ...size },
          }, signal),
        read(answer) {
          const said = listOf(loose(answer).predictions).map((one) => loose(loose(one).embeddings))
          const counts = said.map(({ statistics }) => countOf(loose(statistics).token_count))
          return { vectors: said.map(({ values }) => values), tokens: counts.includes(null) ? null : counts.reduce<number>((sum, one) => sum + one!, 0) }
        },
      }
    }
    case 'amazon-bedrock':
      return bedrockWay(name, connection, choice, tools)
  }
}

const LIKE_OPENAI = {
  // servers of one's own take less than OpenAI: 32 texts is what the smallest of them take without a setting
  atOnce: 32,
  sideBySide: 4,
  read(answer: unknown) {
    const { data, usage } = loose(answer)
    const sorted = listOf(data).map(loose).sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0))
    return { vectors: sorted.map(({ embedding }) => embedding), tokens: countOf(loose(usage).total_tokens) }
  },
}

const openAiBody = (kind: Kind, texts: readonly PassageText[], choice: ModelChoice): string => JSON.stringify({
  model: choice.model, input: texts.map((one) => markedFor(nameOf(choice), kind, passageText(one))), encoding_format: 'float', ...(choice.dimensions !== undefined && { dimensions: choice.dimensions }),
})

/**
 * Models that companies run on a server of their own, and that find little when a text does not say what it is. Their cards say how:
 * https://huggingface.co/intfloat/multilingual-e5-large, https://huggingface.co/nomic-ai/nomic-embed-text-v1.5 and https://huggingface.co/Qwen/Qwen3-Embedding-0.6B
 */
function markedFor(name: string, kind: Kind, text: string): string {
  if (/(^|\/)(multilingual-)?e5-(small|base|large)(-v2)?$/.test(name)) return `${kind === 'question' ? 'query' : 'passage'}: ${text}`
  if (/(^|\/)nomic-embed-text/.test(name)) return `${kind === 'question' ? 'search_query' : 'search_document'}: ${text}`
  if (/(^|\/)qwen3-embedding/.test(name) && kind === 'question') return `Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:${text}`
  return text
}

function bedrockWay(name: string, connection: Extract<VendorConnection, { kind: 'amazon-bedrock' }>, choice: ModelChoice, tools: VendorTools): Way {
  const isCohere = nameOf(choice).includes('cohere.embed')
  const isV3 = isCohere && /-v3/.test(nameOf(choice))
  const size = choice.dimensions
  const send = toBedrock(name, connection, choice.model, tools)
  const counted = (headers: Headers): number | null => countOf(Number(headers.get('x-amzn-bedrock-input-token-count') ?? Number.NaN))
  if (isCohere) {
    return {
      atOnce: 96,
      sideBySide: 2,
      // version 3 takes 2,048 signs in one text
      request: (kind, texts) => send({ texts: texts.map((one) => (isV3 ? startOf(passageText(one), 2048) : passageText(one))), input_type: kind === 'question' ? 'search_query' : 'search_document', truncate: isV3 ? 'END' : 'RIGHT', ...(size !== undefined && !isV3 && { output_dimension: size }) }),
      read(answer, headers) {
        const { embeddings } = loose(answer)
        return { vectors: Array.isArray(embeddings) ? (embeddings as unknown[]) : listOf(loose(embeddings).float), tokens: counted(headers) }
      },
    }
  }
  return {
    atOnce: 1,
    sideBySide: 8,
    request: (_kind, [one]) => send({ inputText: passageText(one!), ...(!nameOf(choice).includes('embed-text-v1') && { normalize: true, ...(size !== undefined && { dimensions: size }) }) }),
    read(answer, headers) {
      const { embedding, inputTextTokenCount } = loose(answer)
      return { vectors: [embedding], tokens: countOf(inputTextTokenCount) ?? counted(headers) }
    },
  }
}
