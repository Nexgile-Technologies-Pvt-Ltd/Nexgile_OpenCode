/**
 * AUTO-1.2: a pending call of an automation's run that a person approved, made through the Specs MCP server as if the
 * run's turn had made it: as the run-as person (their role decides, as for every call), through the first-party client
 * `nexgile-specs-agent` with a short token of the person's grant bound to that turn, with the automation's attribution
 * (Automation "<name>", the run and its chat) and the run's tools. The call is recorded like any other
 * (`mcp.tool_called`). It runs with the pending call's id as its `requestId`, so a second attempt of the same call
 * answers the first one's result instead of making it twice.
 *
 * TRC-9: a call that waited because its text rests on restricted files is made in the same way (`runHeldCall`), of a chat, of an
 * automation's run, and of a connected program, which it is made as.
 */
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { SPECS_MCP_TOOLS, type SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import type { ApprovedCallInput, PendingCallResult } from '../automations/pending-calls.ts'
import { RESULT_TEXT_CHARS } from '../automations/pending-calls.ts'
import type { OAuthPrincipal } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { hostedModelGate } from '../modules/ai-settings/hosted-model.ts'
import { INTERNAL_AGENT_CLIENT_SEED } from '../modules/oauth/internal-agent-client.ts'
import { issueInternalAgentToken, revokeInternalAgentToken } from '../modules/oauth/internal-agent.ts'
import type { Logger } from '../observability/logger.ts'
import type { SpecsRequestMeta } from '../specs/activity.ts'
import { choiceOfChat, connectionOfTurn } from '../specs/agent-chat/models.ts'
import { readChat } from '../specs/agent-chat/store.ts'
import { withRestricted } from '../specs/restricted/carry.ts'
import type { RestrictedFile } from '../specs/restricted/files.ts'
import type { HeldRow } from '../specs/restricted/held.ts'
import { specsActorOf, type McpClientInfo, type McpPrincipal } from './actor.ts'
import type { AgentTurnRef } from './agent-turn.ts'
import { newCallScope, toolCallRecorder } from './audit.ts'
import { SPECS_AGENT_CLIENT_ID } from './client-tools.ts'
import { createMcpMetrics } from './metrics.ts'
import { createSpecsMcpServer } from './server.ts'
import { ofThePlatform } from '../modules/address-lists/came-from.ts'
import { programPrincipal } from './restricted.ts'
import { boundTurn, type McpStore } from './store.ts'
import { callRegisteredTool, TOOL_TIMEOUT_MS } from './tools/define.ts'

/** How long the approved call's token lives (the call itself stops after `TOOL_TIMEOUT_MS`). */
const TOKEN_TTL_SECONDS = 120

/** The request the approval came in: its id, address and user agent, and its log. */
export interface ApprovedCallRequest {
  requestId: string
  meta: SpecsRequestMeta
  log: Logger
}

/** The pending call's `requestId`: a write tool's call made twice answers the first result. */
const requestIdOf = (callId: string): string => `pc-${callId.replace(/-/g, '')}`.slice(0, 64)

/** The arguments the tool gets: the stored ones, with the pending call's `requestId` when the tool takes one. */
function argumentsOf(tool: string, callId: string, args: Record<string, unknown>): Record<string, unknown> {
  const def = SPECS_MCP_TOOLS[tool as SpecsMcpToolName]
  const takesRequestId = def?.access === 'write' && 'shape' in def.input && Object.hasOwn((def.input as { shape: object }).shape, 'requestId')
  return takesRequestId ? { ...args, requestId: requestIdOf(callId) } : { ...args }
}

/** What a tool answered, as a pending call keeps it: `ok` or the error's code, and its text (cut). */
export function resultOf(answer: CallToolResult | null): PendingCallResult {
  if (!answer) return { code: 'forbidden', text: 'This tool is not available to this automation any more.' }
  const text = answer.content
    .filter((c): c is { type: 'text'; text: string } => c.type === 'text' && typeof (c as { text?: unknown }).text === 'string')
    .map((c) => c.text)
    .join('\n')
  const cut = [...text].slice(0, RESULT_TEXT_CHARS).join('')
  if (!answer.isError) return { code: 'ok', text: cut }
  const code = (answer.structuredContent as { code?: unknown } | undefined)?.code
  return { code: typeof code === 'string' ? code.slice(0, 64) : 'internal', text: cut }
}

/** A call of a turn that ended: whose, of which answer, and the tools' place. */
interface TurnCall {
  orgId: string
  projectId: string
  userId: string
  callId: string
  tool: string
  arguments: Record<string, unknown>
  turn: AgentTurnRef
}

/** Makes an approved call (see the module comment). Never throws for a tool's refusal: that is its result. */
export async function runApprovedCall(deps: AppDeps, store: McpStore, input: ApprovedCallInput, req: ApprovedCallRequest): Promise<PendingCallResult> {
  const { orgId, projectId, chatId, messageId, runAsUserId: userId, callId, tool } = input
  return runTurnCall(deps, store, { orgId, projectId, userId, callId, tool, arguments: input.arguments, turn: { orgId, chatId, messageId, automation: { ...input.automation, approved: true } } }, req)
}

async function runTurnCall(deps: AppDeps, store: McpStore, input: TurnCall, req: ApprovedCallRequest): Promise<PendingCallResult> {
  const now = new Date(deps.now())
  // SRC-15: the run's next turn reads what the call answers
  const { model } = await deps.db.withOrg(
    input.orgId,
    async (tx) =>
      connectionOfTurn(tx, input.projectId, choiceOfChat(await readChat(tx, input.turn.chatId)), {
        modelsOn: deps.flags.isEnabled('specs.agent_chat_models', { orgId: input.orgId, userId: input.userId }),
        hosted: hostedModelGate(deps),
      }),
    { userId: input.userId, name: 'automations.pending_call_model' },
  )
  const token = await issueInternalAgentToken(deps.db, {
    userId: input.userId,
    orgId: input.orgId,
    projectId: input.projectId,
    scopes: ['specs:read', 'specs:write'],
    ttlSeconds: TOKEN_TTL_SECONDS,
    now,
    turn: { chatId: input.turn.chatId, messageId: input.turn.messageId },
    model,
  })
  try {
    const principal: OAuthPrincipal = {
      kind: 'oauth',
      userId: input.userId,
      clientId: SPECS_AGENT_CLIENT_ID,
      clientName: INTERNAL_AGENT_CLIENT_SEED.clientName,
      grantId: token.grantId,
      scopes: token.scopes,
      resource: new URL('/mcp', deps.config.publicUrl).href,
      expiresAt: Math.floor(token.expiresAt.getTime() / 1000),
    }
    return await callOnce(deps, store, input, { principal, client: null, turn: { ...input.turn, model } }, req)
  } finally {
    await revokeInternalAgentToken(deps.db, token.accessToken, new Date(deps.now())).catch((err: unknown) => {
      req.log.warn('Approved call token could not be revoked', { event: 'automations.pending_call_token', err })
    })
  }
}

/** One call through a server of its own, as this caller: nothing asks before it any more. */
async function callOnce(deps: AppDeps, store: McpStore, call: Pick<TurnCall, 'callId' | 'tool' | 'arguments'>, by: { principal: McpPrincipal; client: McpClientInfo | null; turn: AgentTurnRef | null }, req: ApprovedCallRequest): Promise<PendingCallResult> {
  const metrics = createMcpMetrics(deps.metrics.registry)
  const { principal, client, turn } = by
  const server = createSpecsMcpServer(
    { app: deps, store },
    {
      principal,
      actor: specsActorOf(principal, client, turn),
      agentTurn: turn,
      client,
      requestId: req.requestId,
      meta: req.meta,
      log: req.log,
      signal: AbortSignal.timeout(TOOL_TIMEOUT_MS + 5_000),
      scope: newCallScope(),
      recordCall: toolCallRecorder(deps, metrics, { principal, client, meta: req.meta, log: req.log }),
    },
  )
  try {
    return resultOf(await callRegisteredTool(server, call.tool, argumentsOf(call.tool, call.callId, call.arguments)))
  } finally {
    await server.close()
  }
}

/** TRC-9: makes a call that waited because its text rests on restricted files, and marks the document that it writes in. */
export async function runHeldCall(deps: AppDeps, store: McpStore, orgId: string, held: HeldRow, files: readonly RestrictedFile[], req: ApprovedCallRequest): Promise<PendingCallResult> {
  if (!held.tool || !held.content || !('arguments' in held.content)) return { code: 'not_found', text: 'This text is gone.' }
  const call = { callId: held.id, tool: held.tool, arguments: held.content.arguments }
  try {
    return await withRestricted(files, async () => {
      if (held.chatId && held.messageId) {
        const turn = await boundTurn(deps.db, { orgId, chatId: held.chatId, messageId: held.messageId })
        return runTurnCall(deps, store, { orgId, projectId: held.projectId, userId: held.personId, ...call, turn: { ...turn, approved: true, ...(turn.automation ? { automation: { ...turn.automation, approved: true } } : {}) } }, req)
      }
      const program = programPrincipal(held)
      // the program was at an address of the organisation when it wrote this; now a person let it through
      if (program) ofThePlatform(program.principal)
      return program ? callOnce(deps, store, call, { ...program, turn: null }, req) : { code: 'not_found', text: 'It is not known any more which program wrote this.' }
    })
  } catch (err) {
    req.log.error('A text that a person let through could not be sent', { event: 'specs.restricted.send_failed', tool: held.tool, err })
    return { code: 'internal', text: 'The server could not complete the call.' }
  }
}
