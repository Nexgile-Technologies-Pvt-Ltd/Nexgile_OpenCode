/**
 * Asking an MCP server of the customer (docs/specs/other-systems.md). The protocol is the SDK's; each call leaves through the
 * connection's session (../connections/session.ts), so it goes to the host of the connection's address and nowhere else, never to a
 * private network, with the connection's token and our name.
 *
 * - Only Streamable HTTP: a server of the older kind (HTTP with SSE at two addresses) is `not_mcp`.
 * - We ask and the server answers. It gets no way to ask us, or a model of ours, for anything: no stream is kept open for that, and
 *   we name no ability of ours (sampling, elicitation, roots).
 * - What it says is data. A tool with a name that no agent could call, and one whose input is larger than we keep, is left out.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type CallToolResult, ErrorCode, McpError, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { type ConnectionToolKind, KNOWLEDGE_CONNECTION_LIMITS, SYSTEM_LIMITS } from '@nexgile/platform-client'
import { ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionSession } from '../connections/session.ts'

export interface FoundTool {
  name: string
  title: string | null
  description: string | null
  inputSchema: Record<string, unknown>
  does: ConnectionToolKind
}

export const TOOL_DESCRIPTION_CHARS = 4000
const TOOL_NAME = /^[\w./:-]{1,128}$/
const TOOL_SCHEMA_BYTES = 32 * 1024
const PAGES = 10

const notMcp = () => new ConnectionProblem('not_mcp', 'There is no MCP server at this address, or it is of the older kind that uses two addresses.')

/** Counts what is read of an answer, so that a server that never stops is given up. */
function capped(stream: ReadableStream<Uint8Array>, maxBytes: number): ReadableStream<Uint8Array> {
  let total = 0
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength
        if (total > maxBytes) controller.error(new ConnectionProblem('unreachable', 'The answer of the system is too large.'))
        else controller.enqueue(chunk)
      },
    }),
  )
}

/** The SDK's `fetch`, through the connection's session. */
function fetchThrough(session: ConnectionSession, signal: AbortSignal) {
  return async (_url: string | URL, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET'
    // the stream on which a server would speak without being asked
    if (method !== 'POST') return new Response(null, { status: 405 })
    const signals = [signal, init.signal].filter((s): s is AbortSignal => s != null)
    const res = await session.request(session.config.address!, {
      method,
      headers: Object.fromEntries(new Headers(init.headers)),
      body: typeof init.body === 'string' ? init.body : '',
      stream: true,
      signal: AbortSignal.any(signals),
    })
    const empty = res.status === 202 || res.status === 204
    return new Response(empty ? null : res.stream ? capped(res.stream, SYSTEM_LIMITS.answerBytes) : (res.body as Uint8Array<ArrayBuffer>), { status: res.status, headers: res.headers })
  }
}

/** Speaks with the server while `work` runs. What goes wrong is a `ConnectionProblem`, or the server's own refusal (`McpError`). */
export async function withServer<T>(session: ConnectionSession, signal: AbortSignal, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'nexgile-specs', version: '1.0.0' }, { capabilities: {} })
  const transport = new StreamableHTTPClientTransport(new URL(session.config.address!), { fetch: fetchThrough(session, signal) })
  // what fails in the background of a call fails the call too, and is told there
  client.onerror = () => {}
  try {
    await client.connect(transport, { signal })
  } catch (err) {
    await client.close().catch(() => {})
    throw err instanceof ConnectionProblem ? err : signal.aborted ? new ConnectionProblem('unreachable', 'The system did not answer in time.') : notMcp()
  }
  try {
    return await work(client)
  } catch (err) {
    if (signal.aborted && !(err instanceof ConnectionProblem)) throw new ConnectionProblem('unreachable', 'The system did not answer in time.')
    throw err
  } finally {
    await client.close().catch(() => {})
  }
}

const words = (text: unknown, max: number): string | null => {
  if (typeof text !== 'string') return null
  // line breaks stay
  const clean = text.replace(/(?![\n\t])[\p{Cc}\p{Bidi_C}]/gu, ' ').trim()
  return clean === '' ? null : [...clean].slice(0, max).join('')
}

/** What a server says of a tool. Its default for one that says nothing is that it may write, so nothing said is not "reads". */
export function doesOf(tool: Pick<Tool, 'annotations'>): ConnectionToolKind {
  const { readOnlyHint, destructiveHint } = tool.annotations ?? {}
  if (readOnlyHint === true) return 'reads'
  return readOnlyHint === false || destructiveHint === true ? 'writes' : 'unsaid'
}

function foundTool(tool: Tool): FoundTool | null {
  const schema = tool.inputSchema as Record<string, unknown>
  if (!TOOL_NAME.test(tool.name) || JSON.stringify(schema).length > TOOL_SCHEMA_BYTES) return null
  return { name: tool.name, title: words(tool.title ?? tool.annotations?.title, KNOWLEDGE_CONNECTION_LIMITS.toolTitleChars), description: words(tool.description, TOOL_DESCRIPTION_CHARS), inputSchema: schema, does: doesOf(tool) }
}

/** What the server can do, in its own order; the first ones when there are more than we keep. */
export async function toolsOf(session: ConnectionSession, signal: AbortSignal): Promise<FoundTool[]> {
  return withServer(session, signal, async (client) => {
    if (!client.getServerCapabilities()?.tools) return []
    const found = new Map<string, FoundTool>()
    let cursor: string | undefined
    for (let page = 0; page < PAGES && found.size < KNOWLEDGE_CONNECTION_LIMITS.tools; page++) {
      const answer = await client.listTools(cursor ? { cursor } : {}, { signal }).catch((err: unknown) => {
        throw err instanceof ConnectionProblem ? err : new ConnectionProblem('unreachable', 'The system did not say what it can do.')
      })
      for (const tool of answer.tools) {
        const one = foundTool(tool)
        if (one && !found.has(one.name)) found.set(one.name, one)
      }
      cursor = answer.nextCursor
      if (!cursor) break
    }
    return [...found.values()].slice(0, KNOWLEDGE_CONNECTION_LIMITS.tools)
  })
}

/** What a tool answered. `refused`: the system said that it could not do it, and `text` holds why in its words. */
export interface SystemAnswer {
  text: string
  refused: boolean
  /** Pictures, sound and files that were left out: the agent reads text. */
  leftOut: number
}

type Block = CallToolResult['content'][number]

function textOf(block: Block): string | null {
  if (block.type === 'text') return block.text
  if (block.type === 'resource') return 'text' in block.resource && typeof block.resource.text === 'string' ? `${block.resource.uri}\n${block.resource.text}` : null
  if (block.type === 'resource_link') return [block.title ?? block.name, block.uri, block.description].filter(Boolean).join('\n')
  return null
}

/** Uses one tool of the system. */
export async function useTool(session: ConnectionSession, signal: AbortSignal, name: string, args: Record<string, unknown>): Promise<SystemAnswer> {
  return withServer(session, signal, async (client) => {
    let answer: CallToolResult
    try {
      answer = (await client.callTool({ name, arguments: args }, undefined, { signal })) as CallToolResult
    } catch (err) {
      if (!(err instanceof McpError) || err.code === ErrorCode.RequestTimeout || err.code === ErrorCode.ConnectionClosed) {
        throw err instanceof ConnectionProblem ? err : new ConnectionProblem('unreachable', 'The system could not answer.')
      }
      return { text: words(err.message, 2000) ?? '', refused: true, leftOut: 0 }
    }
    const texts = (answer.content ?? []).map(textOf)
    const said = texts.filter((t): t is string => t !== null && t.trim() !== '')
    // a system may answer in fields alone
    if (said.length === 0 && answer.structuredContent) said.push(JSON.stringify(answer.structuredContent, null, 1))
    return { text: said.join('\n\n'), refused: answer.isError === true, leftOut: texts.filter((t) => t === null).length }
  })
}
