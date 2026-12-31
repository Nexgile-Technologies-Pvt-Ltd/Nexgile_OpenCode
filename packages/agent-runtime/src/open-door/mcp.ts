/**
 * The open door as an MCP server over Streamable HTTP (ADK-7). It answers clients of the protocol 2026-07-28 and of the older versions,
 * without a session: each request stands for itself, so any process of the Runtime can answer it. An answer is one JSON body for a
 * client of 2026-07-28 and one event of a stream that ends at once for an older client.
 *
 * Who asks is decided before this file: `fetch` gets the agent that the access key belongs to. Each request builds its own server with
 * the tools of that agent alone, so a tool of somebody else is not in the list and cannot be called.
 */
import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import { CHOICES_HEADER, choicesInHeader, NO_CHOICES_IN_HEADER } from '../connection-choices/index.ts'
import type { JsonObject } from '../contracts/index.ts'
import { isCaseId, type DoorAnswer, type OpenDoor, type OutsideAgent } from './door.ts'

/** The header with which the program around an agent says which case its calls belong to. Not the model: it could make one up. */
export const CASE_HEADER = 'nexgile-case'
/** With which of several connections of the area a new case works: `supplier=south, ledger=de`. From the program around the agent too. */
/** The door's own tools. An id of a package has no underscore, so no read or action can have these names. */
export const APPROVAL_TOOL = 'state_of_approval'
export const CLOSE_TOOL = 'close_case'
/** The most bytes of one request. The input of a tool is a small object; a larger body is refused before it is read as JSON. */
export const MOST_BODY_BYTES = 1024 * 1024

/** Beside the description of an action that is done once for each case, in a list that was asked for without a case. */
const SAYS_NEEDS_CASE = 'It is done once for each case, so it is refused without one: the request has to carry the header Nexgile-Case with the id of the case.'

/**
 * What the header can carry in one way only: the signs of ASCII. One client sends `ü` in UTF-8, another one in Latin-1 and a third one not at
 * all, so the same letter would be two cases, and nobody would hear of it.
 */
const isPlain = (caseId: string): boolean => /^[\x20-\x7e]*$/.test(caseId)
const NOT_PLAIN: DoorAnswer = {
  state: 'refused',
  code: 'bad_input',
  message: 'The header Nexgile-Case can carry only the letters a to z, digits and signs such as "-", because programs send all others in different ways. This call did nothing. The program around the agent has to name the case with these alone.',
}

const NO_CHOICES: DoorAnswer = { state: 'refused', code: 'bad_input', message: `${NO_CHOICES_IN_HEADER} This call did nothing. The program around the agent has to send it so.` }

/** For an error inside the door. Nobody looked at where it came from, so the words leave open what this call and an earlier one did. */
export const NOT_ANSWERED = 'This could not be answered now, and it may have happened. Ask for the same again later to hear how it stands: it is done at most once.'

/**
 * So long a call of a tool keeps its caller waiting, at most. The work behind a call can take minutes: a business system that answers
 * slowly, one that said yes and does not show it yet (the gateway looks until the `late` of the check is over, 5 minutes when the action
 * says nothing), or a database that is away. No kit waits that long, and a proxy answers 504 after its own time. So the door answers in
 * time, in its own words. 25 seconds is below the 30 and 60 seconds that most kits wait when nobody sets it, and below the 60 seconds of a
 * proxy as it comes.
 */
export const ANSWER_WITHIN_MS = 25_000
/** For a call that is not over in that time. It says nothing about how it ends, and the same call again does. */
export const TAKES_LONG = 'This is not answered yet: it takes longer than a call waits here. It may have happened, or may still happen. Ask for the same again later to hear how it stands: it is done at most once.'

const INSTRUCTIONS = [
  'These tools read and change business systems. Each call is checked, counted against limits and written down.',
  'Every answer has a "state". "done": it happened. "refused": a rule said no, and this call did nothing; "message" says why. Do not try to get the same in another way.',
  `"waits_for_approval": a person has to say yes first; nothing has happened. Ask with the tool ${APPROVAL_TOOL} later, not more often than once a minute.`,
  '"failed": this call did nothing, and you may ask again.',
  '"not_known_yet": it could not be checked now, or it takes longer than a call waits. It may have happened, in this call or in an earlier one for the same, so do not say that it did not. Ask for the same again later: it is done at most once.',
  '"unknown": nobody knows yet whether it happened, and a person looks at it. Do not ask for it in another way. Ask for the same again later to hear how it ended.',
  'A sign in square brackets in an answer, such as "[card 1 ...]" or "[iban 2 ...]", stands for a value that you may not see. "[person 1 ...]" and "[person 1.2 ...]" are one person, whose name is written in two ways. Where the value belongs in an input, write the whole sign exactly as you read it. Never make one up.',
].join(' ')

export interface DoorHandlerOptions {
  /** The version of the Runtime, as the server names itself. */
  version: string
  /** What went wrong beside an answer, for the log. Never the text of a request. */
  onError?(error: Error): void
  /** So long a call of a tool keeps its caller waiting at most, in milliseconds. `ANSWER_WITHIN_MS` without it. */
  answerWithinMs?: number
}

export interface DoorHandler {
  /** Answers one request of this agent. The caller has checked its access key. Rejects when the tools of the agent cannot be read, as while the database is away. */
  fetch(request: Request, agent: OutsideAgent): Promise<Response>
}

/** The gateway decides whether an input fits, and writes a refusal down. So the server lets every object through to it. */
const anything: NonNullable<Parameters<typeof fromJsonSchema>[1]> = { getValidator: () => (input) => ({ valid: true, data: input as never, errorMessage: undefined }) }

export function createDoorHandler(door: OpenDoor, { version, onError, answerWithinMs = ANSWER_WITHIN_MS }: DoorHandlerOptions): DoorHandler {
  /**
   * The answer of the door as the result of a tool. What goes wrong inside goes to the log and not to the agent: the words of such an
   * error can name a server or a table. The agent may ask for the same again, because the same request is done at most once.
   *
   * A call that is not over in time is answered with "not known yet". From then on it is a call whose caller has gone away, and the
   * gateway treats it so: an action that has left for the business system is brought to its end, and one that has not left does not
   * leave any more. What goes wrong later still reaches the log.
   */
  const answered = async (ask: (signal: AbortSignal) => Promise<DoorAnswer>, asking?: AbortSignal) => {
    const answeredBefore = new AbortController()
    const signal = asking ? AbortSignal.any([asking, answeredBefore.signal]) : answeredBefore.signal
    const work = (async () => shown(await ask(signal)))().catch((error: unknown) => {
      // the end of a wait that the door itself ended is no error
      const isOwnEnd = answeredBefore.signal.aborted && (error === answeredBefore.signal.reason || (error instanceof Error && error.name === 'AbortError'))
      if (!isOwnEnd) onError?.(error instanceof Error ? error : new Error(String(error)))
      // the error may have come after the gateway did it, or while an earlier call was looked up: never "nothing happened"
      return shown({ state: 'not_known_yet', code: 'unavailable', message: NOT_ANSWERED })
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<ReturnType<typeof shown>>((resolve) => {
      timer = setTimeout(() => {
        answeredBefore.abort(new DOMException('The door has answered that this call takes long.', 'AbortError'))
        resolve(shown({ state: 'not_known_yet', code: 'takes_long', message: TAKES_LONG }))
      }, answerWithinMs)
    })
    try {
      return await Promise.race([work, late])
    } finally {
      clearTimeout(timer)
    }
  }
  /** Why the tools of an agent could not be read. The library would say only "Internal server error" of it. */
  const unread = new WeakMap<object, unknown>()
  const handler = createMcpHandler(
    async ({ authInfo, requestInfo }) => {
      const agent = authInfo?.extra?.agent as OutsideAgent | undefined
      if (!agent) throw new Error('The open door was asked without an agent.')
      const sent = requestInfo?.headers.get(CASE_HEADER) ?? null
      const caseId = sent === null || sent === '' ? null : sent
      const isRefused = caseId !== null && !isPlain(caseId)
      const connections = choicesInHeader(requestInfo?.headers.get(CHOICES_HEADER) ?? null)
      // the list is made new for each request, and nobody is told when it changes: a client asks again
      const server = new McpServer({ name: 'nexgile-open-door', version }, { capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS })
      // with a case: the tools as the release of its open run has them, because its calls are checked by that release
      const tools = await door.tools(agent, isRefused ? null : caseId).catch((error: unknown) => {
        unread.set(authInfo!.extra!, error)
        throw error
      })
      for (const tool of tools) {
        server.registerTool(
          tool.name,
          { title: tool.title, description: caseId === null && tool.needsCase ? `${tool.description} ${SAYS_NEEDS_CASE}` : tool.description, inputSchema: fromJsonSchema<JsonObject>(tool.input, anything), annotations: { readOnlyHint: tool.ref.kind === 'read' } },
          (input, ctx) => answered(async (signal) => (isRefused ? NOT_PLAIN : connections === null ? NO_CHOICES : door.call(agent, { tool: tool.name, input: input ?? {}, caseId, ...(connections && { connections }) }, signal)), ctx.mcpReq.signal),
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
          return answered((signal) => door.approval(agent, approvalId, signal), ctx.mcpReq.signal)
        },
      )
      // only the program around the agent knows the case, so the tool is there only when it named one
      if (caseId !== null && !isRefused && isCaseId(caseId)) {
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
      const extra = { agent }
      const response = await handler.fetch(request, { authInfo: { token: '', clientId: `${agent.areaId}/${agent.package}/${agent.agentId}`, scopes: [], extra } })
      // no tool was asked, so nothing happened: the program around the door says it as of everything else that it cannot do now
      if (unread.has(extra)) throw unread.get(extra)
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
    isError: answer.state === 'refused' || answer.state === 'failed' || answer.state === 'not_known_yet' || answer.state === 'unknown',
  }
}
