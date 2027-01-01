/**
 * What every tool call of the Specs MCP endpoint leaves behind (HND-01 steps 6 and 13): one PLT-10 audit event
 * `mcp.tool_called`, the call's metrics, and a `mcp.tool_failed` log line when it did not succeed.
 *
 * The event's actor is the person (`{ type: 'user', id }`), or the personal API token a call came with (`{ type:
 * 'api_token', id }`, HND-04, with `clientId` `api_token` and `grantId` null); its organisation and project are where the call found
 * what it acted on (`whoami` and the lists across organisations: the person's organisation when they have one only),
 * null when there is none (a key in none of the person's organisations, a refusal before any lookup); its target is
 * the item key, document id or project the arguments name, or the thread of Cowork that the call found (DOR-3), or the question that it asked (USE-8). Arguments are never stored beyond those identifiers: no
 * comment body, note, quote or document text. Outcomes are PLT-10's: `success`, `denied` (not_found, forbidden, the
 * token's scope) and `failure` (any other tool error, and server failures). A request a rate limit refuses runs no
 * tool and writes no event (it is counted in `mcp_requests_total{status="429"}`). `initialize`, `tools/list` and
 * `ping` are counted in metrics only. The SPC services record the changes themselves too (source `mcp`).
 */
import type { AuditOutcome } from '../audit/sink.ts'
import { AuditDetailsInvalidError } from '../audit/sink.ts'
import type { AppDeps } from '../http/deps.ts'
import type { Logger } from '../observability/logger.ts'
import type { SpecsRequestMeta } from '../specs/activity.ts'
import type { McpClientInfo, McpPrincipal } from './actor.ts'
import { clientKindOf, toolOutcomeOf, type McpMetrics } from './metrics.ts'

/** Where a call acted: filled by the tool's lookups (tools/lookup.ts). */
export interface McpCallScope {
  orgId: string | null
  projectId: string | null
  /** The thread of Cowork that the call was about (DOR-3). */
  threadId?: string
  /** The question to the company's systems that the call asked or looked at (USE-8). */
  questionId?: string
}

export const newCallScope = (): McpCallScope => ({ orgId: null, projectId: null })

/** One finished tool call. `code` is `ok` or the tool error's code (`internal` for a server failure). */
export interface ToolCallRecord {
  tool: string
  code: string
  durationMs: number
  input: unknown
  scope: McpCallScope
}

export type ToolCallRecorder = (call: ToolCallRecord) => Promise<void>

const MAX_TARGET_ID = 200

/** The target of a call's event: the item, document or project its arguments name. */
export function targetOf(input: unknown): { type: 'work_item' | 'spec_document' | 'spec_project'; id: string } | undefined {
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const id = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v.slice(0, MAX_TARGET_ID) : null)
  const item = id(args.item)
  if (item) return { type: 'work_item', id: item }
  const document = id(args.document)
  if (document) return { type: 'spec_document', id: document }
  const project = id(args.project)
  if (project) return { type: 'spec_project', id: project }
  return undefined
}

/** PLT-10's outcome of a call that answered `code`. */
export function auditOutcomeOf(code: string): AuditOutcome {
  if (code === 'ok') return 'success'
  if (code === 'not_found' || code === 'forbidden' || code === 'insufficient_scope') return 'denied'
  return 'failure'
}

export interface RecorderInput {
  principal: McpPrincipal
  client: McpClientInfo | null
  meta: SpecsRequestMeta
  log: Logger
}

/** The recorder of one request's tool calls (route.ts makes one per request). */
export function toolCallRecorder(deps: Pick<AppDeps, 'auditSink'>, metrics: McpMetrics, input: RecorderInput): ToolCallRecorder {
  const { principal, client, meta, log } = input
  const clientKind = clientKindOf(principal.clientId)
  return async (call) => {
    const outcome = toolOutcomeOf(call.code)
    metrics.toolCalls.inc({ tool: call.tool, outcome, client_kind: clientKind })
    metrics.toolDuration.observe({ tool: call.tool }, call.durationMs)
    // server failures are logged where they happen (tools/define.ts), with the error
    if (outcome === 'denied' || outcome === 'refused') log.info('MCP tool call refused', { event: 'mcp.tool_failed', tool: call.tool, code: call.code })
    const { threadId, questionId } = call.scope
    const target = threadId ? { type: 'cowork_thread' as const, id: threadId } : questionId ? { type: 'data_question_across' as const, id: questionId } : targetOf(call.input)
    try {
      await deps.auditSink.record({
        action: 'mcp.tool_called',
        orgId: call.scope.orgId,
        // a personal API token's calls are the token's (PLT-10's api_token actor), as on PLT-14's routes
        actor: principal.kind === 'api_token' ? { type: 'api_token', id: principal.tokenId } : { type: 'user', id: principal.userId },
        ...(target ? { target } : {}),
        outcome: auditOutcomeOf(call.code),
        details: {
          tool: call.tool,
          code: call.code,
          durationMs: Math.max(0, Math.round(call.durationMs)),
          clientId: principal.clientId,
          clientName: (client?.name ?? principal.clientName).slice(0, 200),
          clientVersion: client?.version ? client.version.slice(0, 200) : null,
          grantId: principal.grantId,
          ...(call.scope.projectId ? { projectId: call.scope.projectId } : {}),
        },
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        requestId: meta.requestId ?? null,
      })
    } catch (err) {
      // a catalogue mismatch is a bug the tests must see; a database failure must not fail the call that succeeded
      if (err instanceof AuditDetailsInvalidError) throw err
      log.warn('MCP tool call could not be audited', { event: 'mcp_audit_failed', tool: call.tool, err })
    }
  }
}
