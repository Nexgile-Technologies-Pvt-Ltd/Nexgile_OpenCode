/**
 * The Specs MCP endpoint (HND-01, docs/specs/mcp.md): MCP's streamable HTTP transport, stateless, with JSON answers.
 *
 * POST /mcp    mcp.post    one JSON-RPC message (or, from older clients, an array of them) per request
 *
 * An OAuth access token for the `/mcp` resource (HND-06) holding `specs:read` or `specs:write`; write tools also need
 * `specs:write`. DOR-3: `cowork:read` and `cowork:write` are for the tools of Cowork's threads (cowork-mcp-tools.ts). The body is the handler's to read (`rawBody`): it holds JSON-RPC, whose errors are JSON-RPC errors,
 * not the API's validation error. The answer is the transport's: JSON (200), nothing (202, for notifications) or a
 * JSON-RPC error. `GET` and `DELETE` (server-sent event streams and sessions) answer 405, and a browser origin outside
 * PLATFORM_ALLOWED_ORIGINS and MCP_ALLOWED_ORIGINS 403, before the token is looked at.
 */
import { defineRoute } from '../define.ts'

/**
 * A request body of at most 2 MB: UX-1's `propose_wireframe` carries an HTML page of up to 1 MB, which JSON escapes
 * grow; the other tools' inputs are far smaller (`read_spec_document` answers in pages).
 */
export const MCP_MAX_BODY_BYTES = 2_097_152

/** Of one request: `get_code_thread` waits up to 50 seconds for a change (DOR-3). Every other tool ends after 15 seconds by itself, one that waits for something after less than 30. */
export const MCP_TIMEOUT_SECONDS = 65

export const MCP_ROUTES = {
  'mcp.post': defineRoute({
    id: 'mcp.post',
    method: 'POST',
    path: '/mcp',
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: MCP_TIMEOUT_SECONDS },
    maxBodyBytes: MCP_MAX_BODY_BYTES,
    response: { kind: 'stream', contentTypes: ['application/json', 'text/event-stream'] },
    auth: 'oauth',
    scope: 'none',
    scopes: ['specs:read', 'specs:write', 'cowork:read', 'cowork:write', 'company_map:read', 'company_map:write', 'data:read'],
  }),
} as const
