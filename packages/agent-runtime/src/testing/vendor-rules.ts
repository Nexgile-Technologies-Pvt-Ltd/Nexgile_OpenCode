/**
 * What the vendors of models refuse. The made-up vendors of the tests (`vendors.ts`) hold each request to these rules, and answer 400 as
 * the real ones do: otherwise every test is green, and the first request to a real vendor fails for good (#1512).
 *
 * Each rule is one that its vendor writes down or answers with. Where they stand, as read on 25 December 2026:
 *
 * - Anthropic: `platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools` (names, schemas), and the errors of the Messages API.
 * - OpenAI: names of `^[a-zA-Z0-9_-]+$` and at most 64 signs, descriptions of at most 1,024: the errors of the API. Microsoft writes the
 *   same number for Azure: `learn.microsoft.com/azure/ai-services/openai/how-to/function-calling`.
 * - Amazon Bedrock: `ToolSpecification` and `ToolUseBlock` in the reference of the API, and the errors of `Converse`.
 * - Google: `FunctionDeclaration` in the reference of Vertex AI.
 * - Temperature and top-p, read on 28 December 2026: the release notes of the Claude Platform (7 October 2026: not with Haiku 4.5's successors),
 *   `docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-anthropic-claude-messages-request-response.html` (0 to 1, and one of the two with
 *   Claude 4.5), and the errors of OpenAI's API: `Unsupported parameter: 'temperature' is not supported with this model.`
 * - How likely the words were, read on 28 December 2026: `top_logprobs` in the reference of OpenAI's API (0 to 20, for a chat only beside `logprobs`, and with
 *   GPT-5 only at the effort `none`), `responseLogprobs` in Google's for Vertex AI (1 to 20), `logprobs` in Mistral's
 *   (`docs.mistral.ai/api/endpoint/chat`), and nothing like it at Anthropic and Amazon Bedrock.
 * - Pictures, read on 28 December 2026: `platform.claude.com/docs/en/build-with-claude/vision` (JPEG, PNG, GIF and WebP, 10 MB each, 100 in a
 *   request), `Message` in the reference of Bedrock's API (20 of 3.75 MB, in the messages of the user) and
 *   `developers.openai.com/api/docs/guides/images-vision`. The smallest number of each holds for all here.
 *
 * - Azure and Google Vertex with the models of other makers (`placeRefuses`), read on 28 December 2026: `learn.microsoft.com/azure/foundry/foundry-models/how-to/configure-entra-id`,
 *   `platform.claude.com/docs/en/build-with-claude/claude-on-vertex-ai` (no `model` in the body, and `anthropic_version` in it), Mistral's reference of `chat/completions`
 *   (an id of a call has nine letters and digits, and a field that it does not know is an error), and Google's for models as a service (`maker/model`, `max_tokens`).
 *
 * - The marks for what a vendor keeps (`models/kept.ts`), read on 2 January 2027: `platform.claude.com/docs/en/build-with-claude/prompt-caching` and the guide of Amazon
 *   Bedrock (four of them), `developers.openai.com/api/docs/guides/prompt-caching` and `learn.microsoft.com/en-my/Azure/foundry/openai/how-to/prompt-caching` (since
 *   GPT-5.6, and a model before it refuses a field that it does not know).
 *
 * The list is not complete, and a vendor can change it. The one proof is a request to the real vendor.
 */
import type { Context } from '@earendil-works/pi-ai'
import type { ModelRequest } from '../contracts/index.ts'
import { toPi } from '../models/messages.ts'
import type { VendorShape } from './vendors.ts'

type Loose = Record<string, unknown>
const objectOf = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {})
const listOf = (value: unknown): Loose[] => (Array.isArray(value) ? value.map(objectOf) : [])
const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === ''

/** What this vendor would say to the request, or an empty list when it takes it. `marksOf`: the model whose name says whether it takes OpenAI's mark, when that is another one. */
export function vendorRefuses(shape: VendorShape, body: Record<string, unknown>, { isAzure = false, model = String(body.model), marksOf = model }: { isAzure?: boolean; model?: string; marksOf?: string } = {}): string[] {
  return [...valueFaults(shape, body, model), ...chanceFaults(shape, body, model), ...markFaults(shape, body, marksOf), ...requestFaults(shape, body, isAzure), ...pictureFaults(picturesIn(shape, body))]
}

/** What a cloud says to a request that is right for the maker of the model and not for the place where it runs. */
export function placeRefuses({ path, headers, body }: { path: string; headers: Record<string, string | string[] | undefined>; body: Loose }): string[] {
  const has = (name: string): boolean => headers[name] !== undefined
  const faults: string[] = []
  const not = (names: string[], why: string) => faults.push(...names.filter((name) => name in body).map((name) => `${name}: ${why}`))
  if (path.startsWith('/openai/') || path.startsWith('/anthropic/')) {
    // whether it is a good one, `azure-identity.ts` knows
    const isToken = String(headers.authorization ?? '').startsWith('Bearer ')
    if (isToken === (has('api-key') || has('x-api-key'))) faults.push('Access denied due to invalid subscription key or wrong API endpoint.')
    if (path.includes('/chat/completions')) not(['store'], 'Unrecognized request argument supplied')
  }
  if (path.startsWith('/anthropic/') || path.includes('/publishers/anthropic/')) {
    not(['betas'], 'Extra inputs are not permitted')
    if (has('anthropic-beta')) faults.push('Unexpected value(s) for the `anthropic-beta` header')
  }
  if (!path.startsWith('/v1/projects/')) return faults
  if (has('x-goog-api-key') || has('x-api-key') || headers.authorization !== 'Bearer made-up-google-token') faults.push('Request had invalid authentication credentials.')
  if (path.includes('/publishers/anthropic/')) {
    not(['model'], 'Extra inputs are not permitted')
    if (body.anthropic_version !== 'vertex-2023-10-16') faults.push('anthropic_version: Field required')
  } else if (path.endsWith(':streamRawPredict')) {
    not(['stream_options', 'store', 'max_completion_tokens', 'prompt_cache_key'], 'Extra inputs are not permitted')
    if (typeof body.model !== 'string' || /[/@]/.test(body.model)) faults.push('model: is the name alone')
    const ids = listOf(body.messages).flatMap(({ tool_calls: calls, tool_call_id: id }) => [...listOf(calls).map((one) => one.id), ...(id === undefined ? [] : [id])])
    faults.push(...ids.filter((id) => !/^[a-zA-Z0-9]{9}$/.test(String(id))).map((id) => `Tool call id was ${String(id)} but must be a-z, A-Z, 0-9, with a length of 9.`))
  } else if (path.endsWith('/chat/completions')) {
    not(['store', 'max_completion_tokens'], 'Unknown name')
    if (typeof body.model !== 'string' || !/^[a-z0-9-]+\/[^/]+$/.test(body.model)) faults.push('model: is "maker/model"')
  }
  return faults
}

const MOST_PICTURES = 20
const MOST_PICTURE_BYTES = 3_750_000

/** The pictures of a request, and in whose message they stand. */
export function picturesIn(shape: VendorShape, body: Record<string, unknown>): Array<{ role: unknown; type: unknown; data: string }> {
  const ofUrl = (url: unknown): { type: unknown; data: string } => {
    const found = /^data:([^;]+);base64,(.*)$/.exec(String(url))
    return { type: found?.[1], data: found?.[2] ?? '' }
  }
  const pictureOf = (part: Loose): { type: unknown; data: string } | null => {
    if (part.type === 'image_url') return ofUrl(objectOf(part.image_url).url)
    if (part.type === 'input_image') return ofUrl(part.image_url)
    if (part.type === 'image') return { type: objectOf(part.source).media_type, data: String(objectOf(part.source).data) }
    if (part.image !== undefined) return { type: `image/${String(objectOf(part.image).format)}`, data: String(objectOf(objectOf(part.image).source).bytes) }
    if (part.inlineData !== undefined) return { type: objectOf(part.inlineData).mimeType, data: String(objectOf(part.inlineData).data) }
    return null
  }
  return listOf(shape === 'responses' ? body.input : shape === 'vertex' ? body.contents : body.messages).flatMap(({ role, content, parts }) =>
    listOf(parts ?? content).flatMap((part) => {
      const picture = pictureOf(part)
      return picture ? [{ role, ...picture }] : []
    }),
  )
}

function pictureFaults(pictures: ReturnType<typeof picturesIn>): string[] {
  const faults = pictures.length > MOST_PICTURES ? [`messages: too many images: ${pictures.length} > ${MOST_PICTURES}`] : []
  for (const [index, { role, type, data }] of pictures.entries()) {
    const bytes = Buffer.from(data, 'base64')
    if (role !== 'user') faults.push(`image.${index}: images stand in the messages of the user only`)
    if (type !== 'image/jpeg' || bytes[0] !== 0xff || bytes[1] !== 0xd8) faults.push(`image.${index}: Could not process image: it says "${String(type)}"`)
    if (bytes.length > MOST_PICTURE_BYTES) faults.push(`image.${index}: image exceeds the maximum of ${MOST_PICTURE_BYTES} bytes`)
  }
  return faults
}

/** Models of OpenAI that think take neither of the two. */
const THINKS = /^(o\d|gpt-5)/
/** Claude's newer models take neither, and those of 4.5 one of them. */
const CLAUDE_WITHOUT = /claude-(opus-4-[7-9]|(opus|sonnet|haiku)-5)/
const CLAUDE_ONE_OF = /claude-(sonnet|haiku|opus)-4-5/

function valueFaults(shape: VendorShape, body: Loose, model: string): string[] {
  const group = shape === 'bedrock' ? objectOf(body.inferenceConfig) : shape === 'vertex' ? objectOf(body.generationConfig) : body
  const { temperature } = group
  const topP = shape === 'bedrock' || shape === 'vertex' ? group.topP : group.top_p
  const given = [...(temperature === undefined ? [] : ['temperature']), ...(topP === undefined ? [] : ['top_p'])]
  const most = shape === 'anthropic' || shape === 'bedrock' ? 1 : 2
  const faults: string[] = []
  if (temperature !== undefined && !(typeof temperature === 'number' && temperature >= 0 && temperature <= most)) faults.push(`temperature: range: 0..${most}`)
  if (topP !== undefined && !(typeof topP === 'number' && topP >= 0 && topP <= 1)) faults.push('top_p: range: 0..1')
  if ((shape === 'chat' || shape === 'responses') && THINKS.test(model)) faults.push(...given.map((name) => `Unsupported parameter: '${name}' is not supported with this model.`))
  if (shape !== 'anthropic' && shape !== 'bedrock') return faults
  if (CLAUDE_WITHOUT.test(model)) faults.push(...given.map((name) => `\`${name}\` is deprecated for this model.`))
  if (CLAUDE_ONE_OF.test(model) && given.length === 2) faults.push('`temperature` and `top_p` cannot both be specified for this model. Please use only one.')
  if (objectOf(body.thinking).type !== undefined && objectOf(body.thinking).type !== 'disabled' && temperature !== undefined && temperature !== 1) faults.push('`temperature` may only be set to 1 when thinking is enabled')
  return faults
}

/** Of a request that asks how likely the words were. */
function chanceFaults(shape: VendorShape, body: Loose, model: string): string[] {
  const group = shape === 'vertex' ? objectOf(body.generationConfig) : body
  const others = shape === 'vertex' ? group.logprobs : group.top_logprobs
  const asks = shape === 'vertex' ? group.responseLogprobs === true : shape === 'chat' ? group.logprobs === true : others !== undefined
  if (!asks) return others === undefined ? [] : [shape === 'vertex' ? 'Logprobs is only supported with response_logprobs enabled.' : "'top_logprobs' is only allowed when 'logprobs' is enabled."]
  if (shape === 'anthropic' || shape === 'bedrock') return ['top_logprobs: Extra inputs are not permitted']
  const faults: string[] = []
  if (others !== undefined && !(Number.isInteger(others) && (others as number) >= (shape === 'vertex' ? 1 : 0) && (others as number) <= 20)) faults.push('top_logprobs: range: 0..20')
  const effort = shape === 'chat' ? body.reasoning_effort : objectOf(body.reasoning).effort
  if (shape !== 'vertex' && THINKS.test(model) && effort !== 'none') faults.push("Unsupported parameter: 'logprobs' is not supported with this model.")
  return faults
}

/** OpenAI's mark, and the point of Amazon Bedrock. Those of Claude are counted beside its blocks. */
function markFaults(shape: VendorShape, body: Loose, model: string): string[] {
  const inside = (key: string): Array<{ at: string; part: Loose; index: number }> =>
    listOf(body[key]).flatMap(({ content }, message) => listOf(content).map((part, index) => ({ at: `${key}[${message}].content[${index}]`, part, index })))
  if (shape === 'chat' || shape === 'responses') {
    const marked = inside(shape === 'chat' ? 'messages' : 'input').filter(({ part }) => part.prompt_cache_breakpoint !== undefined)
    const [, major, minor = 0] = (/^gpt-(\d+)(?:\.(\d+))?/.exec(model) ?? []).map(Number)
    const isKnown = major !== undefined && (major > 5 || (major === 5 && minor >= 6))
    return [
      ...marked.filter(() => !isKnown).map(({ at }) => `Unknown parameter: '${at}.prompt_cache_breakpoint'.`),
      ...marked.filter(({ part }) => objectOf(part.prompt_cache_breakpoint).mode !== 'explicit' || !['text', 'input_text', 'input_image', 'image_url'].includes(String(part.type))).map(({ at }) => `Invalid value: '${at}.prompt_cache_breakpoint'.`),
      // the end of the newest message is one more
      ...(marked.length > 3 ? [`prompt_cache_breakpoint: at most 4 places can be written, and there are ${marked.length + 1}`] : []),
    ]
  }
  if (shape !== 'bedrock') return []
  const points = [...listOf(body.system).map((part, index) => ({ at: `system.${index}`, part, index })), ...inside('messages')].filter(({ part }) => part.cachePoint !== undefined)
  return [...points.filter(({ index }) => index === 0).map(({ at }) => `${at}: a cachePoint cannot be the first block`), ...(points.length > 4 ? [`cachePoint: a maximum of 4 may be provided. Found ${points.length}`] : [])]
}

function requestFaults(shape: VendorShape, body: Loose, isAzure: boolean): string[] {
  switch (shape) {
    case 'chat':
      return chat(body)
    case 'responses':
      return responses(body, isAzure)
    case 'anthropic':
      return anthropic(body)
    case 'bedrock':
      return bedrock(body)
    case 'vertex':
      return vertex(body)
  }
}

interface ToolRules {
  name: RegExp
  mostDescription?: number
  /** The names of the fields. */
  field?: RegExp
}

interface OfferedTool {
  name: unknown
  description: unknown
  schema: unknown
}

function toolFaults(tools: OfferedTool[], { name: pattern, mostDescription, field }: ToolRules): string[] {
  const faults: string[] = []
  const seen = new Set<unknown>()
  for (const [index, { name, description, schema }] of tools.entries()) {
    const at = `tools.${index}`
    if (typeof name !== 'string' || !pattern.test(name)) faults.push(`${at}.name: "${String(name)}" does not match ${pattern.source}`)
    if (seen.has(name)) faults.push(`${at}.name: "${String(name)}" is there twice. Names of tools must be unique`)
    seen.add(name)
    if (description !== undefined && isBlank(description)) faults.push(`${at}.description: is empty`)
    if (mostDescription !== undefined && typeof description === 'string' && description.length > mostDescription) faults.push(`${at}.description: string too long. Expected a string with maximum length ${mostDescription}, but got a string with length ${description.length} instead`)
    if (objectOf(schema).type !== 'object') faults.push(`${at}.input_schema.type: has to be "object"`)
    faults.push(...schemaFaults(schema, `${at}.input_schema`))
    if (field) for (const key of Object.keys(objectOf(objectOf(schema).properties))) if (!field.test(key)) faults.push(`${at}.input_schema.properties: the key "${key}" does not match ${field.source}`)
  }
  return faults
}

const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'])
const COUNTS = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties']
const NUMBERS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf']
const TEXTS = ['title', 'description', 'format', 'pattern', '$comment', '$id', '$ref', '$schema']

/** Where a schema breaks the rules of JSON Schema 2020-12. It knows the words that a tool of ours can have; others are left alone, as the rules say. */
export function schemaFaults(schema: unknown, at: string): string[] {
  if (typeof schema === 'boolean') return []
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return [`${at}: is no schema`]
  const faults: string[] = []
  const wrong = (word: string, wanted: string) => faults.push(`${at}.${word}: JSON schema is invalid. It must match JSON Schema draft 2020-12: ${JSON.stringify((schema as Loose)[word])} is not ${wanted}`)
  const { type, required, enum: choices, properties, items, additionalProperties } = schema as Loose
  const types = type === undefined ? [] : Array.isArray(type) ? type : [type]
  if (type !== undefined && (types.length === 0 || new Set(types).size !== types.length || !types.every((one) => TYPES.has(one as string)))) wrong('type', 'a type')
  for (const word of NUMBERS) if (word in schema && typeof (schema as Loose)[word] !== 'number') wrong(word, 'a number')
  for (const word of COUNTS) if (word in schema && !(Number.isInteger((schema as Loose)[word]) && ((schema as Loose)[word] as number) >= 0)) wrong(word, 'a whole number')
  for (const word of TEXTS) if (word in schema && typeof (schema as Loose)[word] !== 'string') wrong(word, 'a text')
  if (choices !== undefined && (!Array.isArray(choices) || choices.length === 0)) wrong('enum', 'a list of choices')
  if (required !== undefined && !(Array.isArray(required) && required.every((one) => typeof one === 'string') && new Set(required).size === required.length)) wrong('required', 'a list of names')
  if (properties !== undefined) {
    if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) wrong('properties', 'a group of schemas')
    else for (const [name, inner] of Object.entries(properties)) faults.push(...schemaFaults(inner, `${at}.properties.${name}`))
  }
  if (items !== undefined) faults.push(...schemaFaults(items, `${at}.items`))
  // OpenAI and Google say no to a list without it, although the rules allow it
  else if (types.includes('array')) faults.push(`${at}: array schema missing items`)
  if (additionalProperties !== undefined) faults.push(...schemaFaults(additionalProperties, `${at}.additionalProperties`))
  return faults
}

/** One message as every vendor means it: the calls of tools in it, and the results of calls. */
interface Turn {
  role: string
  calls: unknown[]
  results: unknown[]
}

/** After calls of tools, the next turn has the result of each one and of nothing else. */
function orderFaults(turns: Turn[]): string[] {
  const faults: string[] = []
  for (const [index, { calls, results }] of turns.entries()) {
    const before = index === 0 ? [] : turns[index - 1]!.calls
    const missing = before.filter((id) => !results.includes(id))
    const strange = results.filter((id) => !before.includes(id))
    if (missing.length > 0) faults.push(`messages.${index}: tool calls without a result immediately after: ${missing.join(', ')}`)
    if (strange.length > 0) faults.push(`messages.${index}: results of tools without a call in the message before: ${strange.join(', ')}`)
    if (new Set(calls).size !== calls.length) faults.push(`messages.${index}: two calls of tools have the same id`)
  }
  if (turns.length === 0) faults.push('messages: at least one message is required')
  if ((turns.at(-1)?.calls.length ?? 0) > 0) faults.push('messages: the last message calls tools and has no results')
  return faults
}

/** Messages of the same side that follow each other are one turn. */
function joined(turns: Turn[]): Turn[] {
  const result: Turn[] = []
  for (const turn of turns) {
    const last = result.at(-1)
    if (last && last.role === turn.role) Object.assign(last, { calls: [...last.calls, ...turn.calls], results: [...last.results, ...turn.results] })
    else result.push({ ...turn })
  }
  return result
}

const NAME = /^[a-zA-Z0-9_-]{1,64}$/

/** A model can write anything as the name of a tool. In the messages that go back to it, the name has to be one all the same. */
const nameFaults = (at: string, names: unknown[], pattern: RegExp): string[] =>
  names.filter((name) => typeof name !== 'string' || !pattern.test(name)).map((name) => `${at}.function.name: string does not match pattern. Expected a string that matches the pattern '${pattern.source}', not "${String(name)}"`)

function chat(body: Loose): string[] {
  const faults = body.tools === undefined ? [] : openAiTools(body.tools, (tool) => objectOf(tool.function), true)
  const turns = listOf(body.messages).flatMap((message, index): Turn[] => {
    const calls = listOf(message.tool_calls).map(({ id }) => id)
    if (message.role !== 'assistant' && message.content === undefined) faults.push(`messages.${index}.content: is missing`)
    if (message.role === 'assistant' && calls.length === 0 && (message.content === undefined || message.content === null)) faults.push(`messages.${index}: an answer without a text and without a call`)
    faults.push(...nameFaults(`messages.${index}.tool_calls`, listOf(message.tool_calls).map((call) => objectOf(call.function).name), NAME))
    if ('tool_calls' in message && calls.length === 0) faults.push(`messages.${index}.tool_calls: empty array`)
    for (const id of [...calls, ...(message.role === 'tool' ? [message.tool_call_id] : [])]) if (typeof id !== 'string' || id === '' || id.length > 40) faults.push(`messages.${index}: the id of a call has 1 to 40 signs, not "${String(id)}"`)
    if (message.role === 'system' || message.role === 'developer') return []
    return [{ role: message.role === 'assistant' ? 'assistant' : 'user', calls, results: message.role === 'tool' ? [message.tool_call_id] : [] }]
  })
  return [...faults, ...orderFaults(joined(turns))]
}

function responses(body: Loose, isAzure: boolean): string[] {
  const faults = body.tools === undefined ? [] : openAiTools(body.tools, (tool) => tool, isAzure)
  const turns = listOf(body.input).flatMap((item, index): Turn[] => {
    if (item.type === 'function_call' || item.type === 'function_call_output') {
      if (typeof item.call_id !== 'string' || item.call_id === '' || item.call_id.length > 64) faults.push(`input.${index}.call_id: has 1 to 64 signs, not "${String(item.call_id)}"`)
      if (item.type === 'function_call' && item.id !== undefined && !(typeof item.id === 'string' && /^fc[a-zA-Z0-9_-]{0,62}$/.test(item.id))) faults.push(`input.${index}.id: "${String(item.id)}" has to begin with "fc"`)
    }
    if (item.type === 'function_call') faults.push(...nameFaults(`input.${index}`, [item.name], NAME))
    if (item.type === 'function_call') return [{ role: 'assistant', calls: [item.call_id], results: [] }]
    if (item.type === 'function_call_output') return [{ role: 'user', calls: [], results: [item.call_id] }]
    if (item.type === 'reasoning' || item.role === 'system' || item.role === 'developer') return []
    return [{ role: item.role === 'assistant' ? 'assistant' : 'user', calls: [], results: [] }]
  })
  return [...faults, ...orderFaults(joined(turns))]
}

/** For its Responses API, OpenAI has lifted the limit of a description. Azure and the older API have it. */
function openAiTools(value: unknown, innerOf: (tool: Loose) => Loose, isLimited: boolean): string[] {
  const tools = listOf(value)
  if (tools.length === 0) return ['tools: empty array. Expected an array with minimum length 1']
  if (tools.length > 128) return [`tools: array too long. Expected an array with maximum length 128, but got ${tools.length}`]
  return toolFaults(tools.map((tool) => innerOf(tool)).map(({ name, description, parameters }) => ({ name, description, schema: parameters })), { name: NAME, ...(isLimited && { mostDescription: 1_024 }) })
}

function anthropic(body: Loose): string[] {
  const tools = listOf(body.tools)
  const faults = toolFaults(tools.map(({ name, description, input_schema: schema }) => ({ name, description, schema })), { name: /^[a-zA-Z0-9_-]{1,128}$/, field: /^[a-zA-Z0-9_.-]{1,64}$/ })
  const messages = listOf(body.messages)
  const blocksOf = (content: unknown): Loose[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : listOf(content))
  for (const [index, block] of blocksOf(body.system).entries()) if (block.type === 'text' && isBlank(block.text)) faults.push(`system.${index}: text content blocks must be non-empty`)
  const turns = messages.flatMap(({ role, content, output_config: effort }, index): Turn[] => {
    const blocks = blocksOf(content)
    // how much the model may think from here on is a message without a text
    if (role === 'system' && effort !== undefined && blocks.length === 0) return []
    if (blocks.length === 0) faults.push(`messages.${index}: all messages must have non-empty content`)
    for (const [at, block] of blocks.entries()) {
      if (block.type === 'text' && isBlank(block.text)) faults.push(`messages.${index}.content.${at}: text content blocks must contain non-whitespace text`)
      if (block.type === 'tool_use' && !(typeof block.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(block.id))) faults.push(`messages.${index}.content.${at}.tool_use.id: "${String(block.id)}" should match '^[a-zA-Z0-9_-]+$'`)
      if (block.type === 'tool_result') for (const inner of blocksOf(block.content)) if (inner.type === 'text' && isBlank(inner.text) && Array.isArray(block.content)) faults.push(`messages.${index}.content.${at}: text content blocks must be non-empty`)
    }
    faults.push(...nameFaults(`messages.${index}.content`, blocks.filter(({ type }) => type === 'tool_use').map(({ name }) => name), /^[a-zA-Z0-9_-]{1,128}$/))
    // the results of the calls come first, before any text
    const firstOther = blocks.findIndex(({ type }) => type !== 'tool_result')
    if (role === 'user' && firstOther !== -1 && blocks.slice(firstOther).some(({ type }) => type === 'tool_result')) faults.push(`messages.${index}: tool_result blocks have to come first`)
    return [{ role: String(role), calls: blocks.filter(({ type }) => type === 'tool_use').map(({ id }) => id), results: blocks.filter(({ type }) => type === 'tool_result').map(({ tool_use_id: id }) => id) }]
  })
  if (turns.some(({ calls, results }) => calls.length + results.length > 0) && tools.length === 0) faults.push('tools: requests which include tool_use or tool_result blocks must define tools')
  const { type: thinking, budget_tokens: budget } = objectOf(body.thinking)
  const most = body.max_tokens
  if (typeof most !== 'number' || most < 1) faults.push('max_tokens: has to be 1 or more')
  else if (thinking === 'enabled' && !(typeof budget === 'number' && budget >= 1_024 && budget < most)) faults.push(`thinking.budget_tokens: has to be 1024 or more, and max_tokens (${most}) must be greater than it (${String(budget)})`)
  const marked = [...tools, ...blocksOf(body.system), ...messages.flatMap(({ content }) => blocksOf(content))].filter((one) => one.cache_control !== undefined)
  if (marked.length > 4) faults.push(`cache_control: a maximum of 4 blocks may be provided. Found ${marked.length}`)
  return [...faults, ...orderFaults(joined(turns))]
}

function bedrock(body: Loose): string[] {
  const config = body.toolConfig === undefined ? null : listOf(objectOf(body.toolConfig).tools)
  const specs = (config ?? []).filter((tool) => 'toolSpec' in tool).map((tool) => objectOf(tool.toolSpec))
  const faults = toolFaults(specs.map(({ name, description, inputSchema }) => ({ name, description, schema: objectOf(inputSchema).json })), { name: NAME })
  if (config?.length === 0) faults.push('toolConfig.tools: member must have length greater than or equal to 1')
  for (const [index, block] of listOf(body.system).entries()) if ('text' in block && isBlank(block.text)) faults.push(`The text field in the ContentBlock object at system.${index} is blank`)
  const turns = listOf(body.messages).map(({ role, content }, index): Turn => {
    const blocks = listOf(content)
    if (blocks.length === 0) faults.push(`The content field in the Message object at messages.${index} is empty`)
    for (const [at, block] of blocks.entries()) {
      const texts = [...('text' in block ? [block] : []), ...listOf(objectOf(block.toolResult).content).filter((inner) => 'text' in inner)]
      if (texts.some(({ text }) => isBlank(text))) faults.push(`The text field in the ContentBlock object at messages.${index}.content.${at} is blank`)
      const { toolUseId } = objectOf(block.toolUse ?? block.toolResult)
      if (('toolUse' in block || 'toolResult' in block) && !(typeof toolUseId === 'string' && /^[a-zA-Z0-9_.:-]{1,64}$/.test(toolUseId))) faults.push(`messages.${index}.content.${at}.toolUseId: "${String(toolUseId)}" does not match [a-zA-Z0-9_.:-]+ of 1 to 64 signs`)
    }
    faults.push(...nameFaults(`messages.${index}.content`, blocks.filter((block) => 'toolUse' in block).map((block) => objectOf(block.toolUse).name), NAME))
    return { role: String(role), calls: blocks.filter((block) => 'toolUse' in block).map((block) => objectOf(block.toolUse).toolUseId), results: blocks.filter((block) => 'toolResult' in block).map((block) => objectOf(block.toolResult).toolUseId) }
  })
  if (turns.length > 0 && turns[0]!.role !== 'user') faults.push('A conversation must start with a user message')
  if (joined(turns).length !== turns.length) faults.push('A conversation must alternate between user and assistant roles')
  if (config === null && turns.some(({ calls, results }) => calls.length + results.length > 0)) faults.push('The toolConfig field must be defined when using toolUse and toolResult content blocks')
  return [...faults, ...orderFaults(turns)]
}

function vertex(body: Loose): string[] {
  const declared = listOf(body.tools).flatMap((tool) => listOf(tool.functionDeclarations))
  // a name begins with a letter or an underscore, and so does each field
  const faults = toolFaults(declared.map(({ name, description, parametersJsonSchema, parameters }) => ({ name, description, schema: parametersJsonSchema ?? parameters })), { name: /^[a-zA-Z_][a-zA-Z0-9_.:-]{0,63}$/, field: /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/ })
  const instructions = listOf(objectOf(body.systemInstruction).parts)
  if (body.systemInstruction !== undefined && instructions.some(({ text }) => isBlank(text))) faults.push('systemInstruction: contains an empty text parameter')
  const turns = listOf(body.contents).map(({ role, parts }, index): Turn => {
    const inner = listOf(parts)
    if (inner.length === 0) faults.push(`contents.${index}.parts: must include at least one parts field`)
    if (inner.some((part) => 'text' in part && part.text === '' && !('thoughtSignature' in part))) faults.push(`contents.${index}: contains an empty text parameter`)
    // a call has no id of its own with every model, so the calls of a turn are counted by their names
    const names = (field: string) => inner.filter((part) => field in part).map((part, at) => `${String(objectOf(part[field]).name)}#${at}`)
    return { role: role === 'model' ? 'assistant' : 'user', calls: names('functionCall'), results: names('functionResponse') }
  })
  if (turns.length > 0 && turns[0]!.role !== 'user') faults.push('Please ensure that the conversation starts with a user turn')
  return [...faults, ...orderFaults(turns)]
}

/**
 * For a made-up model without a vendor: throws when one of the vendors would refuse the request. It takes the messages as the real client gives
 * them to the library of the vendors, and holds them to what all vendors take. What only one of them wants is held to its own shape above.
 */
export function mustBeTaken(request: ModelRequest): void {
  const context = toPi(request, { connection: 'made-up', model: 'made-up', api: 'made-up', provider: 'made-up' })
  const faults = contextFaults(context)
  if (faults.length > 0) throw new Error(`A real vendor of models refuses this request: ${faults.join('; ')}`)
}

function contextFaults({ systemPrompt, messages, tools = [] }: Context): string[] {
  const name = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/
  const faults = toolFaults(tools.map(({ name, description, parameters }) => ({ name, description, schema: parameters })), { name, field: /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/ })
  if (systemPrompt !== undefined && isBlank(systemPrompt)) faults.push('the instructions are blank')
  const turns = messages.map((message, index): Turn => {
    if (message.role === 'user') {
      if (typeof message.content === 'string' && isBlank(message.content)) faults.push(`messages.${index}: the text is blank`)
      return { role: 'user', calls: [], results: [] }
    }
    if (message.role === 'toolResult') return { role: 'user', calls: [], results: [message.toolCallId] }
    if (message.role !== 'assistant') return { role: message.role, calls: [], results: [] }
    const calls = message.content.filter((part) => part.type === 'toolCall')
    if (calls.length === 0 && message.content.every((part) => part.type !== 'text' || isBlank(part.text))) faults.push(`messages.${index}: an answer without a text and without a call`)
    faults.push(...nameFaults(`messages.${index}`, calls.map((call) => call.name), name))
    for (const { id } of calls) if (id === '') faults.push(`messages.${index}: a call without an id`)
    return { role: 'assistant', calls: calls.map(({ id }) => id), results: [] }
  })
  if (turns[0]?.role !== 'user') faults.push('messages: the first one has to be of the user')
  for (const [index, turn] of turns.entries()) if (index > 0 && turn.role === turns[index - 1]!.role && turn.results.length === 0 && turns[index - 1]!.results.length === 0) faults.push(`messages.${index}: two messages of the ${turn.role} follow each other`)
  if (tools.length === 0 && turns.some(({ calls }) => calls.length > 0)) faults.push('tools: there are none, and the messages have calls of tools')
  return [...faults, ...orderFaults(joined(turns))]
}
