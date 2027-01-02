/**
 * What a request to a model can cost at most, read from the request before it leaves (CTL-1).
 *
 * The tokens of a text are not known before the provider counted them; a token has at least three bytes in almost every text, and a picture a few thousand
 * tokens. The length of the answer is what the request allows, or what the model can write at all.
 */
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from 'node:zlib'

export interface AskedModel {
  /** As the provider calls it. Null: the request names none. */
  model: string | null
  inputTokens: number
  /** The longest answer that the request allows; null: it does not say. */
  outputTokens: number | null
  /** It brings tools, as each step of an agent does. What is asked beside a turn (a title, the words of a pull request) brings none. */
  hasTools: boolean
}

const BYTES_PER_TOKEN = 3
/** Providers count a picture by its size, 1,600 tokens for a large one; some up to 2,800. */
const TOKENS_PER_PICTURE = 2_800
/** A page of a PDF is a picture and its text; 100 KB of it hold about two pages. */
const PDF_BYTES_PER_TOKEN = 12
/** Sound: 32 tokens for a second, which is at least 2 KB. */
const SOUND_BYTES_PER_TOKEN = 60

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Paths that cost nothing, or that do not ask a model. */
const FREE = /(?:count_tokens|counttokens|:counttokens|\/models(?:\/[^/:]+)?|\/files|event_logging|\/organizations|\/key|\/credits|\/usage|\/telemetry|\/tokenize)\/?$/i
/**
 * Work that the provider does later and whose answers come at another address: nothing here would say what it used. No client of the app asks for it.
 */
export const isLater = (method: string, path: string): boolean => method === 'POST' && /(?:\/batches|:batch(?:Generate|Embed)\w*|\/async-invoke|\/batchPredictionJobs)\/?$/i.test(path) && !/:batchEmbedContents$/i.test(path)
/** The model in the path: Google and Vertex AI, Amazon Bedrock, Azure. */
const IN_PATH = [/\/models\/([^/:]+)(?::[A-Za-z]+)?$/, /\/model\/([^/]+)\/(?:invoke|converse)/, /\/deployments\/([^/]+)\//]

const FILE_KEYS = new Set(['data', 'bytes', 'file_data', 'url', 'image_url'])

function tokensIn(value: unknown, key: string, kind: string): number {
  if (typeof value === 'string') {
    if (FILE_KEYS.has(key) && value.length > 2_000 && !/\s/.test(value.slice(0, 2_000))) {
      const type = /^data:([^;,]+)/.exec(value)?.[1] ?? kind
      if (type.includes('pdf')) return Math.max(TOKENS_PER_PICTURE, Math.ceil((value.length * 0.75) / PDF_BYTES_PER_TOKEN))
      if (type.startsWith('audio') || type.startsWith('video')) return Math.ceil((value.length * 0.75) / SOUND_BYTES_PER_TOKEN)
      return TOKENS_PER_PICTURE
    }
    return Buffer.byteLength(value) / BYTES_PER_TOKEN
  }
  if (Array.isArray(value)) return value.reduce<number>((sum, one) => sum + tokensIn(one, key, kind), 0)
  if (!isObject(value)) return 1
  const type = [value.media_type, value.mimeType, value.mime_type, value.format, value.type].find((one): one is string => typeof one === 'string') ?? kind
  let sum = 2
  for (const [name, one] of Object.entries(value)) sum += name.length / BYTES_PER_TOKEN + tokensIn(one, name, type)
  return sum
}

const positive = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.ceil(value) : null)

/** A request is at most this large when it is unpacked; a larger one is estimated by what was sent. */
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024
/** How much smaller a packed text is, at most, in a request that cannot be unpacked. */
const TIMES_PACKED = 20

export function unpacked(body: Uint8Array, encoding: string | null): Uint8Array | null {
  const limit = { maxOutputLength: MAX_UNPACKED_BYTES }
  try {
    switch ((encoding ?? '').trim().toLowerCase()) {
      case '':
      case 'identity':
        return body
      case 'gzip':
      case 'x-gzip':
        return gunzipSync(body, limit)
      case 'deflate':
        return inflateSync(body, limit)
      case 'br':
        return brotliDecompressSync(body, limit)
      case 'zstd':
        return zstdDecompressSync(body, limit)
      default:
        return null
    }
  } catch {
    return null
  }
}

/** The model that a form with a recording names. */
const IN_FORM = /name="model"(?:\r\n[^\r\n]+)*\r\n\r\n([^\r\n]{1,200})\r\n/

/**
 * The request, or null when it asks no model anything (a list of models, a check whether the provider is there). One that cannot be read counts too, as a
 * model that nobody knows: nothing goes past a budget because of how it is written.
 */
export function askedModel(method: string, path: string, body: ArrayBuffer | Uint8Array | undefined, encoding: string | null = null): AskedModel | null {
  if (method !== 'POST' || FREE.test(path) || !body?.byteLength) return null
  const sent = body instanceof Uint8Array ? body : new Uint8Array(body)
  const bytes = unpacked(sent, encoding)
  let fields: Json | null = null
  if (bytes) {
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
      if (isObject(parsed)) fields = parsed
    } catch {
      // not JSON: a form with a file, such as a recording
    }
  }
  const inPath = IN_PATH.map((pattern) => pattern.exec(path)?.[1]).find(Boolean)
  const pathModel = inPath ? decoded(inPath) : null
  if (!fields) {
    const model = pathModel ?? (bytes ? (IN_FORM.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 4096)))?.[1] ?? IN_FORM.exec(new TextDecoder('latin1').decode(bytes.subarray(-4096)))?.[1] ?? null) : null)
    return { model, inputTokens: Math.ceil(bytes ? bytes.byteLength / SOUND_BYTES_PER_TOKEN : (sent.byteLength * TIMES_PACKED) / BYTES_PER_TOKEN), outputTokens: null, hasTools: false }
  }
  const model = typeof fields.model === 'string' && fields.model ? fields.model : pathModel
  // Neither a model nor anything to answer: the provider's housekeeping
  if (!model && !['messages', 'contents', 'input', 'prompt'].some((key) => key in fields)) return null
  const google = isObject(fields.generationConfig) ? fields.generationConfig : {}
  const amazon = isObject(fields.inferenceConfig) ? fields.inferenceConfig : {}
  const most = [fields.max_tokens, fields.max_completion_tokens, fields.max_output_tokens, google.maxOutputTokens, amazon.maxTokens].map(positive).find((one) => one !== null) ?? null
  const many = positive(fields.n) ?? 1
  return {
    model,
    inputTokens: Math.ceil(tokensIn(fields, '', '')),
    outputTokens: /\/embeddings\/?$|:embedContent$|:batchEmbedContents$/i.test(path) ? 0 : most === null ? null : most * Math.max(1, many),
    hasTools: [fields.tools, fields.functions, isObject(fields.toolConfig) ? fields.toolConfig.tools : undefined].some((tools) => Array.isArray(tools) && tools.length > 0),
  }
}
