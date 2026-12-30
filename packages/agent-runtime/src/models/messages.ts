/**
 * Between the messages of the Runtime, which are plain JSON and are kept as durable steps, and those of Pi.
 *
 * What a vendor wants back unchanged (a signed thought, the id of a call) stays in `vendor`. It is only given to the same
 * model on the same connection: another vendor refuses it, and the reserve model must be able to go on with the text.
 */
import { createHash } from 'node:crypto'
import type { Api, AssistantMessage, Context, ImageContent, Message, TextContent, Tool } from '@earendil-works/pi-ai'
import { DEPTH_MAX, isTooDeep } from '../content-checks/depth.ts'
import type { Json, JsonObject, ModelMessage, ModelPicture, ModelRequest, ModelToolCall } from '../contracts/index.ts'

export interface VendorNote {
  connection: string
  model: string
  api: string
  /** Pi's parts of the answer. */
  parts: Json
  /** Input and output of that call in tokens, when the vendor counted them, and what they were counted for. */
  tokens: number | null
  countedFor: string
}

export interface ModelPlace {
  connection: string
  model: string
  api: Api
  /** Pi's name for the connection. */
  provider: string
  /** It gets the pictures too. */
  sees?: boolean
}

/** The pictures of a message that go along: those whose bytes are there. */
export const sentPictures = (message: ModelMessage): Array<ModelPicture & { jpeg: string }> =>
  message.role === 'user' ? (message.pictures ?? []).filter((one): one is ModelPicture & { jpeg: string } => one.jpeg !== undefined) : []

/**
 * The request as every vendor takes it. What a model said comes back to it with the next request, and a vendor refuses for good what is no
 * proper message: a name of a tool with a dot, an id that is too long, an empty text (#1517). `testing/vendor-rules.ts` has the rules.
 */
export function toPi(request: ModelRequest, place: ModelPlace): Context {
  const { tools, more } = describedFor(request, place.api)
  const instructions = [request.instructions, ...more].filter(text => text !== '').join('\n\n')
  return { ...(instructions !== '' && { systemPrompt: instructions }), messages: messagesFor(request, place), tools }
}

/** OpenAI's API for chats and Azure take no longer description of a tool. */
const MOST_DESCRIPTION = 1_024
const WITH_THAT_LIMIT: readonly Api[] = ['openai-completions', 'azure-openai-responses']
const GOES_ON = ' (This goes on in your instructions.)'

/** What does not fit into the description of a tool stands in the instructions (`more`), so that the model reads all of it. */
function describedFor(request: ModelRequest, api: Api): { tools: Tool[]; more: string[] } {
  const more: string[] = []
  const tools = request.tools.map(({ name, description, input }): Tool => {
    if (description.length <= MOST_DESCRIPTION || !WITH_THAT_LIMIT.includes(api)) return { name, description, parameters: input }
    const longest = MOST_DESCRIPTION - GOES_ON.length
    const space = description.lastIndexOf(' ', longest)
    // some languages write no spaces. Then it is cut anywhere, but not inside of a character
    const end = space > longest / 2 ? space : /[\uD800-\uDBFF]/.test(description[longest - 1]!) ? longest - 1 : longest
    more.push(`The description of the tool "${name}" goes on here: ${description.slice(end).trim()}`)
    return { name, description: `${description.slice(0, end)}${GOES_ON}`, parameters: input }
  })
  return { tools, more }
}

function messagesFor(request: ModelRequest, place: ModelPlace): Message[] {
  const messages: Message[] = []
  const ids = new Map<string, string>()
  // Two messages of the same side in a row are refused by some vendors and by many open models
  const say = (text: string, pictures: ReadonlyArray<ModelPicture & { jpeg: string }> = []): void => {
    // the pages of the vendors say: first the pictures, and then what is asked about them
    const shown = pictures.flatMap(({ about, jpeg }): Array<TextContent | ImageContent> => [{ type: 'text', text: about }, { type: 'image', data: jpeg, mimeType: 'image/jpeg' }])
    const last = messages.at(-1)
    if (last?.role !== 'user') messages.push({ role: 'user', content: shown.length > 0 ? [...shown, { type: 'text', text }] : text, timestamp: 0 })
    else if (typeof last.content === 'string' && shown.length === 0) last.content = `${last.content}\n\n${text}`
    else last.content = [...(typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content), ...shown, { type: 'text', text }]
  }
  // Calls in the messages of a request without tools are refused: the model has called one that does not exist
  const hasTools = request.tools.length > 0
  for (const message of request.messages) {
    if (message.role === 'user') say(message.text, place.sees ? sentPictures(message) : [])
    else if (message.role === 'assistant') {
      const answer = hasTools ? message : { ...message, toolCalls: [], vendor: null }
      if (answer.text.trim() !== '' || answer.toolCalls.length > 0) messages.push(answerFor(answer, place, ids))
    } else if (hasTools) {
      messages.push({ role: 'toolResult', toolCallId: ids.get(message.callId) ?? message.callId, toolName: takenName(message.name), content: [{ type: 'text', text: message.text }], isError: message.isError, timestamp: 0 })
    } else say(message.text)
  }
  return messages
}

/** `ids` gets the ids of the calls as they are sent, for their results. */
function answerFor(message: Extract<ModelMessage, { role: 'assistant' }>, place: ModelPlace, ids: Map<string, string>): AssistantMessage {
  const note = noteOf(message.vendor)
  const same = note !== null && note.connection === place.connection && note.model === place.model && note.api === place.api
  // the vendor wrote the id and takes it back. Not from another vendor
  if (!same) for (const { callId } of message.toolCalls) ids.set(callId, takenId(callId))
  return {
    role: 'assistant',
    content: same ? ownParts(note.parts as unknown as AssistantMessage['content'], message.toolCalls) : plainParts(message, ids),
    api: place.api,
    // Another name than the model's own, so that Pi treats it as an answer of another model
    provider: same ? place.provider : 'another',
    model: same ? place.model : 'another',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: message.toolCalls.length > 0 ? 'toolUse' : 'stop',
    timestamp: 0,
  }
}

/** The parts as the vendor wrote them, apart from an id that the agent step has replaced (the model gave it twice) and a name that is none. */
function ownParts(parts: AssistantMessage['content'], calls: readonly ModelToolCall[]): AssistantMessage['content'] {
  let index = 0
  return parts.map(part => (part.type === 'toolCall' ? { ...part, id: calls[index++]?.callId ?? part.id, name: takenName(part.name) } : part))
}

function plainParts(message: Extract<ModelMessage, { role: 'assistant' }>, ids: ReadonlyMap<string, string>): AssistantMessage['content'] {
  return [
    ...(message.text.trim() === '' ? [] : [{ type: 'text' as const, text: message.text }]),
    ...message.toolCalls.map(call => ({ type: 'toolCall' as const, id: ids.get(call.callId)!, name: takenName(call.name), arguments: call.input })),
  ]
}

/** The signs and the length of a name that every vendor takes. The tools of an agent have such names already (`toolNames`). */
const LONGEST_NAME = 64
const takenName = (name: string): string => {
  const plain = name.replace(/[^a-zA-Z0-9_-]/g, '_')
  return (/^[a-zA-Z_]/.test(plain) ? plain : `_${plain}`).slice(0, LONGEST_NAME)
}

/** An id that every vendor takes: OpenAI's 40 signs are the shortest, and Google's ids have the name of the tool in them. */
const takenId = (id: string): string => (/^[a-zA-Z0-9_-]{1,40}$/.test(id) ? id : `call_${createHash('sha256').update(id).digest('hex').slice(0, 24)}`)

export function fromPi(answer: AssistantMessage, note: Omit<VendorNote, 'parts'>): Extract<ModelMessage, { role: 'assistant' }> {
  const toolCalls: ModelToolCall[] = []
  let text = ''
  const parts = answer.content.map(readable)
  for (const part of parts) {
    if (part.type === 'text') text += part.text
    if (part.type === 'toolCall') {
      toolCalls.push({
        callId: part.id,
        name: part.name,
        input: asJson(part.arguments) as JsonObject,
        ...(part.argumentsError !== undefined && { inputProblem: part.argumentsError }),
      })
    }
  }
  return { role: 'assistant', text, toolCalls, vendor: asJson({ ...note, parts }) }
}

/** What the model has written before its answer, as far as its vendor shows it. Some send only a sign that it is there, and that is nothing to read. */
export function thoughtOf({ vendor }: Pick<Extract<ModelMessage, { role: 'assistant' }>, 'vendor'>): string {
  const parts = (noteOf(vendor)?.parts ?? []) as unknown as AssistantMessage['content']
  return parts.flatMap(part => (part.type === 'thinking' && !part.redacted && typeof part.thinking === 'string' && part.thinking.trim() !== '' ? [part.thinking.trim()] : [])).join('\n\n')
}

/**
 * A part in the form that the library promises. It hands on what a server wrote, and a server for open models can leave out an id, or write a
 * number for it. Google gives an input as a value, so it can be a list. And one that no other part of the Runtime could look into is no input.
 */
function readable(part: AssistantMessage['content'][number]): AssistantMessage['content'][number] {
  if (part.type === 'text') return { ...part, text: words(part.text) }
  if (part.type !== 'toolCall') return { ...part, thinking: words(part.thinking) }
  const call = { ...part, id: words(part.id), name: words(part.name) }
  const input: unknown = part.arguments
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ...call, arguments: {}, argumentsError: 'It is no JSON object.' }
  return isTooDeep(input) ? { ...call, arguments: {}, argumentsError: `It has more than ${DEPTH_MAX} lists and objects in each other.` } : call
}
const words = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')

export function noteOf(vendor: Json): VendorNote | null {
  if (typeof vendor !== 'object' || vendor === null || Array.isArray(vendor)) return null
  const { connection, model, api, parts, tokens, countedFor } = vendor
  if (typeof connection !== 'string' || typeof model !== 'string' || typeof api !== 'string' || !Array.isArray(parts)) return null
  return {
    connection,
    model,
    api,
    parts,
    tokens: typeof tokens === 'number' ? tokens : null,
    countedFor: typeof countedFor === 'string' ? countedFor : '',
  }
}

/** Without the fields that are `undefined`, which are no JSON and which an engine refuses. */
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json
