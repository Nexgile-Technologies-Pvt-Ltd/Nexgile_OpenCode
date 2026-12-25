import type { Decimal, Json, JsonObject } from './json.ts'

export interface ModelToolCall {
  /** Given by the model. Its result goes back under the same id. */
  callId: string
  name: string
  /** As the model wrote it. It is not checked yet. */
  input: JsonObject
}

/** What was said so far. Texts from documents and systems are only ever in `tool` and `user` messages, never in the instructions. */
export type ModelMessage =
  | { role: 'user'; text: string }
  | {
      role: 'assistant'
      text: string
      toolCalls: ModelToolCall[]
      /** What the vendor wants to get back unchanged, such as a signed thought. Nobody else reads it. */
      vendor: Json
    }
  | { role: 'tool'; callId: string; name: string; text: string; isError: boolean }

export interface ModelTool {
  name: string
  /** The description from the package, never the one that a server sends. */
  description: string
  /** JSON Schema. */
  input: JsonObject
}

export interface ModelRequest {
  areaId: string
  /** The name of the role in `models.yaml`: `main`, `reserve`, `judge`. The settings of the area say which model it is. */
  role: string
  instructions: string
  messages: ModelMessage[]
  tools: ModelTool[]
  /** The most tokens that the answer may have. */
  maxOutputTokens: number
}

/** The model that answered, by its exact name and version, for the record. */
export interface ModelName {
  /** The name of the connection of the area. */
  connection: string
  model: string
  /** The version that the vendor named in its answer, or null. */
  version: string | null
}

export interface ModelUsage {
  /** Tokens that were neither read from nor written to a cache. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** The vendor sent no numbers: they are the highest that are possible. */
  estimated: boolean
}

export type ModelFailure =
  | 'no_connection'
  | 'rate_limited'
  | 'server_error'
  /** The stream ended in the middle of the answer. What came is thrown away. */
  | 'broken_answer'
  /** The key or the right to use the model is missing. */
  | 'not_allowed'
  | 'model_gone'
  /** The messages are longer than the model can read. */
  | 'too_long'
  /** The vendor's own filter refused. */
  | 'filtered'
  | 'price_unknown'
  | 'bad_request'

export type ModelAnswer =
  | {
      kind: 'answer'
      message: Extract<ModelMessage, { role: 'assistant' }>
      /** `length`: the answer is cut at `maxOutputTokens`. It must not be used as a whole one. */
      ended: 'finished' | 'tool_calls' | 'length'
      model: ModelName
      usage: ModelUsage
      /** In US dollars. */
      costUsd: Decimal
    }
  | {
      kind: 'failed'
      code: ModelFailure
      message: string
      /** How long the vendor asks to wait, or null. */
      retryAfterMs: number | null
      model: ModelName | null
      /** What it cost all the same. */
      costUsd: Decimal
    }

/** Calls a model (RTM-5). Which one, with which key and at which price, stands in the settings of the area, not in a package. */
export interface ModelClient {
  /**
   * The most that this call can cost, for the check of a budget before it is made. `price_unknown` when the settings hold no price: an agent
   * with a limit of money then does not call.
   *
   * - Repeat: the same request costs the same, until somebody changes the price.
   * - Restart: nothing is kept.
   * - Cancel: does not concern it.
   */
  highestCost(request: ModelRequest): Promise<{ kind: 'cost'; usd: Decimal } | { kind: 'price_unknown'; model: ModelName }>

  /**
   * One call. A failure is an answer, not an exception; it rejects only for a cancel. It repeats what may pass (429, 5xx, no connection) by
   * itself for a short time, and takes the reserve model only when the settings and the release allow it.
   *
   * - Repeat: a second call costs money again. The caller keeps the answer as a durable step.
   * - Restart: an answer that was not kept is lost and paid.
   * - Cancel: ends the call at the vendor and rejects with the reason of `signal`.
   */
  call(request: ModelRequest, signal?: AbortSignal): Promise<ModelAnswer>
}
