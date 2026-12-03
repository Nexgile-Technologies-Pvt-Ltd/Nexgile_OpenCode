/**
 * Tool errors of the Specs MCP server (HND-01 step 4): a refusal is a tool result with `isError: true`,
 * `structuredContent: { code, message, details? }` and the message as text, so the agent reads it and can act on it.
 * Only protocol faults (a body that is not JSON-RPC, an unknown tool or method) are JSON-RPC errors.
 *
 * `toolErrorOf` turns what an SPC service throws into a tool error: `not_found` for anything the person cannot see
 * (never `forbidden`, so ids do not leak), `forbidden` for an action their role or token does not allow in a project
 * they can see, and the SPC codes the tools name. Anything else is the caller's to log and answer as a JSON-RPC
 * internal error with the request id (never its message).
 */
import { SPECS_MCP_ERROR_CODES, type SpecsMcpErrorCode, type SpecsMcpToolError } from '@nexgile/platform-client/mcp-tools'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { ApiError } from '../http/errors.ts'

/** Thrown inside a tool to answer a tool error with this code. */
export class McpToolFailure extends Error {
  constructor(
    readonly code: SpecsMcpErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'McpToolFailure'
  }
}

export const TOOL_ERROR_MESSAGES: Readonly<Record<SpecsMcpErrorCode, string>> = {
  not_found: 'Not found, or you cannot open it.',
  ambiguous_item: 'This key exists in more than one of your organisations: name the organisation.',
  forbidden: 'Your role, or this token, does not allow this.',
  needs_person: 'A person has to do this in the web app.',
  version_conflict: 'The item changed since you read it: read it again.',
  invalid_input: 'The arguments are not valid.',
  anchor_not_found: 'The quoted text is not in the document.',
  anchor_ambiguous: 'The quoted text occurs more than once: add prefix or suffix.',
  secret_found: 'The text looks like it contains a credential, so it was not saved.',
  too_large: 'The text is too long.',
  assigned_to_other: 'The item is assigned to someone else: pass takeOver to take it over.',
  run_active: "Another person's cloud run is working on this item.",
  blocked_reason_required: 'Say what blocks the item: blocked needs a note.',
  request_id_reused: 'This requestId was already used with other arguments.',
  rate_limited: 'Too many calls: try again later.',
  timeout: 'The call took too long: try again.',
  unavailable: 'The service is unavailable for a moment: try again.',
}

/** A tool error result. */
export function toolError(code: SpecsMcpErrorCode, message: string = TOOL_ERROR_MESSAGES[code], details?: Record<string, unknown>): CallToolResult {
  const structured: SpecsMcpToolError = details ? { code, message, details } : { code, message }
  return { isError: true, content: [{ type: 'text', text: `${code}: ${message}` }], structuredContent: structured }
}

/** The tool error code of an ApiError from an SPC service. */
const API_CODES: Partial<Record<string, SpecsMcpErrorCode>> = {
  not_found: 'not_found',
  gone: 'not_found',
  forbidden: 'forbidden',
  validation_failed: 'invalid_input',
  bad_request: 'invalid_input',
  anchor_not_found: 'anchor_not_found',
  anchor_ambiguous: 'anchor_ambiguous',
  payload_too_large: 'too_large',
  rate_limited: 'rate_limited',
  suggestions_paused: 'rate_limited',
  unavailable: 'unavailable',
}

/** A known failure as a tool error; null for anything else (the caller logs it and answers a JSON-RPC internal error). */
export function toolErrorOf(err: unknown): CallToolResult | null {
  if (err instanceof McpToolFailure) return toolError(err.code, err.message, err.details)
  if (err instanceof ApiError) {
    const details = (err.details && typeof err.details === 'object' ? err.details : {}) as Record<string, unknown>
    const reason = typeof details.reason === 'string' ? details.reason : null
    // SPC routes name their refusals in `details.reason` under a generic code (409 conflict, 422 validation).
    if (reason && (SPECS_MCP_ERROR_CODES as readonly string[]).includes(reason)) return toolError(reason as SpecsMcpErrorCode, err.message, details)
    const code = API_CODES[err.code]
    if (code === 'not_found') return toolError('not_found')
    if (code) return toolError(code, err.message, Object.keys(details).length > 0 ? details : undefined)
  }
  return null
}

/** A JSON-RPC error answer for a body the transport never sees (not JSON). */
export function jsonRpcErrorBody(code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null })
}
