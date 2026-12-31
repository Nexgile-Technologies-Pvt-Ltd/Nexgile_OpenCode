/**
 * The most tokens that a call can use, for the check of a budget before it, and for the bill when the vendor gives no
 * numbers. It is a bound and not a guess: no usual tokenizer makes more tokens than a text has bytes.
 */
import { createHash } from 'node:crypto'
import type { ModelMessage, ModelRequest } from '../contracts/index.ts'
import { noteOf, sentPictures } from './messages.ts'
import type { ModelChoice } from './settings.ts'

/** What a vendor adds around the whole request (its words about tools) and around each message. */
const AROUND_REQUEST = 1_000
const AROUND_MESSAGE = 32
/** Thinking of the level `high` comes on top of the answer with some vendors. */
export const MOST_THINKING_TOKENS = 16_384
/** The least that OpenAI's API takes as a maximum. */
const LEAST_OUTPUT_TOKENS = 16

/**
 * The most that vendors count for one picture of the size in which the Runtime sends it (`MOST_SIDE` in `recognition/for-models.ts`), as their pages
 * said in December 2026: Claude 3,136, GPT 5,900, Gemini 2,240, and open models that cut a picture into four tiles 6,400.
 */
const MOST_PICTURE_TOKENS = 6_500
/** For this one, OpenAI counts 2,833 and 5,667 for each of up to eight tiles. */
const DEAR_PICTURES = { name: /(?:^|[/:.])gpt-4o-mini(?:$|-)/, tokens: 48_200 }
export const pictureTokensOf = ({ model, knownAs = model, pictureTokens }: Pick<ModelChoice, 'model' | 'knownAs' | 'pictureTokens'>): number =>
  pictureTokens ?? (DEAR_PICTURES.name.test(knownAs) ? DEAR_PICTURES.tokens : MOST_PICTURE_TOKENS)

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8')

/** `pictureTokens`: 0 for a model that gets no pictures. */
function bytesOf(message: ModelMessage, pictureTokens: number): number {
  switch (message.role) {
    case 'user':
      return bytes(message.text) + AROUND_MESSAGE + (pictureTokens === 0 ? 0 : sentPictures(message).reduce((all, { about }) => all + bytes(about) + AROUND_MESSAGE + pictureTokens, 0))
    case 'tool':
      return bytes(message.text) + bytes(message.name) + bytes(message.callId) + AROUND_MESSAGE
    case 'assistant': {
      const note = noteOf(message.vendor)
      const plain = bytes(message.text) + bytes(JSON.stringify(message.toolCalls))
      return Math.max(plain, note ? bytes(JSON.stringify(note.parts)) : 0) + AROUND_MESSAGE
    }
  }
}

/** Names the beginning of a conversation, up to and without the message at `end`. */
export function beginningOf(request: ModelRequest, end = request.messages.length): string {
  return createHash('sha256')
    .update(JSON.stringify([request.instructions, request.tools, request.messages.slice(0, end)]))
    .digest('hex')
    .slice(0, 32)
}

/**
 * The most tokens that the vendor can count for the input. When it has counted the beginning of this conversation
 * already, with an earlier answer of the same model, only what came after it is counted by its length.
 */
export function mostInputTokens(request: ModelRequest, place: { connection: string; model: string }, contextTokens: number | null, pictureTokens = 0): number {
  let most = 0
  let index = request.messages.length - 1
  let counted: number | null = null
  for (; index >= 0; index--) {
    const message = request.messages[index]!
    if (message.role === 'assistant') {
      const note = noteOf(message.vendor)
      if (note?.tokens != null && note.connection === place.connection && note.model === place.model && note.countedFor === beginningOf(request, index)) {
        counted = note.tokens + AROUND_MESSAGE
        break
      }
    }
    most += bytesOf(message, pictureTokens)
  }
  if (counted === null) {
    most += bytes(request.instructions) + bytes(JSON.stringify(request.tools)) + AROUND_REQUEST
  } else {
    most += counted
  }
  // A vendor refuses what is longer than the model can read
  return contextTokens === null ? most : Math.min(most, contextTokens)
}

/** No usual text has fewer tokens than this for its length, so a model with less room cannot read it. */
const MOST_BYTES_FOR_A_TOKEN = 8
export const leastInputTokens = (request: ModelRequest): number =>
  Math.floor((bytes(request.instructions) + bytes(JSON.stringify(request.tools)) + request.messages.reduce((all, message) => all + bytes(message.text), 0)) / MOST_BYTES_FOR_A_TOKEN)

export const mostOutputTokens = (request: ModelRequest, thinking: boolean): number =>
  Math.max(LEAST_OUTPUT_TOKENS, request.maxOutputTokens) + (thinking ? MOST_THINKING_TOKENS : 0)
