/**
 * The texts in the body of a request to a model (CTL-13): what a model reads of it, in whatever form its provider takes it (Anthropic's messages, OpenAI's chat
 * and responses, Google's contents, Bedrock's converse), and the same body with other texts in their place.
 *
 * - Everything counts as a text that a model reads unless it is known to be none: names and ids that the provider itself looks at, and what is not text (pictures,
 *   sound, a thought with its signature, which the provider refuses once a letter of it is another one).
 * - The arguments of a call are values of the work whatever their fields are called, also where they travel as JSON in a string.
 * - Of the tools and of a schema only the descriptions are words, and nobody looks at those of the tools that Nexgile or the engine brings along itself.
 * - A PDF that travels whole is no text that anybody could look at: `files` has them, so that whoever checks can leave them out.
 */
import { isToolOfOurs } from '@nexgile/shared/message-rules'

/** Fields that the provider reads, not the model. */
const STRUCTURE = new Set([
  'type', 'role', 'id', 'model', 'name', 'tool_use_id', 'toolUseId', 'tool_call_id', 'call_id', 'item_id', 'media_type', 'mimeType', 'mime_type', 'format', 'status', 'object', 'phase', 'service_tier', 'effort',
  'signature', 'thoughtSignature', 'thought_signature', 'encrypted_content', 'encryptedContent', 'redactedContent', 'previous_response_id', 'prompt_cache_key', 'prompt_cache_retention', 'safety_identifier',
  'user', 'file_id', 'fileUri', 'file_uri', 'container', 'anthropic_version', 'detail', 'summary_type', 'ttl', 'cachedContent', 'modelId', 'verbosity',
])
/** Settings of the request, with nothing that a model reads. */
const SETTINGS = new Set(['metadata', 'cache_control', 'cachePoint', 'tool_choice', 'toolChoice', 'thinking', 'reasoning', 'stream_options', 'safetySettings', 'include', 'betas', 'anthropic_beta', 'context_management', 'usage', 'labels', 'store', 'stop', 'stop_sequences'])
const TOOLS = new Set(['tools', 'functions', 'toolConfig', 'functionDeclarations'])
/** Schemas and what else has descriptions. */
const DESCRIBED = new Set(['response_format', 'output_config', 'output_format', 'generationConfig', 'schema', 'responseSchema', 'mcp_servers'])

type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type Fields = { [key: string]: Json }
const isFields = (value: Json | undefined): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Where a text stands: what a person or a tool brought, or what came with the agent (its instructions, its tools, its own answers of before). */
export type TextOrigin = 'result' | 'other'
export interface BodyText {
  text: string
  origin: TextOrigin
}
export interface ReadBody {
  /** Each text once for each place where it stands, in order. */
  texts: BodyText[]
  /** How many files travel whole that hold text nobody can look at here. */
  files: number
  /** The body with `texts[i]` in the place of each, and `file` as a text in the place of each file. The same object when nothing is another one. */
  with(texts: readonly string[], file: string | null): Json
}

/** `tools`: on the way to the single tools; what one of them says is `described`. */
type Mode = 'structure' | 'values' | 'tools' | 'described'
interface Walk {
  /** Null while the texts are read. */
  next: { texts: readonly string[]; file: string | null } | null
  at: number
  texts: BodyText[]
  files: number
}

export function readBody(body: unknown): ReadBody {
  const seen: Walk = { next: null, at: 0, texts: [], files: 0 }
  walk(body as Json, 'structure', 'other', seen)
  return { texts: seen.texts, files: seen.files, with: (texts, file) => walk(body as Json, 'structure', 'other', { next: { texts, file }, at: 0, texts: [], files: 0 }) }
}

function one(text: string, origin: TextOrigin, on: Walk): string {
  // nothing to look at in a few signs of punctuation
  if (!/[\p{L}\p{N}]/u.test(text)) return text
  if (on.next) return on.next.texts[on.at++] ?? text
  on.texts.push({ text, origin })
  return text
}

function walk(value: Json, mode: Mode, origin: TextOrigin, on: Walk): Json {
  if (typeof value === 'string') return mode === 'described' || mode === 'tools' ? value : one(value, origin, on)
  if (Array.isArray(value)) {
    let isOther = false
    const next = value.map((item) => {
      const made = walk(item, mode, origin, on)
      if (made !== item) isOther = true
      return made
    })
    return isOther ? next : value
  }
  if (!isFields(value)) return value
  if (mode === 'tools' && typeof value.name === 'string') {
    if (isToolOfOurs(value.name)) return value
    mode = 'described'
  }
  if (mode === 'structure') {
    const file = fileIn(value)
    if (file) {
      on.files++
      return on.next?.file ? file(on.next.file) : value
    }
  }
  const place = mode === 'structure' && isResult(value) ? 'result' : origin
  let next: Fields | null = null
  for (const [key, item] of Object.entries(value)) {
    const made = field(value, key, item, mode, place, on)
    if (made !== item) (next ??= { ...value })[key] = made
  }
  return next ?? value
}

function field(parent: Fields, key: string, item: Json, mode: Mode, origin: TextOrigin, on: Walk): Json {
  if (mode === 'values') return walk(item, 'values', origin, on)
  if (mode === 'described' || mode === 'tools') return typeof item === 'string' ? (key === 'description' ? one(item, origin, on) : item) : walk(item, mode, origin, on)
  if (key === 'arguments' && typeof item === 'string') return inJson(item, origin, on)
  if (typeof item === 'string') return STRUCTURE.has(key) || isOpaque(parent, key, item) ? item : one(item, origin, on)
  if (SETTINGS.has(key)) return item
  if (TOOLS.has(key)) return walk(item, 'tools', origin, on)
  if (DESCRIBED.has(key)) return walk(item, 'described', origin, on)
  // the arguments of a call and the answer to one: Anthropic and Bedrock `input`, Google `args` and `response`, Bedrock's `json`
  if ((key === 'input' && (typeof parent.toolUseId === 'string' || /tool_use$/.test(String(parent.type)))) || ((key === 'args' || key === 'response') && typeof parent.name === 'string') || (key === 'json' && Object.keys(parent).length === 1)) {
    return walk(item, 'values', origin, on)
  }
  return walk(item, 'structure', origin, on)
}

/** Text in the shape of JSON: its values are looked at one by one, so that a sign never ends up in the middle of an escape. */
function inJson(text: string, origin: TextOrigin, on: Walk): string {
  let read: Json
  try {
    read = JSON.parse(text) as Json
  } catch {
    return one(text, origin, on)
  }
  if (typeof read !== 'object' || read === null) return one(text, origin, on)
  const made = walk(read, 'values', origin, on)
  return made === read ? text : JSON.stringify(made)
}

const DATA_URL = /^data:[^,]{0,200};base64,/i
function isOpaque(parent: Fields, key: string, text: string): boolean {
  if (key === 'data' || key === 'bytes') return parent.type !== 'text' && (key === 'bytes' || typeof parent.media_type === 'string' || typeof parent.mimeType === 'string' || typeof parent.mime_type === 'string' || typeof parent.format === 'string' || parent.type === 'redacted_thinking' || parent.type === 'base64' || parent.type === 'reasoning.encrypted')
  // a thought that is signed goes back as it came: it was made of what the model had read
  if (key === 'thinking' || (key === 'text' && (parent.thought === true || typeof parent.signature === 'string'))) return true
  return (key === 'url' || key === 'image_url' || key === 'file_data' || key === 'file_url') && DATA_URL.test(text)
}

/** Whether the block brings what a tool answered. */
const isResult = ({ type, role, toolUseId, content, functionResponse }: Fields): boolean =>
  /(?:tool_result|_output)$/.test(typeof type === 'string' ? type : '') || role === 'tool' || (typeof toolUseId === 'string' && content !== undefined) || functionResponse !== undefined

const PDF = 'application/pdf'
/** A block that holds a whole file, and how a text stands in its place in the same form. */
function fileIn(block: Fields): ((text: string) => Json) | null {
  const { type, source, document, inlineData, inline_data: inline, file } = block
  if (type === 'document' && isFields(source) && source.type === 'base64') return (text) => ({ type: 'text', text, ...(block.cache_control !== undefined && { cache_control: block.cache_control }) })
  if (isFields(document) && isFields(document.source) && document.source.bytes !== undefined) return (text) => ({ text })
  const data = isFields(inlineData) ? inlineData : isFields(inline) ? inline : null
  if (data && (data.mimeType === PDF || data.mime_type === PDF)) return (text) => ({ text })
  if (type === 'input_file' && typeof block.file_data === 'string') return (text) => ({ type: 'input_text', text })
  if (type === 'file' && isFields(file) && typeof file.file_data === 'string') return (text) => ({ type: 'text', text })
  return null
}
