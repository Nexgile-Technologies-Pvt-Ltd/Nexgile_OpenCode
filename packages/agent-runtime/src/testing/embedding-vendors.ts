/**
 * Made-up vendors of models that make vectors (#1994) or sort texts (KBS-4), as strict as the real ones: what their documents forbid is answered with
 * 400, and `refused` says why. The addresses of the documents stand in `search/vendor-models.ts` and `search/vendor-sorting.ts`, as read on 28 December
 * 2026. It listens on this machine only.
 */
import { signedForAws } from '../http/aws.ts'
import { madeUpMeaning } from './made-up-vectors.ts'

type Loose = Record<string, unknown>
const objectOf = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {})
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export interface EmbeddingRequest {
  path: string
  headers: Headers
  body: Loose
  /** The body as it came. */
  text: string
}

/** An access key of AWS. Whoever asks for `/role` with the word `made-up-pod` gets it with a session, as a container does. */
export const MADE_UP_ACCESS_KEY = { accessKeyId: 'MADEUP', secretAccessKey: 'made-up-secret' }
const SESSION = 'made-up-session'

export interface EmbeddingVendors {
  /** `http://127.0.0.1:<port>`. */
  address: string
  seen: EmbeddingRequest[]
  refused: string[]
  /** The next request gets this and no vectors. */
  plan(...answers: Response[]): void
  reset(): void
  close(): Promise<void>
}

interface Rules {
  faults: string[]
  answer(): Response
}

const onlyWith = (body: Loose, at: string, ...names: string[]): string[] => Object.keys(body).filter((name) => !names.includes(name)).map((name) => `${at}${name}: is not known`)
const texts = (value: unknown, at: string, most: number, longest = 100_000): string[] => {
  const list = listOf(value)
  return [...(list.length < 1 || list.length > most ? [`${at}: has ${list.length} texts, and from 1 to ${most} are allowed`] : []), ...list.flatMap((one, i) => (typeof one !== 'string' || one === '' || one.length > longest ? [`${at}.${i}: is no text, an empty one, or too long`] : []))]
}

function openAi(body: Loose): Rules {
  const { model, input, encoding_format: format, dimensions } = body
  const faults = [...onlyWith(body, '', 'model', 'input', 'encoding_format', 'dimensions', 'user'), ...texts(input, 'input', 2048), ...(format !== undefined && format !== 'float' ? ['encoding_format: this test reads float'] : [])]
  if (dimensions !== undefined && !/text-embedding-3|deployment|qwen/.test(String(model))) faults.push('dimensions: this model does not support it')
  if (typeof dimensions === 'number' && dimensions > 3072) faults.push('dimensions: at most 3072')
  // in another order than the texts, which the index says
  const data = listOf(input).map((one, index) => ({ object: 'embedding', index, embedding: [...madeUpMeaning(String(one), Number(dimensions ?? 1536))].map((n) => n * 3) })).reverse()
  return { faults, answer: () => Response.json({ object: 'list', model, data, usage: { prompt_tokens: 7, total_tokens: 7 * data.length } }) }
}

function predict(model: string, body: Loose): Rules {
  const most = model === 'gemini-embedding-001' ? 1 : 5
  const instances = listOf(body.instances).map(objectOf)
  const size = objectOf(body.parameters).outputDimensionality
  const faults = [
    ...onlyWith(body, '', 'instances', 'parameters'), ...onlyWith(objectOf(body.parameters), 'parameters.', 'autoTruncate', 'outputDimensionality'), ...texts(instances.map(({ content }) => content), 'instances', most),
    ...instances.flatMap((one, i) => [
      ...onlyWith(one, `instances.${i}.`, 'content', 'task_type', 'title'),
      ...(!['RETRIEVAL_QUERY', 'RETRIEVAL_DOCUMENT'].includes(String(one.task_type)) ? [`instances.${i}.task_type: is not known`] : []),
      ...(one.title !== undefined && one.task_type !== 'RETRIEVAL_DOCUMENT' ? [`instances.${i}.title: goes only with RETRIEVAL_DOCUMENT`] : []),
    ]),
  ]
  return { faults, answer: () => Response.json({ predictions: instances.map(({ content }) => ({ embeddings: { values: [...madeUpMeaning(String(content), Number(size ?? 3072))], statistics: { truncated: false, token_count: 6 } } })) }) }
}

function embedContent(body: Loose): Rules {
  const { content, embedContentConfig: config } = body
  const parts = listOf(objectOf(content).parts).map(objectOf)
  const size = objectOf(config).outputDimensionality
  const faults = [...onlyWith(body, '', 'content', 'embedContentConfig', 'taskType', 'title', 'outputDimensionality', 'autoTruncate'), ...texts(parts.map(({ text }) => text), 'content.parts', 1)]
  return { faults, answer: () => Response.json({ embedding: { values: [...madeUpMeaning(String(parts[0]?.text), Number(size ?? 3072))] }, usageMetadata: { promptTokenCount: 9 } }) }
}

/** How well a text fits: how near its made-up meaning is to the one of the question. */
function rerank(body: Loose, more: Record<string, unknown>, ...names: string[]): Rules {
  const { query, documents, top_n: most } = body
  const all = listOf(documents).map(String)
  const faults = [
    ...onlyWith(body, '', 'query', 'documents', 'top_n', ...names), ...texts([query], 'query', 1), ...texts(documents, 'documents', 1_000),
    ...(most !== undefined && !(Number.isInteger(most) && Number(most) > 0) ? ['top_n: is a whole number above 0'] : []),
  ]
  const asked = madeUpMeaning(String(query), 64)
  // the best first, as the real ones do. The index says which text it is
  const results = all.map((one, index) => ({ index, relevance_score: Math.max(0, madeUpMeaning(one, 64).reduce((sum, value, i) => sum + value * asked[i]!, 0)) })).sort((a, b) => b.relevance_score - a.relevance_score)
  return { faults, answer: () => Response.json({ id: 'x', results: results.slice(0, Number(most ?? all.length)), ...more }) }
}

function bedrock(model: string, body: Loose): Rules {
  if (model.includes('cohere.rerank')) {
    const rules = rerank(body, {}, 'api_version', 'max_tokens_per_doc')
    return { ...rules, faults: [...rules.faults, ...(body.api_version === 2 ? [] : ['api_version: has to be 2'])] }
  }
  if (model.includes('cohere.embed')) {
    const isV3 = model.includes('-v3')
    const all = listOf(body.texts).map(String)
    const faults = [
      ...onlyWith(body, '', 'texts', 'input_type', 'truncate', 'embedding_types', ...(isV3 ? [] : ['output_dimension', 'max_tokens'])), ...texts(body.texts, 'texts', 96, isV3 ? 2048 : undefined),
      ...(!['search_document', 'search_query'].includes(String(body.input_type)) ? ['input_type: is missing or not known'] : []),
      ...(!(isV3 ? ['NONE', 'START', 'END'] : ['NONE', 'LEFT', 'RIGHT']).includes(String(body.truncate ?? 'NONE')) ? ['truncate: is not known'] : []),
    ]
    const embeddings = all.map((one) => [...madeUpMeaning(one, Number(body.output_dimension ?? (isV3 ? 1024 : 1536)))])
    return { faults, answer: () => Response.json({ id: 'x', response_type: 'embeddings_floats', embeddings, texts: all }, { headers: { 'x-amzn-bedrock-input-token-count': '11' } }) }
  }
  const isV1 = model.includes('embed-text-v1')
  const faults = [...onlyWith(body, '', 'inputText', ...(isV1 ? [] : ['dimensions', 'normalize', 'embeddingTypes'])), ...texts([body.inputText], 'inputText', 1, 50_000), ...(body.dimensions !== undefined && ![1024, 512, 256].includes(Number(body.dimensions)) ? ['dimensions: 1024, 512 or 256'] : [])]
  return { faults, answer: () => Response.json({ embedding: [...madeUpMeaning(String(body.inputText), Number(body.dimensions ?? (isV1 ? 1536 : 1024)))], inputTextTokenCount: 8 }) }
}

export function startEmbeddingVendors(): EmbeddingVendors {
  const seen: EmbeddingRequest[] = []
  const refused: string[] = []
  const plans: Response[] = []
  const isSigned = ({ path, headers, text }: EmbeddingRequest): boolean => {
    const said = headers.get('authorization') ?? ''
    const time = (headers.get('x-amz-date') ?? '').replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')
    const session = headers.get('x-amz-security-token')
    if (Number.isNaN(Date.parse(time)) || (session !== null && session !== SESSION)) return false
    const signed = Object.fromEntries((/SignedHeaders=([^,]+)/.exec(said)?.[1] ?? '').split(';').filter((name) => !name.startsWith('x-amz-')).map((name) => [name, headers.get(name) ?? '']))
    return signedForAws({ method: 'POST', host: headers.get('host') ?? '', path, headers: signed, body: text }, { ...MADE_UP_ACCESS_KEY, ...(session !== null && { sessionToken: session }) }, { service: 'bedrock', region: 'eu-central-1', now: new Date(time) }).authorization === said
  }
  const isKnown = (request: EmbeddingRequest): boolean => {
    const { path, headers } = request
    if (/^\/openai\//.test(path)) return headers.get('api-key') === 'made-up-key'
    const said = headers.get('authorization') ?? ''
    return said === 'Bearer made-up-key' || said === 'Bearer made-up-google-token' || isSigned(request)
  }
  const rulesOf = ({ path, body }: EmbeddingRequest): Rules | null => {
    const [where] = path.split('?')
    if (where === '/v1/embeddings' || where === '/openai/v1/embeddings') return openAi(body)
    if (where === '/v1/rerank') return rerank(body, { model: body.model, usage: { total_tokens: 7 } }, 'model')
    if (/^\/openai\/deployments\/[^/]+\/embeddings$/.test(where!)) return openAi({ ...body, model: 'deployment' })
    const google = /^\/v1\/projects\/[^/]+\/locations\/[^/]+\/publishers\/google\/models\/([^/:]+):(predict|embedContent)$/.exec(where!)
    if (google) return google[2] === 'predict' ? predict(google[1]!, body) : embedContent(body)
    const invoke = /^\/model\/([^/]+)\/invoke$/.exec(where!)
    return invoke ? bedrock(decodeURIComponent(invoke[1]!), body) : null
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (pathname === '/token') return Response.json({ access_token: 'made-up-google-token', expires_in: 3600, token_type: 'Bearer' })
      if (pathname === '/role' && request.headers.get('authorization') === 'made-up-pod') return Response.json({ AccessKeyId: MADE_UP_ACCESS_KEY.accessKeyId, SecretAccessKey: MADE_UP_ACCESS_KEY.secretAccessKey, Token: SESSION, Expiration: new Date(Date.now() + 3_600_000).toISOString() })
      const text = await request.text()
      const one: EmbeddingRequest = { path: pathname + search, headers: request.headers, body: objectOf(parsed(text)), text }
      seen.push(one)
      const next = plans.shift()
      if (next) return next
      if (!isKnown(one)) return Response.json({ error: { code: 'invalid_api_key', message: 'made-up' } }, { status: 401 })
      const rules = rulesOf(one)
      if (!rules) return Response.json({ error: { code: 'not_found' } }, { status: 404 })
      if (rules.faults.length > 0) {
        refused.push(...rules.faults)
        return Response.json({ error: { code: 'invalid_request_error', message: rules.faults[0] } }, { status: 400 })
      }
      return rules.answer()
    },
  })
  return {
    address: `http://127.0.0.1:${server.port}`, seen, refused,
    plan: (...answers) => void plans.push(...answers),
    reset() {
      seen.length = refused.length = plans.length = 0
    },
    close: () => server.stop(true),
  }
}
