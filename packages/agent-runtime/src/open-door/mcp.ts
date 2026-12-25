/**
 * The open door as an MCP server over Streamable HTTP (ADK-7). It answers clients of the protocol 2026-07-28 and of the older versions,
 * without a session: each request stands for itself, so any process of the Runtime can answer it. An answer is one JSON body for a
 * client of 2026-07-28 and one event of a stream that ends at once for an older client.
 *
 * Who asks is decided before this file: `fetch` gets the agent that the access key belongs to. Each request builds its own server with
 * the tools of that agent alone, so a tool of somebody else is not in the list and cannot be called.
 */
import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import type { JsonObject } from '../contracts/index.ts'
import { isCaseId, type DoorAnswer, type OpenDoor, type OutsideAgent } from './door.ts'

/** The header with which the program around an agent says which case its calls belong to. Not the model: it could make one up. */
export const CASE_HEADER = 'nexgile-case'
/** The door's own tools. An id of a package has no underscore, so no read or action can have these names. */
export const APPROVAL_TOOL = 'state_of_approval'
export const CLOSE_TOOL = 'close_case'
/** The most bytes of one request. The input of a tool is a small object; a larger body is refused before it is read as JSON. */
export const MOST_BODY_BYTES = 1024 * 1024

const INSTRUCTIONS = [
  'These tools read and change business systems. Each call is checked, counted against limits and written down.',
  'Every answer has a "state". "done": it happened. "refused": nothing happened, and "message" says why; do not try the same again.',
  `"waits_for_approval": a person has to say yes first; nothing has happened. Ask with the tool ${APPROVAL_TOOL} later, not more often than once a minute.`,
  '"failed": nothing happened, and you may ask again. "unknown": nobody knows whether it happened; do not ask again, a person looks at it.',
].join(' ')

export interface DoorHandlerOptions {
  /** The version of the Runtime, as the server names itself. */
  version: string
  /** What went wrong beside an answer, for the log. Never the text of a request. */
  onError?(error: Error): void
}

export interface DoorHandler {
  /** Answers one request of this agent. The caller has checked its access key. */
  fetch(request: Request, agent: OutsideAgent): Promise<Response>
}

/** The gateway decides whether an input fits, and writes a refusal down. So the server lets every object through to it. */
const anything: NonNullable<Parameters<typeof fromJsonSchema>[1]> = { getValidator: () => (input) => ({ valid: true, data: input as never, errorMessage: undefined }) }

export function createDoorHandler(door: OpenDoor, { version, onError }: DoorHandlerOptions): DoorHandler {
  /**
   * The answer of the door as the result of a tool. What goes wrong inside goes to the log and not to the agent: the words of such an
   * error can name a server or a table. The agent may ask for the same again, because the same request is done at most once.
   */
  const answered = async (ask: () => Promise<DoorAnswer>) => {
    try {
      return shown(await ask())
    } catch (error) {
      onError?.(error instanceof Error ? error : new Error(String(error)))
      return shown({ state: 'failed', code: 'unavailable', message: 'This could not be answered now. Ask for the same again later: it is done at most once.' })
    }
  }
  const handler = createMcpHandler(
    async ({ authInfo, requestInfo }) => {
      const agent = authInfo?.extra?.agent as OutsideAgent | undefined
      if (!agent) throw new Error('The open door was asked without an agent.')
      const sent = requestInfo?.headers.get(CASE_HEADER) ?? null
      const caseId = sent === null || sent === '' ? null : sent
      // the list is made new for each request, and nobody is told when it changes: a client asks again
      const server = new McpServer({ name: 'nexgile-open-door', version }, { capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS })
      for (const tool of await door.tools(agent)) {
        server.registerTool(
          tool.name,
          { title: tool.title, description: tool.description, inputSchema: fromJsonSchema<JsonObject>(tool.input, anything), annotations: { readOnlyHint: tool.ref.kind === 'read' } },
          (input, ctx) => answered(() => door.call(agent, { tool: tool.name, input: input ?? {}, caseId }, ctx.mcpReq.signal)),
        )
      }
      server.registerTool(
        APPROVAL_TOOL,
        {
          title: 'How an approval stands',
          description: 'Asks how an approval stands that an earlier answer named ("waits_for_approval"). When the person has said yes, this call does the action and gives its result. Ask at most once a minute.',
          inputSchema: fromJsonSchema<JsonObject>({ type: 'object', properties: { approvalId: { type: 'string', description: 'The approvalId of the earlier answer.' } }, required: ['approvalId'], additionalProperties: false }, anything),
        },
        (input, ctx) => {
          const approvalId = input?.approvalId
          if (typeof approvalId !== 'string' || approvalId === '' || approvalId.length > 200) return answered(async () => ({ state: 'refused', code: 'bad_input', message: 'Give the "approvalId" of the earlier answer.' }))
          return answered(() => door.approval(agent, approvalId, ctx.mcpReq.signal))
        },
      )
      // only the program around the agent knows the case, so the tool is there only when it named one
      if (caseId !== null && isCaseId(caseId)) {
        server.registerTool(
          CLOSE_TOOL,
          { title: 'The case is done', description: 'Says that the work on this case is done. Nothing more is expected for it.', inputSchema: fromJsonSchema<JsonObject>({ type: 'object', properties: {}, additionalProperties: false }, anything) },
          () => answered(() => door.closeCase(agent, caseId)),
        )
      }
      return server
    },
    {
      // an older client is answered too, also without a session
      legacy: 'stateless',
      maxRequestBodySize: MOST_BODY_BYTES,
      // the door has nothing to listen to: it keeps no connection open
      maxSubscriptions: 0,
      onerror: (error) => onError?.(error),
      logger: { warn: (...words) => onError?.(new Error(words.map(String).join(' '))) },
    },
  )
  return {
    async fetch(request, agent) {
      const response = await handler.fetch(request, { authInfo: { token: '', clientId: `${agent.areaId}/${agent.package}/${agent.agentId}`, scopes: [], extra: { agent } } })
      // an answer can hold what a business system said: nothing between the Runtime and the agent keeps it
      response.headers.set('cache-control', 'no-store')
      return response
    },
  }
}

/** The answer as the result of a tool: the same object as text for a model and as data for a program. */
function shown(answer: DoorAnswer) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(answer) }],
    structuredContent: answer as unknown as Record<string, unknown>,
    // "waits_for_approval" and "needs_access" are no errors: nothing went wrong, a person is asked
    isError: answer.state === 'refused' || answer.state === 'failed' || answer.state === 'unknown',
  }
}
