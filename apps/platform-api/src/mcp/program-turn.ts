/**
 * DBR-10: what a session that goes through a program whose source is lost may do through the Specs MCP server
 * (specs/lost-programs/session.ts starts it, docs/specs/lost-programs.md).
 *
 * Its token is one of the first-party client `nexgile-specs-agent` for the person who started the session, bound to the
 * session as a test agent turn's is to its execution (test-turn.ts). With it `tools/list` holds the four tools of a session
 * (`SPECS_PROGRAM_TOOLS`) and nothing else, and no other token lists or calls them. Every call reads and writes the
 * session's own program only, and is refused once the session is over or while the kill switch is off.
 */
import type { ProgramTurnRef } from '../specs/lost-programs/agent.ts'
import { lostProgramsOn } from '../specs/lost-programs/switch.ts'
import { McpToolFailure } from './errors.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'

export type { ProgramTurnRef }

/** `sourceRef` of what a session writes. */
export const programSourceRef = (turn: Pick<ProgramTurnRef, 'sessionId'>): string => `lost-program:${turn.sessionId}`

/** What a session's limits and idempotency are keyed by. */
export const programTurnKeyOf = (turn: Pick<ProgramTurnRef, 'sessionId'>): { messageId: string } => ({ messageId: `program-${turn.sessionId}` })

export function requireProgramTurn(deps: McpToolDeps, ctx: McpToolContext): ProgramTurnRef {
  const turn = ctx.programTurn
  if (!turn) throw new McpToolFailure('forbidden', 'This tool belongs to a session that goes through a program whose source is lost.')
  const userId = ctx.principal.userId
  const on = lostProgramsOn(deps.app.flags, turn.orgId, userId) && deps.app.flags.isEnabled('specs.tests_agent', { orgId: turn.orgId, userId })
  if (!on) throw new McpToolFailure('forbidden', 'Going through programs with the agent is turned off for this organisation. Stop here.')
  return turn
}
