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
import { ApiError, goneMeanwhile, unstorableValue } from '../http/errors.ts'
import { SpecsForbidden, specsRolesWith } from '../specs/authz.ts'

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
  personal_data_found: 'The text holds personal data the organisation looks for, so it was not saved: leave the values out.',
  too_large: 'The text is too long.',
  assigned_to_other: 'The item is assigned to someone else: pass takeOver to take it over.',
  run_active: "Another person's cloud run is working on this item.",
  blocked_reason_required: 'Say what blocks the item: blocked needs a note.',
  repository_not_connected: "The pull request's repository is not connected to the item's project: a project admin connects it in the web app.",
  limit_reached: 'A limit of the project is reached.',
  request_id_reused: 'This requestId was already used with other arguments.',
  rate_limited: 'Too many calls: try again later.',
  timeout: 'The call took too long: try again.',
  unavailable: 'The service is unavailable for a moment: try again.',
  feature_disabled: 'This feature is turned off for now.',
  rules_not_read: 'Read the writing rules of this kind of item with read_skill first.',
  insufficient_scope: 'This turn reads only: the change needs the specs:write scope.',
  source_refused: 'A source is not what it says: its words are not in the file.',
  set_in_tracker: 'The ticket of this work item sets this field. Change it there.',
  kept_by_label: 'The file is not available to the agent because of its label.',
  conflict: 'This does not fit how things stand now: read them again.',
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
  // SPC-10's work item codes
  needs_person: 'needs_person',
  assigned_to_other: 'assigned_to_other',
  run_active: 'run_active',
  blocked_reason_required: 'blocked_reason_required',
  version_conflict: 'version_conflict',
  repository_not_connected: 'repository_not_connected',
  set_in_tracker: 'set_in_tracker',
  limit_reached: 'limit_reached',
  // SPC-05's secret check, under the name the tools give it, and its mention checks (AGT-2: comment_on_document)
  secret_in_comment: 'secret_found',
  personal_data_refused: 'personal_data_found',
  mention_not_member: 'invalid_input',
  too_many_mentions: 'invalid_input',
  // a kill switch (SAG-01's specs.agent_drafting refuses the agent's suggestions, AGT-2)
  feature_disabled: 'forbidden',
  // SAG-05's field limits of a feedback item (details name the field and the rule)
  invalid_feedback: 'invalid_input',
  // TST-1's field limits of a test case (details name the field and the rule)
  invalid_test_case: 'invalid_input',
  // TRC-1's sources of a requirement (details name each refused one)
  source_refused: 'source_refused',
  // the organisation's own refusals (OPS-13 suspension, PLT-18 single sign-on)
  org_suspended: 'forbidden',
  // CTL-9: its own key does not open its data any more
  own_key_refused: 'forbidden',
  sso_required: 'forbidden',
  // CTL-4: from an address that the organisation did not list
  address_refused: 'forbidden',
}

/** CTL-4: the call came from an address that the organisation `slug` did not list, which is the person's own to change, so an agent can only tell them. */
export const addressRefusedWords = (slug: string, { address, ask }: { address: string | null; ask: string }): [SpecsMcpErrorCode, string, Record<string, unknown>] => [
  'forbidden',
  `${slug} can only be reached from its own network addresses, and this call came from ${address ?? 'an address that is not known'}. Tell the person you work for: they connect to the network of their organisation first.${ask ? ` Whom to ask: ${ask}` : ''}`,
  { reason: 'address_refused', organisation: slug },
]

/**
 * Who may do what was refused, and what to do now (#1865). "You do not have permission" left an agent, and the person it works for, to
 * guess whether the token, the role or the tool was wrong; many tried again.
 */
export function forbiddenWords(err: Pick<SpecsForbidden, 'action' | 'by'>): string {
  if (err.by === 'token') return 'Nothing was changed: this sign-in was not given the right to do this, whatever the role of the person you work for.'
  if (err.by === 'read_only') return 'Nothing was changed: this project is kept for reading only, because its old system was switched off. Nobody can change it.'
  const roles = specsRolesWith(err.action).map((role) => role[0]!.toUpperCase() + role.slice(1)).reverse()
  const named = roles.length > 1 ? `${roles.slice(0, -1).join(', ')} or ${roles.at(-1)}` : roles[0]
  return `Nothing was changed: this needs the role ${named} on the whole project, and the person you work for does not have it. Tell them. An Owner or Admin of the project can give it to them, or somebody who has it can do this.`
}

/**
 * A route's refusal of a field says only that the request did not pass; which field and why is in its details, which many
 * clients do not show their agent: the words of the issues, with the argument's name where the route had `body.<field>`.
 */
function saidByIssues(err: ApiError): string | null {
  if (err.code !== 'validation_failed' || err.message !== new ApiError('validation_failed').message || !Array.isArray(err.details)) return null
  const issues = (err.details as Array<{ path?: unknown; message?: unknown } | null>).flatMap((issue) => {
    if (typeof issue?.message !== 'string') return []
    const field = typeof issue.path === 'string' ? issue.path.replace(/^(body|query|params)\./, '') : ''
    return [field ? `${field}: ${issue.message}` : issue.message]
  })
  return issues.length > 0 ? `The arguments are not valid: ${issues.join('; ')}` : null
}

/** A known failure as a tool error; null for anything else (the caller logs it and answers a JSON-RPC internal error). */
export function toolErrorOf(err: unknown): CallToolResult | null {
  if (err instanceof McpToolFailure) return toolError(err.code, err.message, err.details)
  if (err instanceof SpecsForbidden) return toolError('forbidden', forbiddenWords(err), err.by === 'role' ? { roles: specsRolesWith(err.action) } : undefined)
  if (err instanceof ApiError) {
    // a validation error's details are the list of its issues
    const details = (Array.isArray(err.details) ? { issues: err.details } : err.details && typeof err.details === 'object' ? err.details : {}) as Record<string, unknown>
    const reason = typeof details.reason === 'string' ? details.reason : null
    const code = API_CODES[err.code]
    // SPC routes name some refusals in `details.reason` under a generic code (409 conflict, 422 validation); a code of
    // its own wins (SPC-04's anchor_not_found carries reason 'not_found').
    if (reason && (code === undefined || code === 'invalid_input') && (SPECS_MCP_ERROR_CODES as readonly string[]).includes(reason)) {
      return toolError(reason as SpecsMcpErrorCode, err.message, details)
    }
    if (code === 'not_found') return toolError('not_found')
    if (code) return toolError(code, saidByIssues(err) ?? err.message, Object.keys(details).length > 0 ? details : undefined)
  }
  const unstorable = unstorableValue(err)
  if (unstorable) return toolError('invalid_input', unstorable.message)
  const gone = goneMeanwhile(err)
  return gone && toolError('conflict', gone.message)
}

/** A JSON-RPC error answer for a body the transport never sees (not JSON). */
export function jsonRpcErrorBody(code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null })
}
