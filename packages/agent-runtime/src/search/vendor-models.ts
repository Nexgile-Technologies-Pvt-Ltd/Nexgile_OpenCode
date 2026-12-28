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
import { signedForAws } from '../http/aws.ts'
import type { Fetch } from '../http/index.ts'
import type { ConnectionSettings, ModelChoice } from '../models/settings.ts'
import { GoogleAccessProblem, type GoogleAccess } from '../models/google-access.ts'
import { type AzureTokens, azureVectorsAddress, withAzureToken } from '../models/azure.ts'
import { vertexPath, addressOf } from '../models/kinds.ts'
import { azureRepair, type RepairOf } from '../models/repair.ts'
import { retryAfterOf } from '../models/failures.ts'
import { SecretMissing, type SecretSource } from '../secrets/local.ts'
import { awsMachine, type AwsIdentity } from '../secrets/aws.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { MOST_NUMBERS } from '../store/index.ts'
import { type Made, ofLengthOne, passageText, type PassageText, type VectorModel, VectorProblem, type VectorProblemCode } from './vectors.ts'

export type VendorConnection = Exclude<ConnectionSettings, { kind: 'on-this-machine' | 'anthropic' }>

export interface VendorTools {
  fetch: Fetch
  secrets: SecretSource
  google: GoogleAccess
  azure: AzureTokens
  now(): Date
}

/** For a question or for passages: many models want to know which of the two a text is. */
type Kind = 'question' | 'passage'
interface Request {
  address: string
  headers: Record<string, string>
  /** JSON. */
  body: string
  /** In place of the usual way, for one that signs in by itself. */
  send?: Fetch
  repair?: RepairOf
}
interface Answered {
  status: number
  headers: Headers
  text: string
}
interface Way {
  atOnce: number
  sideBySide: number
  request(kind: Kind, texts: readonly PassageText[], signal: AbortSignal): Promise<Request>
  /** The lists of numbers, in the order of the texts, and the tokens that were counted. */
  read(answer: unknown, headers: Headers): { vectors: unknown[]; tokens: number | null }
}

const WITHIN_MS = 60_000
/** 100 vectors of 3,072 numbers, each written with 25 signs. */
const MOST_ANSWER_BYTES = 40_000_000

const nameOf = ({ model, knownAs }: ModelChoice): string => (knownAs ?? model).toLowerCase()

export function vendorModel(connectionName: string, connection: VendorConnection, choice: ModelChoice, tools: VendorTools): VectorModel {
  const way = wayTo(connectionName, connection, choice, tools)
  const ask = async (kind: Kind, texts: readonly PassageText[], outer: AbortSignal): Promise<Made> => {
    const signal = AbortSignal.any([outer, AbortSignal.timeout(WITHIN_MS)])
    const place = `the model "${choice.model}" of the connection "${connectionName}"`
    let answered: Answered
    let request: Request
    try {
      request = await way.request(kind, texts, signal)
      answered = await sent(request, request.send ?? tools.fetch, signal)
    } catch (err) {
      outer.throwIfAborted()
      if (err instanceof VectorProblem) throw err
      if (err instanceof SecretMissing) throw new VectorProblem('not_allowed', err.message)
      if (err instanceof SecretUnreadable) throw new VectorProblem(err.code === 'away' ? 'away' : 'not_allowed', err.message)
      if (err instanceof GoogleAccessProblem) throw new VectorProblem(err.status === null || err.status >= 500 ? 'away' : 'not_allowed', err.message)
      // what the error says can have the address with it, and nothing that anybody could do about it
      throw new VectorProblem('away', `There is no connection to ${place}.`)
    }
    if (answered.status < 200 || answered.status > 299) {
      const repair = request.repair?.(answered.status, answered.text) ?? null
      if (repair?.code === 'not_allowed' || repair?.code === 'model_gone' || repair?.code === 'bad_request') throw new VectorProblem(repair.code, repair.message)
      throw refusal(answered, place, tools.now())
    }
    const { vectors, tokens } = way.read(parsed(answered.text), answered.headers)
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
    least: null,
    atOnce: way.atOnce,
    sideBySide: way.sideBySide,
    async question(text, signal) {
      return (await ask('question', [{ heading: '', text }], signal)).vectors[0] ?? null
    },
    passages: (texts, signal) => ask('passage', texts, signal),
  }
}

async function sent({ address, headers, body }: Request, send: Fetch, signal: AbortSignal): Promise<Answered> {
  const response = await send(address, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'nexgile-agent-runtime', ...headers }, body, signal, redirect: 'manual' })
  return { status: response.status, headers: response.headers, text: await textOf(response) }
}

/** Two servers can have different models under the same name. A vendor has not. */
function whose(connection: VendorConnection): string {
  return connection.kind === 'openai-compatible' || connection.kind === 'azure-openai' ? new URL(connection.address).host : connection.kind
}

function wayTo(name: string, connection: VendorConnection, choice: ModelChoice, tools: VendorTools): Way {
  switch (connection.kind) {
    case 'openai-compatible':
      return {
        ...LIKE_OPENAI,
        async request(kind, texts) {
          const key = connection.key === 'none' ? null : await tools.secrets.read(connection.key)
          return { address: `${addressOf(connection)}/embeddings`, headers: (key === null ? {} : { authorization: `Bearer ${key}` }) as Record<string, string>, body: openAiBody(kind, texts, choice) }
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
      const send = async (path: string, body: Record<string, unknown>, signal: AbortSignal): Promise<Request> => {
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
  const { access, region } = connection
  const address = `${addressOf(connection)}/model/${encodeURIComponent(choice.model)}/invoke`
  const { host, pathname } = new URL(address)
  const machine = access === 'machine' ? awsMachine(region, tools.fetch, `models.connections.${name}.access`) : null
  const keys = async ({ accessKeyId, secretAccessKey, sessionToken }: Exclude<typeof access, 'machine' | { key: unknown }>): Promise<AwsIdentity> => ({
    accessKeyId: await tools.secrets.read(accessKeyId), secretAccessKey: await tools.secrets.read(secretAccessKey), ...(sessionToken && { sessionToken: await tools.secrets.read(sessionToken) }),
  })
  // a key of Bedrock goes into the header; an access key or the role of the machine signs the request
  const send = async (value: Record<string, unknown>): Promise<Request> => {
    const body = JSON.stringify(value)
    if (access !== 'machine' && 'key' in access) return { address, body, headers: { authorization: `Bearer ${await tools.secrets.read(access.key)}` } }
    const { host: _, ...headers } = signedForAws({ method: 'POST', host, path: pathname, headers: { 'content-type': 'application/json' }, body }, machine ? await machine() : await keys(access as Parameters<typeof keys>[0]), { service: 'bedrock', region, now: tools.now() })
    return { address, body, headers }
  }
  const counted = (headers: Headers): number | null => countOf(Number(headers.get('x-amzn-bedrock-input-token-count') ?? Number.NaN))
  if (isCohere) {
    return {
      atOnce: 96,
      sideBySide: 2,
      // version 3 takes 2,048 signs in one text
      request: (kind, texts) => send({ texts: texts.map((one) => (isV3 ? passageText(one).slice(0, 2048) : passageText(one))), input_type: kind === 'question' ? 'search_query' : 'search_document', truncate: isV3 ? 'END' : 'RIGHT', ...(size !== undefined && !isV3 && { output_dimension: size }) }),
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

async function textOf(response: Response): Promise<string> {
  const pieces: Uint8Array[] = []
  let bytes = 0
  for await (const piece of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    bytes += piece.byteLength
    if (bytes > MOST_ANSWER_BYTES) throw new VectorProblem('bad_answer', 'The answer is far longer than vectors are.')
    pieces.push(piece)
  }
  return Buffer.concat(pieces).toString('utf8')
}

function refusal({ status, headers, text }: Answered, place: string, now: Date): VectorProblem {
  const codes: Array<[boolean, VectorProblemCode, string]> = [
    [status === 401 || status === 403 || status === 407, 'not_allowed', `${place} does not take the key, or the key may not use it.`],
    [status === 404, 'model_gone', `${place} is not there.`],
    [status === 429, 'too_many', `${place} takes no more requests for now.`],
    [status >= 500 || status === 408 || status === 409, 'away', `${place} cannot answer now.`],
  ]
  // only the word that the vendor has for it: its sentence can repeat the text that was sent
  const said = /"(?:code|type|status|__type)"\s*:\s*"([\w.#-]{1,80})"/.exec(text)?.[1]
  const [, code, words] = codes.find(([is]) => is) ?? [true, 'bad_request' as const, `${place} refused the request.`]
  return new VectorProblem(code, `${words[0]!.toUpperCase()}${words.slice(1)} It answered ${status}${said === undefined ? '' : ` (${said})`}.`, retryAfterOf(headers, now))
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    throw new VectorProblem('bad_answer', 'The answer is no JSON.')
  }
}
type Loose = Record<string, unknown>
const loose = (value: unknown): Loose => (typeof value === 'object' && value !== null ? (value as Loose) : {})
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const countOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e9 ? value : null)
