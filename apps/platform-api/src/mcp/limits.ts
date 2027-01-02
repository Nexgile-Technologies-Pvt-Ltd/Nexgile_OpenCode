/**
 * The per-grant limits of the Specs MCP endpoint (HND-01 step 7), counted in PLT-01's rate-limit store: every
 * `tools/call` message counts against `MCP_CALLS_PER_HOUR_PER_GRANT` (600), and a call of a write tool also against
 * `MCP_WRITES_PER_HOUR_PER_GRANT` (60). A personal API token (HND-04) has the same limits of its own. The person's own limit across clients (`MCP_CALLS_PER_HOUR_PER_USER`, and
 * `MCP_AGENT_CALLS_PER_HOUR_PER_USER` for the product's own agents) is the route's rule (route.ts), and the per-address rule is the gate's (gate.ts). Over a limit the whole request answers
 * 429 `rate_limited` with `Retry-After`, and no tool runs.
 *
 * An Ask the agent turn's token has these limits of its own (`limitKeyOf`), and its writes do not count against
 * `MCP_WRITES_PER_HOUR_PER_GRANT` (AGT-2.3): the turn's own limits bound them (200 suggestions, 20 comments, 30
 * proposals; agent-turn.ts), which 60 an hour would cut short.
 */
import type { McpConfig } from '../config.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitStore } from '../http/middleware/rate-limit.ts'
import type { McpPrincipal } from './actor.ts'
import type { AgentTurnRef } from './agent-turn.ts'
import { coworkToolsCalled, mapToolsCalled, messagesOf, writeToolsCalled } from './route.ts'

export const MCP_GRANT_WINDOW_SECONDS = 3600

/** What one request counts against its grant: its `tools/call` messages, and those of a write tool. */
export interface GrantCharge {
  calls: number
  writes: number
}

/**
 * The charge of a body: every `tools/call` message is a call; a write tool the client may call (with `scopes`, as its
 * token's scopes allow) is also a write, except in an Ask the agent turn (`turn`). DOR-3: so is a write tool for threads of Cowork.
 */
export function chargeOf(body: unknown, clientId: string, scopes?: readonly string[], turn: Pick<AgentTurnRef, 'messageId'> | null = null): GrantCharge {
  let calls = 0
  for (const m of messagesOf(body)) if (typeof m === 'object' && m !== null && (m as { method?: unknown }).method === 'tools/call') calls++
  // AGT-2.3: a turn's writes are bounded by its own limits, not the grant's hourly writes
  return { calls, writes: turn ? 0 : writeToolsCalled(body, clientId, scopes).length + (scopes?.includes('cowork:write') ? coworkToolsCalled(body, 'write').length : 0) + (scopes?.includes('company_map:write') ? mapToolsCalled(body, 'write').length : 0) }
}

/**
 * Whose limits a request counts against: `grant:<grant id>`, `token:<token id>` for a personal API token, or
 * `turn:<answer id>` for an Ask the agent turn's token (AGT-2: each turn has the limits a grant has, so one person's
 * chats do not share them), `turn:<answer id>:helpers` for that of the answer's helpers (LIV-3: they read beside the agent and
 * do not use up what it may call), or `cowork:<grant id>:<workspace id>` for a Cowork session's (CWK-1: the runs of one person in
 * several workspaces do not share them either).
 */
export function limitKeyOf(principal: McpPrincipal, turn: Pick<AgentTurnRef, 'messageId' | 'helper'> | null = null, coworkWorkspaceId: string | null = null): string {
  if (turn) return turn.helper ? `turn:${turn.messageId}:helpers` : `turn:${turn.messageId}`
  if (coworkWorkspaceId && principal.kind === 'oauth') return `cowork:${principal.grantId}:${coworkWorkspaceId}`
  return principal.kind === 'oauth' ? `grant:${principal.grantId}` : `token:${principal.tokenId}`
}

/** Which per-grant limit refused a request (the log's `reason`). */
export type GrantLimit = 'grant_calls' | 'grant_writes'

/**
 * Counts `charge` against the hourly limits of `key` (`limitKeyOf`); the refusal (429 with `Retry-After`) and the
 * limit it hit, or null when the request may go on. Calls are counted before writes, one hit per message.
 */
export async function chargeGrant(
  store: Pick<RateLimitStore, 'hit'>,
  limits: Pick<McpConfig, 'callsPerHourPerGrant' | 'writesPerHourPerGrant'>,
  key: string,
  charge: GrantCharge,
  now: number,
): Promise<{ error: ApiError; limit: GrantLimit; retryAfter: number } | null> {
  const rules: Array<[GrantLimit, string, number, number]> = [
    ['grant_calls', `mcp|${key}|calls`, limits.callsPerHourPerGrant, charge.calls],
    ['grant_writes', `mcp|${key}|writes`, limits.writesPerHourPerGrant, charge.writes],
  ]
  for (const [limit, key, max, count] of rules) {
    for (let i = 0; i < count; i++) {
      const hit = await store.hit(key, max, MCP_GRANT_WINDOW_SECONDS)
      if (hit.allowed) continue
      const retryAfter = Math.max(1, Math.ceil((hit.resetAt - now) / 1000))
      const what = limit === 'grant_calls' ? `${max} tool calls an hour` : `${max} changes an hour`
      return {
        limit,
        retryAfter,
        error: new ApiError('rate_limited', `This app made ${what}, the most it may. Try again in ${retryAfter} s.`, {
          headers: { 'Retry-After': String(retryAfter) },
          details: { retryAfterSeconds: retryAfter, limit },
        }),
      }
    }
  }
  return null
}
