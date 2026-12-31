/**
 * One workflow or one agent as a tool over MCP (TLK-3): a server over Streamable HTTP for the protocol 2026-07-28 and the older versions, without a session. Each
 * request stands for itself and builds its own server with the few tools that it gets, so any process of the Runtime can answer it. Who asks, and what a tool
 * does, is decided by whoever calls `fetch`: this file only speaks the protocol. docs/agents/ready-code.md
 */
import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import type { JsonObject } from '../contracts/index.ts'

/** The most bytes of one request. */
export const MOST_BODY_BYTES = 1024 * 1024
/** So long a call keeps its caller waiting at most: below the 30 seconds that most clients wait when nobody sets it. */
export const ANSWER_WITHIN_MS = 25_000

export interface ToolAnswer {
  /** Has a `state` that says what became of the call. */
  answer: JsonObject
  /** Nothing was done, and the words say why. That something is not done yet is no error. */
  isError: boolean
}

export interface ReadyTool {
  name: string
  title: string
  description: string
  /** JSON Schema of an object. */
  input: JsonObject
  isReadOnly: boolean
  call(input: JsonObject): Promise<ToolAnswer>
}

export interface ReadyServer {
  /** How the server names itself, such as `nexgile-refund`. */
  name: string
  instructions: string
  tools: readonly ReadyTool[]
}

export interface ToolHandler {
  fetch(request: Request, server: ReadyServer): Promise<Response>
}

export interface ToolHandlerOptions {
  /** The version of the Runtime. */
  version: string
  /** What went wrong beside an answer, for the log. Never the text of a request. */
  onError?(error: Error): void
  answerWithinMs?: number
}

export const NOT_ANSWERED = 'This could not be answered now, and the work may have begun. Look with the other tool of this server, or ask a person who works here, before you ask for the same again.'

/** What a workflow takes, the Runtime itself checks and says field by field. So every object comes through to it. */
const anything: NonNullable<Parameters<typeof fromJsonSchema>[1]> = { getValidator: () => (input) => ({ valid: true, data: input as never, errorMessage: undefined }) }
const shown = ({ answer, isError }: ToolAnswer) => ({ content: [{ type: 'text' as const, text: JSON.stringify(answer) }], structuredContent: answer as Record<string, unknown>, isError })
const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)))

export function createToolHandler({ version, onError, answerWithinMs = ANSWER_WITHIN_MS }: ToolHandlerOptions): ToolHandler {
  const answered = async (ask: () => Promise<ToolAnswer>) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<ToolAnswer>((resolve) => {
      timer = setTimeout(() => resolve({ answer: { state: 'not_known_yet', message: NOT_ANSWERED }, isError: true }), answerWithinMs)
    })
    // the words of such an error can name a server or a table: they go to the log and not to the caller
    const work = (async () => await ask())().catch((error: unknown): ToolAnswer => {
      onError?.(asError(error))
      return { answer: { state: 'not_known_yet', message: NOT_ANSWERED }, isError: true }
    })
    try {
      return shown(await Promise.race([work, late]))
    } finally {
      clearTimeout(timer)
    }
  }
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const wanted = authInfo?.extra?.server as ReadyServer | undefined
      if (!wanted) throw new Error('A tool was asked for without its server.')
      const server = new McpServer({ name: wanted.name, version }, { capabilities: { tools: { listChanged: false } }, instructions: wanted.instructions })
      for (const { name, title, description, input, isReadOnly, call } of wanted.tools) {
        server.registerTool(name, { title, description, inputSchema: fromJsonSchema<JsonObject>(input, anything), annotations: { readOnlyHint: isReadOnly } }, (given) => answered(() => call(given ?? {})))
      }
      return server
    },
    {
      legacy: 'stateless',
      maxRequestBodySize: MOST_BODY_BYTES,
      // there is nothing to listen to: it keeps no connection open
      maxSubscriptions: 0,
      onerror: (error) => onError?.(error),
      logger: { warn: (...words) => onError?.(new Error(words.map(String).join(' '))) },
    },
  )
  return {
    async fetch(request, server) {
      const response = await handler.fetch(request, { authInfo: { token: '', clientId: server.name, scopes: [], extra: { server } } })
      // an answer can hold what stands in a case: nothing between the Runtime and the caller keeps it
      response.headers.set('cache-control', 'no-store')
      return response
    },
  }
}
