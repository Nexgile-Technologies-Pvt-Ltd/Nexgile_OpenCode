/**
 * Between the messages of the Runtime, which are plain JSON and are kept as durable steps, and those of Pi.
 *
 * What a vendor wants back unchanged (a signed thought, the id of a call) stays in `vendor`. It is only given to the same
 * model on the same connection: another vendor refuses it, and the reserve model must be able to go on with the text.
 */
import type { Api, AssistantMessage, Context, Message } from '@earendil-works/pi-ai'
import type { Json, JsonObject, ModelMessage, ModelRequest, ModelToolCall } from '../contracts/index.ts'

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
}

export function toPi(request: ModelRequest, place: ModelPlace): Context {
  return {
    ...(request.instructions !== '' && { systemPrompt: request.instructions }),
    messages: request.messages.map(message => toPiMessage(message, place)),
    tools: request.tools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.input })),
  }
}

function toPiMessage(message: ModelMessage, place: ModelPlace): Message {
  switch (message.role) {
    case 'user':
      return { role: 'user', content: message.text, timestamp: 0 }
    case 'tool':
      return {
        role: 'toolResult',
        toolCallId: message.callId,
        toolName: message.name,
        content: [{ type: 'text', text: message.text }],
        isError: message.isError,
        timestamp: 0,
      }
    case 'assistant': {
      const note = noteOf(message.vendor)
      const same = note !== null && note.connection === place.connection && note.model === place.model && note.api === place.api
      const content = same ? (note.parts as unknown as AssistantMessage['content']) : plainParts(message)
      return {
        role: 'assistant',
        content,
        api: place.api,
        // Another name than the model's own, so that Pi treats it as an answer of another model
        provider: same ? place.provider : 'another',
        model: same ? place.model : 'another',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: message.toolCalls.length > 0 ? 'toolUse' : 'stop',
        timestamp: 0,
      }
    }
  }
}

function plainParts(message: Extract<ModelMessage, { role: 'assistant' }>): AssistantMessage['content'] {
  return [
    ...(message.text === '' ? [] : [{ type: 'text' as const, text: message.text }]),
    ...message.toolCalls.map(call => ({ type: 'toolCall' as const, id: call.callId, name: call.name, arguments: call.input })),
  ]
}

export function fromPi(answer: AssistantMessage, note: Omit<VendorNote, 'parts'>): Extract<ModelMessage, { role: 'assistant' }> {
  const toolCalls: ModelToolCall[] = []
  let text = ''
  for (const part of answer.content) {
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
  return { role: 'assistant', text, toolCalls, vendor: asJson({ ...note, parts: answer.content }) }
}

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
