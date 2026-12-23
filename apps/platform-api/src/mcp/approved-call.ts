/**
 * AUTO-1.2: a pending call of an automation's run that a person approved, made through the Specs MCP server as if the
 * run's turn had made it: as the run-as person (their role decides, as for every call), through the first-party client
 * `nexgile-specs-agent` with a short token of the person's grant bound to that turn, with the automation's attribution
 * (Automation "<name>", the run and its chat) and the run's tools. The call is recorded like any other
 * (`mcp.tool_called`). It runs with the pending call's id as its `requestId`, so a second attempt of the same call
 * answers the first one's result instead of making it twice.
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
import { specsActorOf } from './actor.ts'
import type { AgentTurnRef } from './agent-turn.ts'
import { newCallScope, toolCallRecorder } from './audit.ts'
import { SPECS_AGENT_CLIENT_ID } from './client-tools.ts'
import { createMcpMetrics } from './metrics.ts'
import { createSpecsMcpServer } from './server.ts'
import type { McpStore } from './store.ts'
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

/** Makes an approved call (see the module comment). Never throws for a tool's refusal: that is its result. */
export async function runApprovedCall(deps: AppDeps, store: McpStore, input: ApprovedCallInput, req: ApprovedCallRequest): Promise<PendingCallResult> {
  const now = new Date(deps.now())
  // SRC-15: the run's next turn reads what the call answers
  const { model } = await deps.db.withOrg(
    input.orgId,
    async (tx) =>
      connectionOfTurn(tx, input.projectId, choiceOfChat(await readChat(tx, input.chatId)), {
        modelsOn: deps.flags.isEnabled('specs.agent_chat_models', { orgId: input.orgId, userId: input.runAsUserId }),
        hosted: hostedModelGate(deps),
      }),
    { userId: input.runAsUserId, name: 'automations.pending_call_model' },
  )
  const token = await issueInternalAgentToken(deps.db, {
    userId: input.runAsUserId,
    orgId: input.orgId,
    projectId: input.projectId,
    scopes: ['specs:read', 'specs:write'],
    ttlSeconds: TOKEN_TTL_SECONDS,
    now,
    turn: { chatId: input.chatId, messageId: input.messageId },
    model,
  })
  try {
    const principal: OAuthPrincipal = {
      kind: 'oauth',
      userId: input.runAsUserId,
      clientId: SPECS_AGENT_CLIENT_ID,
      clientName: INTERNAL_AGENT_CLIENT_SEED.clientName,
      grantId: token.grantId,
      scopes: token.scopes,
      resource: new URL('/mcp', deps.config.publicUrl).href,
      expiresAt: Math.floor(token.expiresAt.getTime() / 1000),
    }
    const turn: AgentTurnRef = { orgId: input.orgId, chatId: input.chatId, messageId: input.messageId, model, automation: { ...input.automation, approved: true } }
    const metrics = createMcpMetrics(deps.metrics.registry)
    const server = createSpecsMcpServer(
      { app: deps, store },
      {
        principal,
        actor: specsActorOf(principal, null, turn),
        agentTurn: turn,
        client: null,
        requestId: req.requestId,
        meta: req.meta,
        log: req.log,
        signal: AbortSignal.timeout(TOOL_TIMEOUT_MS + 5_000),
        scope: newCallScope(),
        recordCall: toolCallRecorder(deps, metrics, { principal, client: null, meta: req.meta, log: req.log }),
      },
    )
    try {
      return resultOf(await callRegisteredTool(server, input.tool, argumentsOf(input.tool, input.callId, input.arguments)))
    } finally {
      await server.close()
    }
  } finally {
    await revokeInternalAgentToken(deps.db, token.accessToken, new Date(deps.now())).catch((err: unknown) => {
      req.log.warn('Approved call token could not be revoked', { event: 'automations.pending_call_token', err })
    })
  }
}
