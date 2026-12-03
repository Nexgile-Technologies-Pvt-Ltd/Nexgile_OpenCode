/**
 * `requestId` of the write tools (HND-01 step 4): MCP clients retry a call that timed out, and `add_comment` and
 * `suggest_spec_change` would write twice. The same `requestId` from the same grant within 24 hours returns the first
 * result without running the tool again; the same `requestId` with other arguments, or for another tool, answers
 * `request_id_reused`. Kept in PLT-13's `idempotency_keys` (the app's `IdempotencyStore`) with the grant as the owner
 * (`oauth:<grant id>`, or `token:<token id>` for a personal API token, HND-04; scope `mcp`) and route id
 * `mcp.tool.<name>`; only a result is stored, so a refusal can be retried.
 */
import { IDEMPOTENCY_TAKEOVER_SECONDS, requestHash, type IdempotencyStore } from '../http/middleware/idempotency.ts'
import { McpToolFailure } from './errors.ts'

/** The `org_scope` of the endpoint's keys: a grant's keys are its own whatever organisation the call reaches. */
export const MCP_IDEMPOTENCY_SCOPE = 'mcp'

/** The route id a tool's keys are kept under. */
export const toolRouteId = (tool: string): string => `mcp.tool.${tool}`

/**
 * Runs `run` once per `input.requestId` of the caller (`callerKey`, actor.ts; see the file comment); without a
 * `requestId` it just runs. `run`'s value must survive JSON (it is what a retry gets back).
 */
export async function withRequestId<T>(store: IdempotencyStore, callerKey: string, tool: string, input: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
  const { requestId, ...args } = input
  if (typeof requestId !== 'string') return run()
  const owner = { principalKey: callerKey, scope: MCP_IDEMPOTENCY_SCOPE, key: requestId }
  const routeId = toolRouteId(tool)
  const begun = await store.begin({ ...owner, routeId, requestHash: requestHash(routeId, { body: args }), takeoverSeconds: IDEMPOTENCY_TAKEOVER_SECONDS })
  if (begun.kind === 'replay') return JSON.parse(begun.bodyText ?? 'null') as T
  if (begun.kind === 'reused') throw new McpToolFailure('request_id_reused', `The requestId ${requestId} was used for another call: send a new one for each change.`)
  if (begun.kind === 'in_progress') throw new McpToolFailure('unavailable', `A call with the requestId ${requestId} is still running: try again in a second.`, { retryAfterSeconds: 1 })
  let out: T
  try {
    out = await run()
  } catch (err) {
    await store.release({ ...owner, attemptId: begun.attemptId }).catch(() => {})
    throw err
  }
  await store.complete({ ...owner, attemptId: begun.attemptId, status: 200, bodyText: JSON.stringify(out) })
  return out
}
